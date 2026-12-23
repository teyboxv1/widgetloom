import type { WidgetRecord } from "@widgetloom/protocol";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { readOnlyReason } from "../context-menu/actions";
import { useEditor } from "../store";

/**
 * The widget someone most likely meant when they picked [id], which can't be
 * changed: the first editable one inside it as long as there is only one way
 * in, else the nearest editable one around it.
 */
export function editableNearby(records: Record<string, WidgetRecord>, id: string): { record: WidgetRecord; where: "inside" | "around" } | undefined {
  for (let r = records[id]; r; ) {
    const inside = r.children.filter((c) => records[c]);
    if (inside.length !== 1) break;
    r = records[inside[0]];
    if (r.editable) return { record: r, where: "inside" };
  }
  for (let r = records[records[id]?.parentRuntimeId ?? ""]; r; r = records[r.parentRuntimeId ?? ""]) {
    if (r.editable) return { record: r, where: "around" };
  }
  return undefined;
}

/** Why something can't be changed here, as a sentence to read, not a tooltip. */
export function LockedReason({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-1.5 text-[12px] leading-snug text-muted-foreground">
      <span aria-hidden className="codicon codicon-info mt-px shrink-0 text-[13px]!" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** The panel for a widget that can't be changed: why, in one sentence, and the way to one that can. */
export function LockedNotice({ record }: { record: WidgetRecord }) {
  const records = useEditor((s) => s.records);
  const select = useEditor((s) => s.select);
  const near = editableNearby(records, record.runtimeId);
  return (
    <div className="space-y-2.5 px-4 py-2.5">
      <LockedReason>{readOnlyReason(record)}</LockedReason>
      {near && (
        <Button size="sm" variant="secondary" onClick={() => select(near.record.runtimeId)}>
          {`Select ${near.record.widgetType} ${near.where === "inside" ? "inside" : "around it"}`}
        </Button>
      )}
    </div>
  );
}
