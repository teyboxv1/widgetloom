import type { EdgeValues, ImplementedOperation } from "@widgetloom/protocol";
import { gapLine, insertionIndex, snap, type Guide, type Point, type Rect, type Slot } from "../geometry";
import type { OperationFor } from "../store";
import type { PositionedValues } from "../inspector/eligibility";
import { applyPaddingDrag, edgeLabel } from "./padding";
import { positionedResize } from "./positioned";

/** Parents whose children can be dragged into a new order, and along which axis. */
export const reorderAxis: Record<string, "x" | "y"> = { Row: "x", Column: "y", Wrap: "x", ListView: "y" };
/** Snap distance in screen pixels. */
export const SNAP_PX = 6;
/** Movement (screen pixels) before a press on the selection becomes a move/reorder drag. */
export const DRAG_START_PX = 3;

export type Side = "left" | "top" | "right" | "bottom";

/**
 * A widget a dragged widget may be moved into (Phase 7 S1): it supports
 * `moveWidget`, is laid out, is in the same file and is not inside the
 * dragged widget. [slots] are its children in source order.
 */
export interface DropTarget {
  id: string;
  type: string;
  rect: Rect;
  axis?: "x" | "y";
  slots: Slot[];
  reversed: boolean;
}

/** The innermost target under [p]: the smallest one containing it. */
export function targetAt(targets: DropTarget[], p: Point): DropTarget | undefined {
  let best: DropTarget | undefined;
  for (const t of targets) {
    const r = t.rect;
    if (p.x < r.x || p.y < r.y || p.x >= r.x + r.w || p.y >= r.y + r.h) continue;
    if (!best || r.w * r.h < best.rect.w * best.rect.h) best = t;
  }
  return best;
}
export type Offsets = Partial<Record<Side, number>>;

/** A gesture in progress on the canvas. All geometry is in app (logical) pixels. */
export type Drag =
  | {
      kind: "resize";
      id: string;
      start: Point;
      box: Rect;
      width: boolean;
      height: boolean;
      xs: number[];
      ys: number[];
      rect: Rect;
      guides: Guide[];
      /** Resizing a Positioned: its source literals. Release writes setPosition instead of setSize. */
      positioned?: PositionedValues;
    }
  | {
      kind: "padding";
      id: string;
      /** Physical edge under the pointer. */
      side: Side;
      /** Protocol field [side] writes. For directional padding, left is start and right is end. */
      logical: Side;
      directional: boolean;
      /** Direction captured when the gesture started. `physical` is an EdgeInsets, not EdgeInsetsDirectional. */
      direction: "ltr" | "rtl" | "physical";
      sourceSeq: number;
      start: Point;
      box: Rect;
      from: EdgeValues;
      value: EdgeValues;
    }
  | {
      kind: "reorder";
      id: string;
      parentId: string;
      start: Point;
      box: Rect;
      axis: "x" | "y";
      /** The other children, in source order (see [Slot]). */
      siblings: Slot[];
      /** Source order runs against [axis] on screen (RTL Row, reversed ListView…). */
      reversed: boolean;
      index: number;
      target: number;
      delta: number;
      active: boolean;
      /** False when the parent can't reorder (one child, a child: slot…): only a move elsewhere is possible. */
      reorderable?: boolean;
      /** Where the widget may be moved instead (Phase 7 S1). */
      targets?: DropTarget[];
      /** Set while the pointer is over another parent that takes it. */
      into?: { id: string; index: number };
      /** Pointer offset from [start], for the free-moving ghost. */
      offset?: Point;
    }
  | {
      kind: "radius";
      id: string;
      start: Point;
      box: Rect;
      from: number;
      value: number;
    }
  | {
      kind: "move";
      id: string;
      start: Point;
      box: Rect;
      stack: Rect;
      from: Offsets;
      xs: number[];
      ys: number[];
      dx: number;
      dy: number;
      guides: Guide[];
      active: boolean;
      /** Built by arrow-key nudges rather than the pointer; committed after a pause. */
      nudge?: boolean;
    };

export interface Modifiers {
  shiftKey: boolean;
  altKey: boolean;
}

/** What releasing a drag writes, if anything. */
export type Release =
  | { kind: "none" }
  /** Applied one after another, each to the widget re-found after the previous reload. */
  | { kind: "sequence"; id: string; ops: OperationFor[] }
  | { kind: "operation"; operation: ImplementedOperation };


/** Handle drags (resize, padding) count from the first move; selection drags need DRAG_START_PX. */
export const isDragging = (d: Drag | undefined): d is Drag =>
  !!d && (d.kind === "resize" || d.kind === "padding" || d.kind === "radius" || d.active);

/** Corner radius after dragging the corner handle by (dx, dy): inward along the diagonal grows it, up to half the shorter side. Whole pixels. */
export function radiusAfterDrag(from: number, dx: number, dy: number, box: Rect): number {
  const max = Math.floor(Math.min(box.w, box.h) / 2);
  return Math.max(0, Math.min(max, Math.round(from + (dx + dy) / 2)));
}

/** The gesture after the pointer moved to [p] (app pixels) at [scale]. Pure. */
export function moveDrag(drag: Drag, p: Point, mods: Modifiers, scale: number): Drag {
  const dx = p.x - drag.start.x;
  const dy = p.y - drag.start.y;
  const threshold = SNAP_PX / scale;
  switch (drag.kind) {
    case "resize": {
      let w = drag.width ? drag.box.w + dx : drag.box.w;
      let h = drag.height ? drag.box.h + dy : drag.box.h;
      const guides: Guide[] = [];
      if (drag.width) {
        const s = snap([drag.box.x + w], drag.xs, threshold, "x");
        w += s.delta;
        if (s.guide) guides.push(s.guide);
      }
      if (drag.height) {
        const s = snap([drag.box.y + h], drag.ys, threshold, "y");
        h += s.delta;
        if (s.guide) guides.push(s.guide);
      }
      return { ...drag, rect: { ...drag.box, w: Math.max(0, Math.round(w)), h: Math.max(0, Math.round(h)) }, guides };
    }
    case "radius":
      return { ...drag, value: radiusAfterDrag(drag.from, dx, dy, drag.box) };
    case "padding": {
      const signed = { left: dx, right: -dx, top: dy, bottom: -dy }[drag.side];
      const limit = drag.side === "left" || drag.side === "right" ? drag.box.w : drag.box.h;
      return { ...drag, value: applyPaddingDrag(drag.from, drag.logical, signed, limit, mods) };
    }
    case "reorder": {
      const active = drag.active || Math.hypot(dx, dy) * scale > DRAG_START_PX;
      const over = drag.targets && targetAt(drag.targets, p);
      if (over && over.id !== drag.parentId) {
        const index = over.axis ? (insertionIndex(over.slots, over.axis, over.axis === "x" ? p.x : p.y, over.reversed) ?? over.slots.length) : over.slots.length;
        return { ...drag, active, into: { id: over.id, index }, offset: { x: dx, y: dy }, target: drag.index };
      }
      const along = drag.axis === "x" ? p.x : p.y;
      const target = drag.reorderable === false ? drag.index : (insertionIndex(drag.siblings, drag.axis, along, drag.reversed) ?? drag.index);
      return { ...drag, active, into: undefined, offset: { x: dx, y: dy }, delta: drag.axis === "x" ? dx : dy, target };
    }
    case "move": {
      const active = drag.active || Math.hypot(dx, dy) * scale > DRAG_START_PX;
      const b = drag.box;
      // Shift locks to the axis moved further; the other axis neither moves nor snaps.
      const lockX = mods.shiftKey && Math.abs(dy) > Math.abs(dx);
      const lockY = mods.shiftKey && !lockX;
      const mx = lockX ? 0 : dx;
      const my = lockY ? 0 : dy;
      const still = { delta: 0, guide: undefined };
      const sx = lockX ? still : snap([b.x + mx, b.x + mx + b.w / 2, b.x + mx + b.w], drag.xs, threshold, "x");
      const sy = lockY ? still : snap([b.y + my, b.y + my + b.h / 2, b.y + my + b.h], drag.ys, threshold, "y");
      const guides = [sx.guide, sy.guide].filter((g): g is Guide => !!g);
      return { ...drag, active, dx: Math.round(mx + sx.delta), dy: Math.round(my + sy.delta), guides };
    }
  }
}

/** What a finished gesture writes. Unchanged values write nothing. Pure. */
export function releaseDrag(d: Drag): Release {
  switch (d.kind) {
    case "resize": {
      if (d.positioned) {
        const dw = d.width ? d.rect.w - Math.round(d.box.w) : undefined;
        const dh = d.height ? d.rect.h - Math.round(d.box.h) : undefined;
        const fields = positionedResize(d.positioned, d.box, dw, dh);
        if (!Object.keys(fields).length) return { kind: "none" };
        return { kind: "sequence", id: d.id, ops: [(id) => ({ type: "setPosition", widgetId: id, ...fields })] };
      }
      // One setSize: a corner drag is one edit, one reload and one history entry.
      const width = d.width && d.rect.w !== Math.round(d.box.w) ? d.rect.w : undefined;
      const height = d.height && d.rect.h !== Math.round(d.box.h) ? d.rect.h : undefined;
      if (width === undefined && height === undefined) return { kind: "none" };
      return {
        kind: "sequence",
        id: d.id,
        ops: [(id) => ({ type: "setSize", widgetId: id, ...(width !== undefined && { width }), ...(height !== undefined && { height }) })],
      };
    }
    case "radius":
      if (d.value === d.from) return { kind: "none" };
      return { kind: "sequence", id: d.id, ops: [(id) => ({ type: "setRadius", widgetId: id, value: d.value })] };
    case "padding": {
      const v = d.value;
      if (!(["left", "top", "right", "bottom"] as const).some((s) => v[s] !== d.from[s])) return { kind: "none" };
      return { kind: "sequence", id: d.id, ops: [(id) => ({ type: "setPadding", widgetId: id, value: v })] };
    }
    case "reorder":
      if (d.into) {
        return { kind: "operation", operation: { type: "moveWidget", widgetId: d.id, newParentWidgetId: d.into.id, targetIndex: d.into.index } };
      }
      if (d.target === d.index) return { kind: "none" };
      return {
        kind: "operation",
        operation: { type: "reorderChild", parentWidgetId: d.parentId, widgetId: d.id, targetIndex: d.target },
      };
    case "move": {
      if (d.dx === 0 && d.dy === 0) return { kind: "none" };
      const to: Offsets = {};
      const r = (n: number) => Math.round(n * 10) / 10;
      if (d.dx !== 0) {
        if (d.from.left !== undefined) to.left = r(d.from.left + d.dx);
        if (d.from.right !== undefined) to.right = r(d.from.right - d.dx);
        if (d.from.left === undefined && d.from.right === undefined) to.left = r(d.box.x - d.stack.x + d.dx);
      }
      if (d.dy !== 0) {
        if (d.from.top !== undefined) to.top = r(d.from.top + d.dy);
        if (d.from.bottom !== undefined) to.bottom = r(d.from.bottom - d.dy);
        if (d.from.top === undefined && d.from.bottom === undefined) to.top = r(d.box.y - d.stack.y + d.dy);
      }
      return { kind: "sequence", id: d.id, ops: [(id) => ({ type: "setPosition", widgetId: id, ...to })] };
    }
  }
}

/** The ghost outline and insertion line to draw for a gesture. Pure. */
export function dragVisuals(drag: Drag | undefined, scale: number): { ghost?: Rect; insertion?: Rect; label?: string; dropTarget?: Rect } {
  if (!drag) return {};
  if (drag.kind === "resize") return { ghost: drag.rect, label: `${drag.rect.w} × ${drag.rect.h}` };
  if (drag.kind === "radius") return { label: `radius ${drag.value}` };
  if (drag.kind === "padding") {
    const direction = drag.direction === "physical" ? undefined : drag.direction;
    return { label: `${edgeLabel(drag.side, drag.directional, direction)} ${drag.value[drag.logical]}` };
  }
  if (drag.kind === "move" && drag.active) {
    return { ghost: { ...drag.box, x: drag.box.x + drag.dx, y: drag.box.y + drag.dy }, label: `Δ ${drag.dx}, ${drag.dy}` };
  }
  if (drag.kind === "reorder" && drag.active && drag.into) {
    const t = drag.targets!.find((x) => x.id === drag.into!.id)!;
    const o = drag.offset ?? { x: 0, y: 0 };
    const ghost = { ...drag.box, x: drag.box.x + o.x, y: drag.box.y + o.y };
    const insertion = t.axis
      ? gapLine(t.slots, drag.into.index, t.axis, t.reversed, t.rect, scale)
      : { x: t.rect.x, y: t.rect.y, w: t.rect.w, h: 2 / scale };
    const where = t.slots.length ? ` · position ${drag.into.index + 1} of ${t.slots.length + 1}` : "";
    return { ghost, insertion, dropTarget: t.rect, label: `into ${t.type}${where}` };
  }
  if (drag.kind === "reorder" && drag.active && drag.reorderable === false) {
    const o = drag.offset ?? { x: 0, y: 0 };
    return { ghost: { ...drag.box, x: drag.box.x + o.x, y: drag.box.y + o.y }, label: "drop into a Row, Column or empty box" };
  }
  if (drag.kind === "reorder" && drag.active) {
    const ghost = drag.axis === "x" ? { ...drag.box, x: drag.box.x + drag.delta } : { ...drag.box, y: drag.box.y + drag.delta };
    const insertion = gapLine(drag.siblings, drag.target, drag.axis, drag.reversed, drag.box, scale);
    return { ghost, insertion, label: `position ${drag.target + 1} of ${drag.siblings.length + 1}` };
  }
  return {};
}
