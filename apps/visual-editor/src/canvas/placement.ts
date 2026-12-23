import type { WidgetRecord } from "@widgetloom/protocol";
import { toRect, type Rect } from "../geometry";
import type { Size, View } from "./transform";

/** Under this many screen pixels each way, drag handles would hide the widget they belong to. */
const SMALL_SIDE = 36;
const SMALL_LENGTH = 72;
/** Room a padding handle needs between the opposite edges: it is 6 px thick and 20 px long. */
const PADDING_LENGTH = 24;
const PADDING_INNER = 16;

/**
 * [box] is so small on screen that handles would cover most of it. A long thin
 * one keeps them (they cover little of it), and so does one without an area,
 * where there is nothing to cover.
 */
export function tooSmall(box: Rect, scale: number): boolean {
  const [short, long] = [box.w * scale, box.h * scale].sort((a, b) => a - b);
  return short >= 1 && short < SMALL_SIDE && long < SMALL_LENGTH;
}

/** Which padding handles fit without covering what is inside the padding. */
export function paddingRoom(box: Rect, edges: { left: number; top: number; right: number; bottom: number }, scale: number): { x: boolean; y: boolean } {
  if (tooSmall(box, scale)) return { x: false, y: false };
  const w = (box.w - edges.left - edges.right) * scale;
  const h = (box.h - edges.top - edges.bottom) * scale;
  // Nothing inside: nothing to cover.
  const fits = (inner: number, across: number) => inner < 1 || (inner >= PADDING_INNER && across >= PADDING_LENGTH);
  return { x: fits(w, box.h * scale), y: fits(h, box.w * scale) };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
const within = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;

/** Widgets that show nothing by themselves when they have no child. */
const blank = new Set(["SizedBox", "Spacer", "Padding", "Center", "Align", "Expanded", "Flexible"]);

/** Where the app shows something a label must not hide: every widget without children, in app pixels. */
export function contentRects(records: Record<string, WidgetRecord>, rects: Record<string, { visible: [number, number, number, number] }>, except?: string): Rect[] {
  const out: Rect[] = [];
  for (const [id, layout] of Object.entries(rects)) {
    const r = records[id];
    if (!r || id === except || blank.has(r.widgetType) || r.children.some((c) => rects[c])) continue;
    const v = toRect(layout.visible);
    if (v.w > 0 && v.h > 0) out.push(v);
  }
  return out;
}

export const LABEL_HEIGHT = 18;
/** Height of the line with the screen's name and size above the picture. */
export const APP_TITLE = 30;
/** Width of the label's text in its 11 px type, a little generous. */
export const labelWidth = (text: string) => Math.ceil(text.length * 6.3 + 14);

/** The part of the canvas a label may use, around the app picture. */
export interface LabelFrame {
  view: View;
  viewport: Size;
  surface: Size;
  /** Height at the bottom of the viewport that a strip lies over. */
  inset: number;
  /** Beside the app, where the "Edit …" buttons are. */
  taken?: "left" | "right";
  /** More that must stay readable (screen pixels from the picture's corner), such as the names of preview cells. */
  keep?: Rect[];
}

/**
 * Where the label of [box] goes, in screen pixels from the picture's corner:
 * right above it, else right below it, else beside the app, else over the app,
 * else a corner of the canvas. The first place that hides nothing, or undefined when there is
 * none (the status bar and the Design panel name the selection too).
 */
export function placeLabel(box: Rect, text: string, content: Rect[], f: LabelFrame): { x: number; y: number } | undefined {
  const s = f.view.scale;
  const w = labelWidth(text);
  const h = LABEL_HEIGHT;
  const target: Rect = { x: box.x * s, y: box.y * s, w: box.w * s, h: box.h * s };
  const app: Rect = { x: 0, y: 0, w: f.surface.w * s, h: f.surface.h * s };
  const seen: Rect = { x: -f.view.tx, y: -f.view.ty, w: f.viewport.w, h: f.viewport.h - f.inset };
  const hidden = [...content.map((c) => ({ x: c.x * s, y: c.y * s, w: c.w * s, h: c.h * s })), ...(f.keep ?? []), target];
  const free = (x: number, y: number, inApp: boolean) => {
    const at = { x, y, w, h };
    return within(at, seen) && (!inApp || within(at, app)) && !hidden.some((r) => overlaps(at, r));
  };
  // At the widget's left edge, else its middle or right edge; moved in when it would be cut off.
  const fit = (x: number) => Math.max(0, seen.x, Math.min(x, app.w - w, seen.x + seen.w - w));
  const starts = [fit(target.x), ...(target.w > w ? [fit(target.x + (target.w - w) / 2), fit(target.x + target.w - w)] : [])];
  for (const y of [target.y - h - 1, target.y + target.h + 1]) for (const x of starts) if (free(x, y, true)) return { x, y };
  // Level with the widget, as far as the canvas shows it.
  const y = Math.max(seen.y + 8, Math.min(target.y, seen.y + seen.h - h - 60));
  const seesTarget = overlaps(target, seen);
  if (seesTarget) {
    for (const side of ["right", "left"] as const) {
      const at = side === "right" ? app.w + 8 : -w - 8;
      if (side !== f.taken && free(at, y, false)) return { x: at, y };
    }
    // Over the app and its name.
    if (free(starts[0], -APP_TITLE - h, false)) return { x: starts[0], y: -APP_TITLE - h };
    for (const at of [seen.x + 8, seen.x + seen.w - w - 8]) {
      const corner = { x: at, y: seen.y + 8, w, h };
      if (within(corner, seen) && !overlaps(corner, target)) return { x: corner.x, y: corner.y };
    }
  }
  return undefined;
}

export type ActionPlace =
  /** Beside the app, level with the selection; [level] when a line can join them. */
  | { kind: "beside"; side: "left" | "right"; x: number; y: number; level: boolean }
  /** Right above or below the selection, ending at its right edge. */
  | { kind: "above" | "below"; x: number; y: number }
  /** No room next to it, or it is out of sight: with the zoom controls. */
  | { kind: "controls" };

/** Height at the bottom of the canvas that belongs to the hint and the zoom controls. */
const CONTROLS = 60;

/**
 * Where the buttons of the selection go, in viewport pixels, never over the
 * selection itself. [size] is what they take up: in a column beside the app,
 * in a row above or below the selection. For "beside" the point is
 * their vertical middle and the edge towards the app; for "above" and "below"
 * their top right corner.
 */
export function placeActions(box: Rect, size: { column: Size; row: Size }, view: View, viewport: Size, surface: Size, inset: number): ActionPlace {
  const s = view.scale;
  const r: Rect = { x: view.tx + box.x * s, y: view.ty + box.y * s, w: box.w * s, h: box.h * s };
  const height = viewport.h - inset;
  if (!overlaps(r, { x: 0, y: 0, w: viewport.w, h: height }) && r.w > 0 && r.h > 0) return { kind: "controls" };
  const appLeft = view.tx;
  const appRight = view.tx + surface.w * s;
  const { column, row } = size;
  const need = 28 + column.w + 8;
  const side = appLeft >= need ? "left" : viewport.w - appRight >= need ? "right" : undefined;
  if (side) {
    const middle = r.y + r.h / 2;
    const y = Math.max(8 + column.h / 2, Math.min(middle, height - CONTROLS - column.h / 2));
    return { kind: "beside", side, x: side === "left" ? appLeft - 28 : appRight + 28, y, level: Math.abs(y - middle) <= column.h / 2 };
  }
  const x = Math.max(row.w + 4, Math.min(r.x + r.w, viewport.w - 4));
  const above = r.y - 8 - row.h;
  if (above >= 4) return { kind: "above", x, y: above };
  const below = r.y + r.h + 8;
  if (below + row.h <= height - CONTROLS) return { kind: "below", x, y: below };
  return { kind: "controls" };
}
