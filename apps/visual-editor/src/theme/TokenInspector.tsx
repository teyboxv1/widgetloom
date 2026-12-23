import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ProjectColorInfo } from "@widgetloom/protocol";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { send } from "../vscode";
import { argbOf, colorProblem, cssColor, shortColor } from "../inspector/limits";
import { FieldNote, problemProps, useValueField } from "../inspector/valueField";
import { useColorUses } from "../state/uses";
import { closeReview, useEditor } from "../store";
import { sitesByFile, useTokenFocus } from "./tokenFocus";

const alphaOf = (v: string) => Math.round((parseInt(v.slice(1, 3), 16) / 255) * 100);
const withAlpha = (v: string, pct: number) =>
  `#${Math.round((Math.max(0, Math.min(100, pct)) / 100) * 255).toString(16).padStart(2, "0").toUpperCase()}${v.slice(3)}`;
/** What the engine writes at the definition: `Color(0xAARRGGBB)`. */
const literalOf = (v: string) => `Color(0x${v.slice(1)})`;

/**
 * Theme workspace inspector: one colour token of the package. The new value is written once, at the
 * definition (setTokenValue), and every use changes; it always goes through the diff preview.
 */
export function TokenInspector({ color }: { color: ProjectColorInfo }) {
  const draft = useTokenFocus((s) => s.draft);
  const keepDraft = useTokenFocus((s) => s.setDraft);
  const focus = useTokenFocus((s) => s.focus);
  const records = useEditor((s) => s.records);
  const selection = useEditor((s) => s.selection);
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const twins = useEditor((s) => s.projectSymbols?.colors);
  const uses = useColorUses(color.name);
  const live = color.value ?? undefined;
  const value = draft ?? (live && shortColor(live));
  /** All eight digits: what is written, and what the two controls below change. */
  const full = value === undefined ? undefined : argbOf(value);
  const typed = draft !== undefined && !!live && draft !== shortColor(live);
  const changed = typed && full !== live;
  const problem = changed ? colorProblem(draft) : undefined;
  const setDraft = (next: string | undefined) => {
    // Code under review is about the value it was made from.
    closeReview();
    keepDraft(next);
  };
  // Written: the field shows the code again.
  useEffect(() => {
    const now = useTokenFocus.getState().draft;
    if (live && now !== undefined && argbOf(now) === live) keepDraft(undefined);
  }, [live, keepDraft]);
  const files = sitesByFile(color);
  // The host finds the package from any widget of it; the edit itself lands at the token's definition.
  const anchor = (selection && records[selection.runtimeId]?.source ? selection.runtimeId : undefined) ?? Object.values(records).find((r) => r.createdByLocalProject && r.source)?.runtimeId;
  const same = (twins ?? []).filter((c) => c.id !== color.id && c.value && c.value === live);

  const review = () => {
    if (changed && full && anchor && !busy) requestApply({ type: "setTokenValue", widgetId: anchor, token: color.name, value: full });
  };
  const keys = useValueField({ changed: typed, problem, same: typed && !changed, restore: () => keepDraft(undefined) });
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const reviewing = !!useEditor.getState().preview;
    keys.onKeyDown(e);
    // The rules for every typed value; only what Enter asks for is this panel's own.
    if (e.key === "Enter" && e.defaultPrevented && !e.repeat && !e.shiftKey && !reviewing && !problem) review();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border pr-2 pl-5">
        <span className="flex-1 text-[14px] font-medium">Theme token</span>
        <IconButton icon="close" label="Close token" onClick={() => focus(undefined)} />
      </div>
      <div className="flex gap-3 px-4 pt-3.5 pb-3">
        <span aria-hidden className="h-8 w-8 shrink-0 rounded-lg border border-border-strong" style={{ background: value && cssColor(value) }} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[15px] leading-6 font-semibold" title={color.name}>
              {color.field}
            </span>
          </div>
          <button
            type="button"
            aria-label="Open definition"
            title={`Open ${color.relPath}:${color.line}`}
            onClick={() => send({ kind: "revealSymbol", symbolId: color.id })}
            className="flex min-w-0 cursor-pointer items-center gap-1 font-mono text-[12px] text-primary hover:underline"
          >
            <span className="truncate">
              {color.owner ? `${color.owner} · ` : ""}
              {color.relPath.split("/").pop()}:{color.line}
            </span>
            <span aria-hidden className="codicon codicon-arrow-up-right shrink-0 text-[12px]!" />
          </button>
          {uses && <div className="text-[12px] text-muted-foreground">{uses}</div>}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto border-t border-border">
        <Section title="Value">
          {live === undefined ? (
            <p className="text-[12px] text-muted-foreground">
              <span className="font-mono">{color.source}</span> is worked out in the code. Change it there.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-[13px] text-muted-foreground">Color</span>
                <label className="relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border-strong">
                  <span aria-hidden className="absolute inset-0" style={{ background: value && cssColor(value) }} />
                  <input
                    type="color"
                    aria-label={`Pick ${color.name}`}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    value={`#${(full ?? live).slice(3).toLowerCase()}`}
                    onChange={(e) => setDraft(shortColor(`${(full ?? live).slice(0, 3)}${e.target.value.slice(1)}`))}
                  />
                </label>
                <input
                  {...problemProps("token-value", problem)}
                  onBlur={keys.onBlur}
                  onKeyDown={onKeyDown}
                  aria-label={`${color.name} hex`}
                  value={value ?? ""}
                  onChange={(e) => setDraft(e.target.value.trim().toUpperCase())}
                  className="h-7 w-full min-w-0 rounded-md border border-input-border bg-input px-2 font-mono text-[12px] uppercase outline-none focus:border-ring aria-invalid:border-destructive"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-[13px] text-muted-foreground">Opacity</span>
                <input
                  type="range"
                  aria-label={`${color.name} opacity`}
                  min={0}
                  max={100}
                  value={full ? alphaOf(full) : 100}
                  disabled={!full}
                  onChange={(e) => setDraft(shortColor(withAlpha(full!, Number(e.target.value))))}
                  className="fc-range min-w-0 flex-1"
                  style={{ ["--fc-fill" as string]: `${full ? alphaOf(full) : 100}%` }}
                />
                <span className="w-11 shrink-0 text-right font-mono text-[12px] tabular-nums">{full ? alphaOf(full) : "–"}%</span>
              </div>
              <FieldNote id="token-value" text={problem} className="ml-[72px]" />
              {same.length > 0 && (
                <p className="text-[12px] text-muted-foreground">
                  <span className="font-mono text-foreground">{same.map((c) => c.name).join(", ")}</span> {same.length === 1 ? "has" : "have"} the same value.
                </p>
              )}
            </>
          )}
        </Section>

        <Copies color={color} anchor={anchor} shared={same.length > 0} />

        <Section title="Where it is used">
          <p className="text-[12px] leading-snug text-muted-foreground">
            {color.uses === 0
              ? "Nothing in the app reads this colour yet."
              : `A new value changes ${color.uses === 1 ? "that place" : `all ${color.uses} places`}, in ${files.length} file${files.length === 1 ? "" : "s"}. The widgets on this screen that read it are outlined.`}
          </p>
          {files.length > 0 && (
            <ul aria-label="Uses" className="space-y-0.5">
              {files.map((f) => (
                <li key={f.relPath} className="flex items-center gap-2 text-[12px]">
                  <span aria-hidden className="codicon codicon-file shrink-0 text-[13px]! text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono" title={f.relPath}>
                    {f.relPath.replace(/^lib\//, "")}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {f.lines.length > 4 ? `${f.lines.length} uses` : `:${f.lines.join(", :")}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Definition">
          <div className="overflow-hidden rounded-md border border-border font-mono text-[12px] leading-6">
            <div className={changed ? "bg-diff-removed px-2 text-diff-removed-text" : "px-2"}>
              {changed ? "− " : ""}
              {color.field} = {color.source}
            </div>
            {changed && full && (
              <div className="bg-diff-added px-2 text-diff-added-text">
                + {color.field} = {literalOf(full)}
              </div>
            )}
          </div>
        </Section>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-panel px-4 py-2.5">
        <Button size="sm" variant="secondary" disabled={!typed || busy} onClick={() => setDraft(undefined)}>
          Discard
        </Button>
        <Button
          size="sm"
          disabled={!changed || !full || busy || !anchor}
          title={anchor ? "Shows the code first, then writes the new value where the colour is defined" : "Start your app first"}
          onClick={review}
        >
          Review and apply
        </Button>
      </div>
    </div>
  );
}

const FIRST_COPIES = 6;

/** The same colour written out in the code, which does not follow this one until it is linked. */
function Copies({ color, anchor, shared }: { color: ProjectColorInfo; anchor?: string; shared: boolean }) {
  const [all, setAll] = useState(false);
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const copies = color.copies ?? [];
  const count = color.copyCount ?? copies.length;
  if (count === 0) return null;
  // One only its own file can name can't be written anywhere else.
  const own = /(^|\.)_/.test(color.name);
  return (
    <Section
      title="Same colour, not linked"
      action={
        !own && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !anchor}
            title={anchor ? "Shows the code of every change first" : "Start your app first"}
            onClick={() => requestApply({ type: "linkColor", widgetId: anchor!, token: color.name })}
          >
            {count === 1 ? "Link it" : `Link all ${count}`}
          </Button>
        )
      }
    >
      <p className="text-[12px] leading-snug text-muted-foreground">
        {count === 1 ? "1 place has" : `${count} places have`} this colour written out, so {count === 1 ? "it stays" : "they stay"} as {count === 1 ? "it is" : "they are"} when you change it here.
        {shared && !own ? ` Linking uses ${color.field}.` : ""}
      </p>
      <ul aria-label="Same colour, not linked" className="space-y-0.5">
        {copies.slice(0, all ? undefined : FIRST_COPIES).map((c, index) => (
          <li key={`${c.relPath}:${c.line}:${c.column}`} className="flex items-center gap-2 text-[12px]">
            <button
              type="button"
              title={`Open ${c.relPath}:${c.line}`}
              onClick={() => send({ kind: "revealColorCopy", symbolId: color.id, index })}
              className="min-w-0 cursor-pointer truncate font-mono text-primary hover:underline"
            >
              {c.relPath.split("/").pop()}:{c.line}
            </button>
            <span className="ml-auto min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={c.text}>{c.text}</span>
          </li>
        ))}
      </ul>
      {!all && copies.length > FIRST_COPIES && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          Show all {copies.length}
        </Button>
      )}
      {count > copies.length && <p className="text-[11px] text-muted-foreground">The first {copies.length} are listed. Linking changes all {count}.</p>}
    </Section>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2 border-b border-border px-4 py-3">
      <div className="flex h-5 items-center">
        <h3 className="flex-1 text-[13px] font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
