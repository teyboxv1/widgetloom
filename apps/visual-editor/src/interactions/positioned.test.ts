import { describe, expect, it } from "vitest";
import { positionedResize } from "./positioned";

const size = { w: 48, h: 48 };

describe("Positioned resize fields", () => {
  it("left + width: changes width", () => {
    expect(positionedResize({ left: 16, width: 48 }, size, 24, undefined)).toEqual({ width: 72 });
  });

  it("left only: inserts width (two constraints)", () => {
    expect(positionedResize({ left: 16, top: 8 }, size, 10, 6)).toEqual({ width: 58, height: 54 });
  });

  it("left + right: moves right instead of adding a third constraint", () => {
    expect(positionedResize({ left: 0, right: 20 }, size, 12, undefined)).toEqual({ right: 8 });
  });

  it("right only: moves right and sets width so the left edge stays put", () => {
    expect(positionedResize({ right: 20, top: 8 }, size, 10, undefined)).toEqual({ right: 10, width: 58 });
    expect(positionedResize({ right: 20, width: 30 }, size, -5, undefined)).toEqual({ right: 25, width: 25 });
  });

  it("bottom-anchored height mirrors the horizontal rules", () => {
    expect(positionedResize({ bottom: 0, left: 0 }, size, undefined, 10)).toEqual({ bottom: -10, height: 58 });
  });

  it("writes nothing for an axis without an offset or without a change", () => {
    expect(positionedResize({ top: 0 }, size, 10, 0)).toEqual({});
    expect(positionedResize({ left: 0 }, size, undefined, undefined)).toEqual({});
  });

  it("never writes a negative size", () => {
    expect(positionedResize({ left: 0, width: 10 }, size, -30, undefined)).toEqual({ width: 0 });
  });
});
