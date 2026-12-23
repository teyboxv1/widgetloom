import type { ImplementedOperation, WidgetRecord } from "@widgetloom/protocol";
import { Button } from "@/components/ui/button";
import { openPalette } from "../insertion/InsertPalette";
import { insertTarget } from "../insertion/compat";
import { useEditor } from "../store";
import { Block } from "./sections";

/**
 * Unwrap and delete act at once. Insert and wrap open the palette, the one
 * place that applies the placement rules and previews the result on the canvas.
 */
export function StructureSection({ record, parent }: { record: WidgetRecord; parent?: WidgetRecord }) {
  const busy = useEditor((s) => s.busy);
  const records = useEditor((s) => s.records);
  const ops = new Set(record.supportedOperations);
  const canInsert = (["after", "inside", "before"] as const).some((p) => !insertTarget(record, records, p).reason);
  if (!ops.has("deleteWidget") && !ops.has("unwrapWidget") && !ops.has("wrapWidget") && !canInsert) return null;
  const run = (operation: ImplementedOperation) => useEditor.getState().requestApply(operation);
  // The palette opens at the selection; make sure this widget is the selection.
  const palette = (query?: string) => {
    if (useEditor.getState().selection?.runtimeId !== record.runtimeId) return;
    openPalette(undefined, query);
  };
  return (
    <Block title="Structure">
      <div className="flex flex-wrap gap-1">
        {canInsert && (
          <Button size="sm" variant="secondary" disabled={busy} title={`Insert a widget near this ${record.widgetType} (I)`} onClick={() => palette()}>
            Insert…
          </Button>
        )}
        {ops.has("wrapWidget") && (
          <Button size="sm" variant="secondary" disabled={busy} title="Wrap with a layout widget" onClick={() => palette("wrap")}>
            Wrap…
          </Button>
        )}
        {ops.has("unwrapWidget") && (
          <Button size="sm" variant="secondary" disabled={busy} title="Replace this wrapper with its child" onClick={() => run({ type: "unwrapWidget", widgetId: record.runtimeId })}>
            Unwrap
          </Button>
        )}
        {ops.has("deleteWidget") && (
          <Button size="sm" variant="secondary" disabled={busy} title="Delete (Del)" onClick={() => run({ type: "deleteWidget", widgetId: record.runtimeId })}>
            Delete
          </Button>
        )}
      </div>
      {parent && !canInsert && ops.has("wrapWidget") && (
        <p className="text-[11px] text-muted-foreground">{insertTarget(record, records, "after").reason}</p>
      )}
    </Block>
  );
}
