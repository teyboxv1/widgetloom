import type { WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { readOnlyReason } from "../context-menu/actions";
import { axisReversed, gapLine, toRect, type Rect } from "../geometry";
import { reorderAxis } from "../interactions/machine";
import type { InsertPosition } from "./compat";
import { placeIndex, placeSlots, placesOf, type FileLists } from "./positions";

/** A "+" on the canvas that opens the insert palette at a gap between children (Phase 7 S1). */
export interface PlusSpot {
  key: string;
  /** Centre, in app (logical) pixels. */
  x: number;
  y: number;
  /** The palette opens for [recordId] at [position], which is where the gap is. */
  recordId: string;
  position: InsertPosition;
}

/**
 * The "+" buttons to show while [hoverId] is hovered: the gaps before and after
 * a hovered child of a Row/Column that takes new children, or every gap of a
 * hovered Row/Column (so the "+" stays when the pointer moves onto the gap,
 * which belongs to the parent). Between two widgets of the same `for` there
 * is none. Empty when nothing can be inserted there.
 */
export function plusSpots(records: Record<string, WidgetRecord>, rects: Record<string, WidgetLayout>, hoverId: string | undefined, scale: number, known?: FileLists): PlusSpot[] {
  const hovered = hoverId ? records[hoverId] : undefined;
  if (!hovered) return [];
  const takes = (r: WidgetRecord | undefined) => !!r && !!reorderAxis[r.widgetType] && r.supportedOperations.includes("insertWidget") && !readOnlyReason(r);
  const container = takes(hovered) ? hovered : hovered.parentRuntimeId && takes(records[hovered.parentRuntimeId]) ? records[hovered.parentRuntimeId] : undefined;
  if (!container || !rects[container.runtimeId]) return [];
  const axis = reorderAxis[container.widgetType];
  const box = toRect(rects[container.runtimeId].box);
  const rectOf = (id: string): Rect | undefined => (rects[id] ? toRect(rects[id].box) : undefined);
  const p = placesOf(container, records, known);
  if (p.reason) return [];
  const slots = placeSlots(p, rectOf);
  const reversed = axisReversed(container.children.map(rectOf), axis);
  if (!container.children.length) {
    return [{ key: `${container.runtimeId}:in`, x: box.x + box.w / 2, y: box.y + box.h / 2, recordId: container.runtimeId, position: "inside" }];
  }
  type Gap = { gap: number; recordId: string; position: InsertPosition };
  const before = (i: number): Gap => ({ gap: p.places[i].rank, recordId: p.places[i].ids[0], position: "before" });
  const after = (i: number): Gap => {
    const { rank, ids } = p.places[i];
    const next = p.places[i + 1];
    return next && !next.unknown && next.rank === rank + 1 ? before(i + 1) : { gap: rank + 1, recordId: ids[ids.length - 1], position: "after" };
  };
  const at = placeIndex(p, hovered.runtimeId);
  const gaps = new Map<number, Gap>();
  p.places.forEach(({ ids, unknown }, i) => {
    if (unknown || (at >= 0 && i !== at)) return;
    for (const g of [
      ...(at < 0 || hovered.runtimeId === ids[0] ? [before(i)] : []),
      ...(at < 0 || hovered.runtimeId === ids[ids.length - 1] ? [after(i)] : []),
    ]) {
      if (!gaps.has(g.gap)) gaps.set(g.gap, g);
    }
  });
  return [...gaps.values()]
    .filter((g) => rectOf(g.recordId))
    .map(({ gap, recordId, position }) => {
      const line = gapLine(slots, gap, axis, reversed, box, scale);
      return { key: `${container.runtimeId}:${gap}`, x: line.x + line.w / 2, y: line.y + line.h / 2, recordId, position };
    });
}
