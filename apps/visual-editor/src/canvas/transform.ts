import type { Point, Rect } from "../geometry";

/**
 * Where the app surface sits in the canvas viewport: a viewport point is
 * `t + logical * scale` (CSS pixels relative to the viewport's top-left).
 */
export interface View {
  scale: number;
  tx: number;
  ty: number;
}

export interface Size {
  w: number;
  h: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8;
/** Steps for the zoom buttons and the = / - keys. */
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];

export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

export const toLogical = (v: View, p: Point): Point => ({ x: (p.x - v.tx) / v.scale, y: (p.y - v.ty) / v.scale });

/**
 * Pointer position in Flutter logical pixels. [origin] is the surface's
 * top-left in CSS pixels (pan included). [scale] is CSS pixels per logical
 * pixel. Device pixel ratio is not applied: the surface is already in logical pixels.
 */
export function pointerToApp(origin: Point, client: Point, scale: number): Point {
  return { x: (client.x - origin.x) / scale, y: (client.y - origin.y) / scale };
}

/** Display pixels divided by the Flutter view's device pixel ratio. */
export function logicalSurface(physical: Size, devicePixelRatio: number): Size {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  return { w: physical.w / dpr, h: physical.h / dpr };
}

export const toScreen = (v: View, p: Point): Point => ({ x: v.tx + p.x * v.scale, y: v.ty + p.y * v.scale });

export const panBy = (v: View, dx: number, dy: number): View => ({ ...v, tx: v.tx + dx, ty: v.ty + dy });

/** Zooms to [scale] keeping the app point under [anchor] (a viewport point) where it is. */
export function zoomAt(v: View, anchor: Point, scale: number): View {
  const s = clampScale(scale);
  const at = toLogical(v, anchor);
  return { scale: s, tx: anchor.x - at.x * s, ty: anchor.y - at.y * s };
}

/** The next zoom step above (dir 1) or below (dir -1) [scale]. */
export function stepScale(scale: number, dir: 1 | -1): number {
  const next = dir > 0 ? ZOOM_STEPS.find((z) => z > scale * 1.001) : [...ZOOM_STEPS].reverse().find((z) => z < scale * 0.999);
  return next ?? (dir > 0 ? MAX_SCALE : MIN_SCALE);
}

/** Centers [rect] (app coordinates) in the viewport at the largest scale that fits, up to [maxScale]. */
export function fitRect(viewport: Size, rect: Rect, { padding = 16, maxScale = MAX_SCALE } = {}): View {
  const availW = Math.max(1, viewport.w - padding * 2);
  const availH = Math.max(1, viewport.h - padding * 2);
  const scale = clampScale(Math.min(maxScale, availW / Math.max(1, rect.w), availH / Math.max(1, rect.h)));
  return {
    scale,
    tx: (viewport.w - rect.w * scale) / 2 - rect.x * scale,
    ty: (viewport.h - rect.h * scale) / 2 - rect.y * scale,
  };
}

/**
 * Pans as little as needed so at least [margin] CSS pixels of the surface stay
 * inside the viewport, above the [covered] pixels at its bottom.
 */
export function keepVisible(v: View, viewport: Size, content: Size, margin = 48, covered = 0): View {
  const w = content.w * v.scale;
  const h = content.h * v.scale;
  const mx = Math.min(margin, w);
  const my = Math.min(margin, h);
  return {
    ...v,
    tx: Math.min(viewport.w - mx, Math.max(mx - w, v.tx)),
    ty: Math.min(Math.max(my, viewport.h - covered) - my, Math.max(my - h, v.ty)),
  };
}

/** Fits [content] with room around it: the artboard label above, the zoom controls below. */
export const fitView = (viewport: Size, content: Size, padding = 56): View =>
  fitRect(viewport, { x: 0, y: 0, w: content.w, h: content.h }, { padding });
