import { groupKinds } from "@widgetloom/protocol";
import { Button } from "@/components/ui/button";
import { iconFor } from "../layers/LayerRow";
import { useLabels } from "../layers/useLabels";
import { deleteReason, deleteSeveral, groupReason, wrapSeveral } from "../state/several";
import { sharedCount, useEditor } from "../store";
import { LockedReason } from "./LockedNotice";
import { PendingFooter } from "./PendingFooter";
import { Block } from "./sections";

/** The Design panel while several widgets are selected: which ones, and the two things that work on all of them. */
export function SeveralView({ ids }: { ids: string[] }) {
  const records = useEditor((s) => s.records);
  const busy = useEditor((s) => s.busy);
  const select = useEditor((s) => s.select);
  const labels = useLabels();
  const shown = ids.flatMap((id) => (records[id] ? [records[id]] : []));
  const parent = records[shown[0]?.parentRuntimeId ?? ""]?.widgetType;
  const copies = Math.max(0, ...shown.map((r) => sharedCount(r) ?? 0));
  const noDelete = deleteReason(records, ids);
  const noWrap = groupKinds.map((kind) => groupReason(records, ids, kind));
  // The same for all three, or about one of them.
  const reasons = [...new Set([noDelete, noWrap.every(Boolean) ? noWrap[0] : noWrap.find(Boolean)])].filter((r): r is string => !!r);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center border-b border-border px-5 text-[14px] font-medium">Design</div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div role="status" className="px-4 pt-3.5 pb-3">
          <h2 className="text-[16px] leading-6 font-semibold">{ids.length} widgets selected</h2>
          {parent && <p className="text-[12px] text-muted-foreground">Next to each other in the {parent}</p>}
        </div>
        <ul aria-label="Selected widgets" className="space-y-px border-t border-border px-2 py-2">
          {shown.map((r) => (
            <li key={r.runtimeId}>
              <button
                type="button"
                title={`Select only this ${r.widgetType}`}
                onClick={() => select(r.runtimeId)}
                className="flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-accent"
              >
                <span aria-hidden className={`codicon codicon-${iconFor(r)} shrink-0 text-[15px]! text-muted-foreground`} />
                <span className="shrink-0">{r.widgetType}</span>
                {labels[r.runtimeId] && <span className="min-w-0 truncate text-muted-foreground">“{labels[r.runtimeId]}”</span>}
              </button>
            </li>
          ))}
        </ul>
        <Block title="All of them">
          <div className="flex flex-wrap gap-1.5">
            {groupKinds.map((kind, i) => (
              <Button key={kind} size="sm" variant="secondary" disabled={busy || !!noWrap[i]} title={noWrap[i] ?? `Puts them into one new ${kind}`} onClick={() => wrapSeveral(kind)}>
                Wrap in {kind}
              </Button>
            ))}
            <Button size="sm" variant="secondary" disabled={busy || !!noDelete} title={noDelete ?? "Delete (Del)"} onClick={deleteSeveral}>
              Delete {ids.length} widgets
            </Button>
          </div>
          {reasons.map((reason) => <LockedReason key={reason}>{reason}</LockedReason>)}
          {copies > 1 && <p className="text-[12px] leading-snug text-warning">The same code builds {copies} copies. A change here changes all of them, and shows its code first.</p>}
          <p className="text-[12px] leading-snug text-muted-foreground">Everything else works on one widget at a time. Click one above to change only that one.</p>
        </Block>
      </div>
      <PendingFooter />
    </div>
  );
}
