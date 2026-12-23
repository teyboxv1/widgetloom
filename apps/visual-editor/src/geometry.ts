import type { LayoutRect, WidgetLayout, WidgetRecord } from "@widgetloom/protocol";

/** Logical pixels (the app's coordinate space). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The smallest rectangle around all [rects]. */
export function unionRect(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export const toRect = ([x, y, w, h]: LayoutRect): Rect => ({ x, y, w, h });

export const contains = (r: Rect, p: Point) => r.w > 0 && r.h > 0 && p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;

export const sameRect = (a: Rect, b: Rect, eps = 0.5) =>
  Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(a.w - b.w) <= eps && Math.abs(a.h - b.h) <= eps;

function depthOf(records: Record<string, WidgetRecord>, id: string): number {
  let d = 0;
  for (let p = records[id]?.parentRuntimeId; p; p = records[p]?.parentRuntimeId) d++;
  return d;
}

/**
 * The widget under a point: the deepest record whose visible rect contains
 * it. Among equally deep ones the later in tree order wins (it paints on
 * top, e.g. the last child of a Stack).
 */
export function hitTest(
  records: Record<string, WidgetRecord>,
  rects: Record<string, WidgetLayout>,
  p: Point,
): string | undefined {
  let best: string | undefined;
  let bestDepth = -1;
  for (const id of Object.keys(records)) {
    const layout = rects[id];
    if (!layout || !contains(toRect(layout.visible), p)) continue;
    const depth = depthOf(records, id);
    if (depth >= bestDepth) {
      best = id;
      bestDepth = depth;
    }
  }
  return best;
}

/**
 * Every widget whose visible rect contains [p], topmost first: deeper before
 * shallower, and among equally deep ones the later in tree order (painted on
 * top) first. `hitStack(...)[0]` is what `hitTest` returns.
 */
export function hitStack(records: Record<string, WidgetRecord>, rects: Record<string, WidgetLayout>, p: Point): string[] {
  return Object.keys(records)
    .map((id, order) => ({ id, order, layout: rects[id] }))
    .filter((h) => h.layout && contains(toRect(h.layout.visible), p))
    .map((h) => ({ ...h, depth: depthOf(records, h.id) }))
    .sort((a, b) => b.depth - a.depth || b.order - a.order)
    .map((h) => h.id);
}

/**
 * [rects] without the widgets that are not painted (another tab, a covered
 * route). Whatever is drawn over the app reads this, so nothing of a hidden
 * screen can show up on the visible one.
 */
export function paintedRects(rects: Record<string, WidgetLayout>): Record<string, WidgetLayout> {
  const all = Object.entries(rects);
  const painted = all.filter(([, l]) => l.painted !== false);
  return painted.length === all.length ? rects : Object.fromEntries(painted);
}

/**
 * True when [id] is on a part of the app that is not painted. A widget without
 * a rect of its own (a sliver) goes by the nearest widget around it that has
 * one. Merely scrolled out of view is not unpainted.
 */
export function isUnpainted(records: Record<string, WidgetRecord>, rects: Record<string, WidgetLayout> | undefined, id: string | undefined): boolean {
  for (let cur = id; cur; cur = records[cur]?.parentRuntimeId ?? undefined) {
    const l = rects?.[cur];
    if (l) return l.painted === false;
  }
  return false;
}

/** True when a widget that has a size is entirely scrolled or clipped away. (A SizedBox(height: 8) has no area but is not.) */
export const isClippedAway = ({ box, visible }: WidgetLayout) => box[2] > 0 && box[3] > 0 && (visible[2] <= 0 || visible[3] <= 0);

/**
 * The screen the app is showing: of the widgets named in [screens] that are
 * visible, the innermost ones (a shell screen holds the tab it shows), and of
 * those the largest, then the one painted last (on top).
 */
export function paintedScreen(records: Record<string, WidgetRecord>, rects: Record<string, WidgetLayout>, screens: ReadonlySet<string>): string | undefined {
  const area = (id: string) => {
    const l = rects[id];
    return l && l.painted !== false && l.visible[2] > 0 && l.visible[3] > 0 ? l.visible[2] * l.visible[3] : 0;
  };
  const shown = Object.values(records).filter((r) => screens.has(r.widgetType) && area(r.runtimeId) > 0);
  const outer = new Set<string>();
  for (const r of shown) {
    for (let p = r.parentRuntimeId; p && !outer.has(p); p = records[p]?.parentRuntimeId) outer.add(p);
  }
  let best: WidgetRecord | undefined;
  for (const r of shown) {
    if (!outer.has(r.runtimeId) && (!best || area(r.runtimeId) >= area(best.runtimeId))) best = r;
  }
  return best?.widgetType;
}

/**
 * Walks up from [id] while the parent covers exactly the same rect (a
 * `Positioned` and its child, a `Padding` with zero padding…) and returns
 * the first record [accept]s.
 */
export function liftTo(
  records: Record<string, WidgetRecord>,
  rects: Record<string, WidgetLayout>,
  id: string,
  accept: (r: WidgetRecord) => boolean,
): WidgetRecord | undefined {
  let current = records[id];
  while (current) {
    if (accept(current)) return current;
    const parent = current.parentRuntimeId ? records[current.parentRuntimeId] : undefined;
    const a = rects[current.runtimeId];
    const b = parent && rects[parent.runtimeId];
    if (!parent || !a || !b || !sameRect(toRect(a.box), toRect(b.box))) return undefined;
    current = parent;
  }
  return undefined;
}

export interface Guide {
  axis: "x" | "y";
  /** Position of the line (logical). */
  at: number;
}

/**
 * Snaps the first of [edges] (positions of a moving rect's edges/center
 * along one axis, in order of preference) to the nearest target within
 * [threshold]. Returns the offset to add and the guide to draw.
 */
export function snap(edges: number[], targets: number[], threshold: number, axis: "x" | "y"): { delta: number; guide?: Guide } {
  let best: { delta: number; at: number } | undefined;
  for (const e of edges) {
    for (const t of targets) {
      const d = t - e;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, at: t };
    }
  }
  return best ? { delta: best.delta, guide: { axis, at: best.at } } : { delta: 0 };
}

/** Left, center and right (or top, middle, bottom) of each rect. */
export function snapTargets(rects: Rect[], axis: "x" | "y"): number[] {
  return rects.flatMap((r) => (axis === "x" ? [r.x, r.x + r.w / 2, r.x + r.w] : [r.y, r.y + r.h / 2, r.y + r.h]));
}

/**
 * One of the other children of a dragged child's parent. [index] is its
 * position in source order with the dragged child removed. [rect] is missing
 * when it is not laid out (an off-screen ListView item, for example).
 */
export interface Slot {
  index: number;
  rect?: Rect;
}

const center = (r: Rect, axis: "x" | "y") => (axis === "x" ? r.x + r.w / 2 : r.y + r.h / 2);

/**
 * True when source order runs against the axis on screen: a right-to-left
 * Row or Wrap, `Column(verticalDirection: up)`, `ListView(reverse: true)`.
 * Read from the rects themselves ([ordered] is every child in source order),
 * so it needs no knowledge of which parameter caused it.
 */
export function axisReversed(ordered: (Rect | undefined)[], axis: "x" | "y"): boolean {
  const cs = ordered.filter((r): r is Rect => !!r).map((r) => center(r, axis));
  const first = cs[0];
  const last = [...cs].reverse().find((c) => c !== first);
  return first !== undefined && last !== undefined && last < first;
}

/**
 * Final source index of a dragged child: just after the last laid-out
 * sibling that comes before the pointer in source order, or just before the
 * first laid-out sibling. Indices of siblings without a rect are kept, so
 * off-screen children don't shift the result. Undefined when no sibling is
 * laid out.
 */
export function insertionIndex(siblings: Slot[], axis: "x" | "y", pointer: number, reversed = false): number | undefined {
  const laid = siblings.filter((s): s is Required<Slot> => !!s.rect);
  if (!laid.length) return undefined;
  const before = laid.filter((s) => (reversed ? center(s.rect, axis) > pointer : center(s.rect, axis) < pointer));
  return before.length ? Math.max(...before.map((s) => s.index)) + 1 : Math.min(...laid.map((s) => s.index));
}

/**
 * The 2-screen-pixel line drawn where source index [target] falls among
 * [siblings] (source order, rects as laid out): midway between the source
 * neighbours of the gap, or past the end one. [cross] gives the line's
 * length and position across the axis; [fallback] is used when no
 * neighbour is laid out.
 */
export function gapLine(siblings: Slot[], target: number, axis: "x" | "y", reversed: boolean, cross: Rect, scale: number, fallback: Rect = cross): Rect {
  const y = axis === "y";
  const lo = (r: Rect) => (y ? r.y : r.x);
  const hi = (r: Rect) => (y ? r.y + r.h : r.x + r.w);
  // When reversed, the source-earlier neighbour is on screen after the gap.
  const before = siblings.find((s) => s.index === target - 1)?.rect;
  const after = siblings.find((s) => s.index === target)?.rect;
  const [first, second] = reversed ? [after, before] : [before, after];
  const at = first && second ? (hi(first) + lo(second)) / 2 : first ? hi(first) : second ? lo(second) : lo(fallback);
  return y
    ? { x: cross.x, y: at - 1 / scale, w: cross.w, h: 2 / scale }
    : { x: at - 1 / scale, y: cross.y, w: 2 / scale, h: cross.h };
}

export const round1 = (n: number) => Math.round(n * 10) / 10;
