import type { WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { axisReversed, gapLine, toRect, type Rect } from "../geometry";
import { reorderAxis } from "../interactions/machine";
import { placeSlots, placesOf, type FileLists } from "./positions";
import type { InsertPreview } from "./state";

export interface PreviewVisuals {
  /** Insertion line between children (Row, Column, Wrap, ListView). */
  line?: Rect;
  /** Dashed outline: the parent that receives the child (no axis), or the wrapper to be. */
  outline?: Rect;
  label?: string;
  anchor?: Rect;
}

/** What the canvas draws for a palette option. Pure; empty when nothing involved is laid out. */
export function previewVisuals(
  preview: InsertPreview | undefined,
  records: Record<string, WidgetRecord>,
  rects: Record<string, WidgetLayout>,
  scale: number,
  known?: FileLists,
): PreviewVisuals {
  if (!preview) return {};
  const rectOf = (id: string) => (rects[id] ? toRect(rects[id].box) : undefined);
  if (preview.kind === "wrap") {
    const r = rectOf(preview.id);
    if (!r) return {};
    const pad = 3 / scale;
    const outline = { x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad };
    return { outline, anchor: outline, label: `Wrap with ${preview.wrapper}` };
  }
  const parent = records[preview.parentId];
  const box = parent && rectOf(parent.runtimeId);
  if (!parent || !box) return {};
  const p = placesOf(parent, records, known);
  const where = `position ${preview.index + 1} of ${p.total + 1}`;
  const axis = reorderAxis[parent.widgetType];
  if (!axis) {
    // A Stack (or a single-child slot): no order on screen, so outline the receiver.
    const front = parent.widgetType === "Stack" ? (preview.index >= p.total ? ", in front" : ", behind later children") : "";
    return { outline: box, anchor: box, label: `${preview.label} → ${parent.widgetType}${front}` };
  }
  const siblings = placeSlots(p, rectOf);
  // The end of a list that is scrolled away has no place on screen for a line.
  if (p.total > 0 && !siblings[preview.index - 1]?.rect && !siblings[preview.index]?.rect) {
    return { outline: box, anchor: box, label: `${preview.label} · ${where}, off screen` };
  }
  const line = gapLine(siblings, preview.index, axis, axisReversed(siblings.map((s) => s.rect), axis), box, scale);
  return { line, anchor: line, label: `${preview.label} · ${where}` };
}
