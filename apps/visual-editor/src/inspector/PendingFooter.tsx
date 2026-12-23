import type { WidgetRecord } from "@widgetloom/protocol";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { changedCopies, previewsFirst, useEditor } from "../store";
import { useStudioScope } from "../state/studio";
import { previewOwner } from "./PreviewSection";
import { itemsOf, pendingState } from "./applyDrafts";
import { discard, dropChange, keepMine, trustFile, useDrafts, widgetOwner, type Owner } from "./drafts";
import type { DraftScope } from "./pending";

const changes = (n: number) => `${n} change${n === 1 ? "" : "s"}`;

/**
 * Everything not written yet: the selected widget's changes, applied together
 * as one edit, and the other widgets that still have some.
 */
export function PendingFooter({ scope }: { scope?: DraftScope }) {
  const owners = useDrafts((s) => s.owners);
  const refused = useDrafts((s) => s.refused);
  const request = useDrafts((s) => s.request);
  const busy = useEditor((s) => s.busy);
  const sending = useEditor((s) => s.sending);
  const reviewing = useEditor((s) => !!s.preview);
  const records = useEditor((s) => s.records);
  // With "Review code before applying" on, Apply shows the code anyway: one button says so.
  const previewBeforeApply = useEditor((s) => s.previewBeforeApply);
  const applyPending = useEditor((s) => s.applyPending);

  const owner = scope && owners[scope.owner.key];
  const items = itemsOf(owner);
  const others = Object.values(owners).filter((o) => o !== owner && itemsOf(o).length > 0);
  if (items.length === 0 && others.length === 0) return null;

  const state = pendingState(owner, !!scope?.ready);
  const { operations } = state;
  // A change being written moves its own source: that is no question.
  const problems: typeof state.problems = busy ? new Map() : state.problems;
  const blocked = busy || !!state.why;
  const previewFirst = operations.some((op) => previewsFirst({ previewBeforeApply, records }, op));
  const shared = Math.max(0, ...operations.map((op) => changedCopies(records, op) ?? 0));
  const one = items.length === 1;
  const verb = previewFirst ? "Review code" : "Apply";
  const mine = !!request && request.owner === owner?.key;
  const under = mine && reviewing && !busy;
  const progress =
    mine && sending === "apply" ? "Applying…"
    : mine && sending === "review" ? "Preparing the code…"
    : "not applied yet";
  const why =
    state.why ??
    (shared ? `Changes all ${shared} widgets built by this code: shows the code first`
    : previewFirst ? "Review code before applying is on: shows the code first"
    : undefined);

  return (
    <div className="shrink-0 border-t border-border bg-panel">
      {owner && items.length > 0 && (
        <section aria-label="Unapplied changes" className="space-y-1.5 px-4 py-2.5">
          <div role="status" className="text-[12px] font-semibold">
            {changes(items.length)}
            <span className="font-normal text-muted-foreground"> · {progress}</span>
          </div>
          <ul className="max-h-40 space-y-1 overflow-y-auto">
            {items.map((item) => {
              const problem = problems.get(item.id);
              const refusal = refused?.owner === owner.key && refused.id === item.id ? refused.message : undefined;
              return (
                <li key={item.id} className="text-[12px]">
                  <div className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate" title={item.label}>{item.label}</span>
                    <IconButton icon="close" label={`Drop ${item.label}`} align="end" disabled={busy} onClick={() => dropChange(owner.key, item.id)} />
                  </div>
                  {refusal && <p role="alert" className="text-destructive">Refused: {refusal} Nothing was written.</p>}
                  {problem && (
                    <p className="flex items-center gap-2 text-warning">
                      <span className="min-w-0 flex-1">{problem.text}</span>
                      {problem.keep && (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Keep mine: ${item.label}`}
                          onClick={() => (owner.unsure ? trustFile(owner.key, scope?.sha) : keepMine(owner.key, item.id))}
                        >
                          Keep mine
                        </Button>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {under ? (
            <p className="text-[12px] text-muted-foreground">Read the code at the bottom, then apply or discard it there. Typing another value goes back to editing.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  disabled={blocked}
                  title={why}
                  aria-label={one ? `${verb} ${items[0].label}` : undefined}
                  onClick={() => applyPending(owner.key, items, previewFirst ? { preview: true } : undefined)}
                >
                  {one ? verb : previewFirst ? "Review all code" : "Apply all"}
                </Button>
                {!previewFirst && (
                  <Button size="sm" variant="secondary" disabled={blocked} title={why} onClick={() => applyPending(owner.key, items, { preview: true })}>
                    Review code
                  </Button>
                )}
                <span className="flex-1" />
                <Button size="sm" variant="ghost" disabled={busy} aria-label={`Discard ${changes(items.length)}`} onClick={() => discard(owner.key)}>
                  Discard
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {previewFirst ? `Enter in a field shows the code first.` : `Enter in a field applies ${one ? "it" : `all ${items.length}`}.`}
              </p>
            </>
          )}
        </section>
      )}
      {others.length > 0 && <Others owners={others} records={records} busy={busy} />}
    </div>
  );
}

/** Widgets left with unapplied changes: still there, and one click away when they are on screen. */
function Others({ owners, records, busy }: { owners: Owner[]; records: Record<string, WidgetRecord>; busy: boolean }) {
  const select = useEditor((s) => s.select);
  const cell = useEditor((s) => s.previewInfo);
  const byKey = new Map(Object.values(records).map((r) => [widgetOwner(r).key, r.runtimeId]));
  // The selected cell's own values are reached by switching what the panel edits.
  if (cell?.info.ok) byKey.set(previewOwner(cell.info).key, cell.runtimeId);
  const go = (o: Owner, id: string) => {
    useStudioScope.getState().setScope(o.key.startsWith("preview:") ? "preview" : "component");
    select(id);
  };
  return (
    <section aria-label="Unapplied changes on other widgets" className="border-t border-border px-4 py-2 first:border-t-0">
      <div className="text-[11px] text-muted-foreground">Not applied yet on other widgets</div>
      <ul className="max-h-28 overflow-y-auto">
        {owners.map((o) => {
          const id = o.lost ? undefined : byKey.get(o.key);
          const where = o.anchor && `${o.anchor.file.split(/[\\/]/).pop()}:${o.anchor.line}`;
          const state = o.lost ? "its code was removed or rewritten" : id ? undefined : o.anchor ? "not on this screen" : "select its preview cell";
          const list = itemsOf(o).map((i) => i.label).join(", ");
          return (
            <li key={o.key} className="flex items-center gap-1 text-[12px]">
              <button
                type="button"
                disabled={!id}
                title={list}
                aria-label={`Go to ${o.title}, ${changes(itemsOf(o).length)}`}
                onClick={() => id && go(o, id)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left hover:underline disabled:cursor-default disabled:no-underline"
              >
                <span className="font-medium">{o.title}</span>
                <span className="text-muted-foreground"> {[where, changes(itemsOf(o).length), state].filter(Boolean).join(" · ")}</span>
              </button>
              <IconButton icon="close" label={`Discard changes on ${o.title}`} align="end" disabled={busy} onClick={() => discard(o.key)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
