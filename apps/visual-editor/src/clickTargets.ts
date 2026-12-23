import type { LayoutRect, ViewLayout, WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { contains, hitStack, sameRect, toRect, type Point } from "./geometry";

type Records = Record<string, WidgetRecord>;
type Rects = Record<string, WidgetLayout>;

/** Records sharing exactly the same rect, deepest first (a Positioned and its child, Expanded and its child…). */
export function sameRectChain(records: Records, rects: Rects, id: string): string[] {
  const chain = [id];
  for (let cur = records[id]; cur?.parentRuntimeId; ) {
    const parent = records[cur.parentRuntimeId];
    const a = rects[cur.runtimeId];
    const b = parent && rects[parent.runtimeId];
    if (!parent || !a || !b || !sameRect(toRect(a.box), toRect(b.box))) break;
    chain.push(parent.runtimeId);
    cur = parent;
  }
  return chain;
}

/** These fill the screen behind everything else, whatever size they are drawn at (a preview cell is small). */
const pages = new Set(["Scaffold", "CupertinoPageScaffold", "MaterialApp", "CupertinoApp", "WidgetsApp"]);

/**
 * True for the background of the whole page: a Scaffold, or anything as wide
 * as the screen and most of its height (the bars take the rest). A click next
 * to a card must not select that: the Row, Padding or list there is nearer.
 */
function isPage(r: WidgetRecord, visible: LayoutRect, view: ViewLayout | undefined): boolean {
  if (pages.has(r.widgetType)) return true;
  if (!view || view.devicePixelRatio <= 0) return false;
  return visible[2] >= (view.physicalWidth / view.devicePixelRatio) * 0.95 && visible[3] >= (view.physicalHeight / view.devicePixelRatio) * 0.6;
}

const fillsAt = (l: WidgetLayout, p: Point) => l.fills !== undefined && contains(toRect(l.fills === true ? l.box : l.fills), p);

/** Shows something of its own at any point of it: text, an icon, a picture, a control, or a line or shape with no widget inside. */
const isContent = (r: WidgetRecord, l: WidgetLayout | undefined) => !!l && (l.solid === true || (l.fills !== undefined && r.children.length === 0));

/**
 * What clicks at [p] select, in turn: the first click takes the first one, each
 * further click the next, and then it starts again.
 *
 *  * On a text, an icon, a picture or a control: that widget.
 *  * On an empty area: the editable widget whose background is seen there, as
 *    reported by the app. The layout widgets that lie over it (Row, Column,
 *    SizedBox) and those of the same size around it (InkWell) come after it.
 *  * Where only the page itself is painted, or nothing is known about what is
 *    painted: the innermost widget.
 *
 * Of widgets with exactly the same rect the outermost comes first, so that a
 * Positioned can be dragged at once, but not one that can't be changed here.
 *
 * [view] is the app's screen; undefined on the component canvas, where a cell
 * that a component fills is not a page.
 */
export function clickOrder(records: Records, rects: Rects, p: Point, view?: ViewLayout): string[] {
  const stack = hitStack(records, rects, p);
  const top = stack[0];
  if (!top) return [];
  /** [id] and the widgets of the same size, outermost first, starting at the first that is worth selecting. */
  const turns = (id: string, ...worth: ((r: WidgetRecord) => boolean)[]) => {
    const chain = sameRectChain(records, rects, id).reverse();
    const first = Math.max(0, ...[...worth, (r: WidgetRecord) => r.editKind !== "unsupported"].map((w) => chain.findIndex((c) => w(records[c]))).filter((i) => i >= 0).slice(0, 1));
    return [...chain.slice(first), ...chain.slice(0, first)];
  };
  // Tree order is paint order: of what is seen at this point, the last one is in front.
  const order = new Map(Object.keys(records).map((id, i) => [id, i]));
  let seen = isContent(records[top], rects[top]) ? top : undefined;
  for (const id of seen === undefined ? stack : []) {
    const r = records[id];
    const l = rects[id];
    if (isPage(r, l.visible, view)) continue;
    if (!isContent(r, l) && !(r.editable && fillsAt(l, p))) continue;
    if (seen === undefined || order.get(id)! > order.get(seen)!) seen = id;
  }
  // A list as big as the page comes before the screen it is in, which can't be changed here.
  if (seen === undefined) return isPage(records[top], rects[top].visible, view) ? turns(top, (r) => r.editable && !pages.has(r.widgetType), (r) => r.editable) : turns(top);
  if (rects[seen].solid || !records[seen].editable) return [...new Set([...turns(seen), ...turns(top)])];
  const same = turns(seen);
  // A Positioned is moved by dragging what is in it, so it stays the first.
  const first = same.find((id) => records[id].widgetType === "Positioned") ?? seen;
  return [...new Set([first, seen, ...turns(top), ...same])];
}

/** The widget the next click selects: the first of [order], or the one after the widget that is selected already. */
export const nextClick = (order: string[], selectedId: string | undefined): string | undefined =>
  order[(order.indexOf(selectedId ?? "") + 1) % (order.length || 1)];
