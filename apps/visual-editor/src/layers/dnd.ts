import type { ImplementedOperation, WidgetRecord } from "@widgetloom/protocol";
import { moveReason, moveTo, placeIndex, placesOf, unknownReason, type FileLists } from "../insertion/positions";

/** A line before or after a row, or the row itself (drop inside it). */
export type DropZone = "before" | "after" | "inside";

export type DropResult =
  | { ok: true; operation?: ImplementedOperation }
  | { ok: false; reason: string };

/** Why [record] can't be dragged in the tree, or undefined. It needs a parent and a source location in your project; where it may land is checked per target. */
export function dragReason(record: WidgetRecord, records: Record<string, WidgetRecord>): string | undefined {
  const parent = record.parentRuntimeId ? records[record.parentRuntimeId] : undefined;
  if (!parent) return "This is the outermost widget, so it can't move. Move a widget inside it.";
  if (!record.source || !record.createdByLocalProject) return `This ${record.widgetType} is built by Flutter or a package, so it can't move. Move a widget around it.`;
  return undefined;
}

/** Same rule as the menu's Move Up / Down: the parent reorders and there is a sibling to pass. */
function reorderReason(record: WidgetRecord, parent: WidgetRecord): string | undefined {
  if (!parent.supportedOperations.includes("reorderChild")) return `The order in this ${parent.widgetType} can't be changed here. Change it in the code.`;
  if (parent.children.length < 2) return "This is the only widget here, so there is nothing to move it past.";
  return undefined;
}

/** True when [id] is [ancestorId] or inside it. */
function within(records: Record<string, WidgetRecord>, id: string, ancestorId: string): boolean {
  for (let r: WidgetRecord | undefined = records[id]; r; r = r.parentRuntimeId ? records[r.parentRuntimeId] : undefined) {
    if (r.runtimeId === ancestorId) return true;
  }
  return false;
}

/** Whether rows of [record] offer a drop "inside" (it takes children or an empty child slot). */
export function acceptsInside(record: WidgetRecord): boolean {
  return record.supportedOperations.includes("moveWidget");
}

/** Moving [drag] into [target] beside [over], or at its end; refused with a reason when the target can't take it. */
function moveInto(records: Record<string, WidgetRecord>, drag: WidgetRecord, target: WidgetRecord, beside: { over: WidgetRecord; side: "before" | "after" } | undefined, known?: FileLists): DropResult {
  if (within(records, target.runtimeId, drag.runtimeId)) return { ok: false, reason: `A ${drag.widgetType} can't go inside itself. Drop it on another widget.` };
  if (!target.supportedOperations.includes("moveWidget")) return { ok: false, reason: `Nothing can be dropped into this ${target.widgetType}. Drop it next to the ${target.widgetType} instead.` };
  if (target.source && drag.source && target.source.file !== drag.source.file) {
    return { ok: false, reason: `This ${target.widgetType} is in another file, so the ${drag.widgetType} can't be moved there. Move it in the code.` };
  }
  const from = drag.parentRuntimeId ? records[drag.parentRuntimeId] : undefined;
  const blocked = from && moveReason(drag, from, records, known);
  if (blocked) return { ok: false, reason: blocked };
  const p = placesOf(target, records, known);
  if (p.reason) return { ok: false, reason: p.reason };
  const op = { type: "moveWidget", widgetId: drag.runtimeId, newParentWidgetId: target.runtimeId } as const;
  if (!beside) return { ok: true, operation: { ...op, targetIndex: p.total, anchor: { side: "end" } } };
  const between = splitReason(records, target, beside.over, beside.side, known);
  if (between) return { ok: false, reason: between };
  const place = p.places[placeIndex(p, beside.over.runtimeId)];
  return { ok: true, operation: { ...op, targetIndex: beside.side === "before" ? place.rank : place.rank + 1, anchor: { side: beside.side, widgetId: beside.over.runtimeId } } };
}

/**
 * Why nothing can go [side] the row of [over]. In the tree the line is drawn
 * at that row, so a drop between two widgets of the same `for` is refused
 * instead of landing somewhere else.
 */
function splitReason(records: Record<string, WidgetRecord>, parent: WidgetRecord, over: WidgetRecord, side: "before" | "after", known?: FileLists): string | undefined {
  const p = placesOf(parent, records, known);
  const place = p.places[placeIndex(p, over.runtimeId)];
  if (!place || place.unknown) return unknownReason(over, parent);
  const edge = side === "before" ? place.ids[0] : place.ids[place.ids.length - 1];
  if (edge === over.runtimeId) return undefined;
  return `Nothing can go between these ${over.widgetType} widgets: the same code makes all of them. Drop it before the first or after the last one.`;
}

/**
 * Dropping [dragId] [zone] the row [overId]. Within the same parent this is a
 * reorder (`reorderChild`), into another parent a `moveWidget`; both name the
 * widget next to the drop. [known] is the source's lists. Refusals carry a reason and send nothing. `operation` is undefined
 * when the drop changes nothing.
 */
export function layerDrop(records: Record<string, WidgetRecord>, dragId: string, overId: string, zone: DropZone, known?: FileLists): DropResult {
  const drag = records[dragId];
  const over = records[overId];
  if (!drag || !over) return { ok: false, reason: "That widget is not in the app any more. Press Refresh, then select it again." };
  const blocked = dragReason(drag, records);
  if (blocked) return { ok: false, reason: blocked };
  if (overId === dragId) return { ok: true };
  const parent = records[drag.parentRuntimeId!];
  if (zone === "inside") {
    if (over.runtimeId === parent.runtimeId) return { ok: true };
    return moveInto(records, drag, over, undefined, known);
  }
  if (over.parentRuntimeId !== parent.runtimeId) {
    const newParent = over.parentRuntimeId ? records[over.parentRuntimeId] : undefined;
    if (!newParent) return { ok: false, reason: "Nothing can go next to the outermost widget. Drop it inside instead." };
    return moveInto(records, drag, newParent, { over, side: zone }, known);
  }
  const reorder = reorderReason(drag, parent);
  if (reorder) return { ok: false, reason: reorder };
  const between = splitReason(records, parent, over, zone, known);
  if (between) return { ok: false, reason: between };
  const p = placesOf(parent, records, known);
  const from = placeIndex(p, dragId);
  const at = placeIndex(p, overId);
  // The dragged widget leaves its place, so the ones after it move up by one.
  const target = (zone === "before" ? at : at + 1) - (at > from ? 1 : 0);
  if (target === from) return { ok: true };
  const step = moveTo(drag, parent, records, target, known);
  if (!step.anchor) return { ok: false, reason: step.reason };
  return {
    ok: true,
    operation: { type: "reorderChild", parentWidgetId: parent.runtimeId, widgetId: dragId, targetIndex: step.rank, anchor: { side: zone, widgetId: overId } },
  };
}

/** Alt+Up / Alt+Down in the tree: one step within the parent. */
export function stepMove(records: Record<string, WidgetRecord>, id: string, dir: -1 | 1, known?: FileLists): DropResult {
  const r = records[id];
  if (!r) return { ok: false, reason: "That widget is not in the app any more. Press Refresh, then select it again." };
  const blocked = dragReason(r, records);
  if (blocked) return { ok: false, reason: blocked };
  const parent = records[r.parentRuntimeId!];
  const reorder = reorderReason(r, parent);
  if (reorder) return { ok: false, reason: reorder };
  const step = moveTo(r, parent, records, placeIndex(placesOf(parent, records, known), id) + dir, known);
  if (!step.anchor) return { ok: false, reason: step.reason };
  return { ok: true, operation: { type: "reorderChild", parentWidgetId: parent.runtimeId, widgetId: id, targetIndex: step.rank, anchor: step.anchor } };
}
