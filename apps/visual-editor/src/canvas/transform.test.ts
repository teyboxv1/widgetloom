import { describe, expect, it } from "vitest";
import { fitRect, fitView, keepVisible, logicalSurface, MAX_SCALE, MIN_SCALE, pointerToApp, stepScale, toLogical, toScreen, zoomAt, type View } from "./transform";

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe("canvas transform", () => {
  it.each([0.25, 0.5, 1, 2, 3])("toLogical and toScreen round-trip at scale %s with a pan", (scale) => {
    const v: View = { scale, tx: -137.5, ty: 42 };
    for (const p of [{ x: 0, y: 0 }, { x: 12.5, y: 300 }, { x: 411, y: 869 }]) {
      const back = toLogical(v, toScreen(v, p));
      close(back.x, p.x);
      close(back.y, p.y);
    }
  });

  it("zooming around a point keeps that point under the cursor", () => {
    const v: View = { scale: 1, tx: 30, ty: 10 };
    const anchor = { x: 200, y: 150 };
    const before = toLogical(v, anchor);
    for (const s of [0.5, 2, 3.7]) {
      const after = toLogical(zoomAt(v, anchor, s), anchor);
      close(after.x, before.x);
      close(after.y, before.y);
    }
  });

  it("zoom is clamped", () => {
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, { x: 0, y: 0 }, 100).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, { x: 0, y: 0 }, 0.001).scale).toBe(MIN_SCALE);
  });

  it("fit centers the surface with padding on the tighter axis", () => {
    const v = fitView({ w: 800, h: 600 }, { w: 412, h: 870 });
    close(v.scale, (600 - 112) / 870);
    close(v.ty, 56);
    close(v.tx, (800 - 412 * v.scale) / 2);
  });

  it("zoom to a rect centers it and respects the max scale", () => {
    const viewport = { w: 600, h: 400 };
    const rect = { x: 40, y: 280, w: 64, h: 64 };
    const v = fitRect(viewport, rect, { padding: 48, maxScale: 2 });
    expect(v.scale).toBe(2);
    const center = toScreen(v, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
    close(center.x, 300);
    close(center.y, 200);
  });

  it("panning can't push the surface out of view", () => {
    const viewport = { w: 600, h: 400 };
    const content = { w: 400, h: 800 };
    expect(keepVisible({ scale: 1, tx: 5000, ty: -5000 }, viewport, content)).toEqual({ scale: 1, tx: 552, ty: -752 });
    expect(keepVisible({ scale: 1, tx: -5000, ty: 5000 }, viewport, content)).toEqual({ scale: 1, tx: -352, ty: 352 });
    const inside = { scale: 0.5, tx: 100, ty: 20 };
    expect(keepVisible(inside, viewport, content)).toEqual(inside);
  });

  it("a drag delta is screen pixels divided by scale, not raw pixels and not device pixels", () => {
    const origin = { x: 80, y: 40 };
    const down = pointerToApp(origin, { x: 104, y: 50 }, 2);
    const up = pointerToApp(origin, { x: 120, y: 50 }, 2);
    expect(up.x - down.x).toBe(8);
    expect(up.y - down.y).toBe(0);
    expect(logicalSurface({ w: 1080, h: 2400 }, 2.5)).toEqual({ w: 432, h: 960 });
    expect(logicalSurface({ w: 400, h: 800 }, 0)).toEqual({ w: 400, h: 800 });
  });

  it("steps go to the next preset, from any scale", () => {
    expect(stepScale(1, 1)).toBe(1.5);
    expect(stepScale(1, -1)).toBe(0.75);
    expect(stepScale(0.66, 1)).toBe(0.75);
    expect(stepScale(0.66, -1)).toBe(0.5);
    expect(stepScale(MAX_SCALE, 1)).toBe(MAX_SCALE);
  });
});
