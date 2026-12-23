import { describe, expect, it } from "vitest";
import { applyPaddingDrag, edgeLabel, logicalEdge, physicalEdges } from "./padding";

const edges = { left: 8, top: 2, right: 4, bottom: 1 };

describe("directional padding mapping", () => {
  it("keeps physical left and right for EdgeInsets in both directions", () => {
    expect(logicalEdge("left", false, "rtl")).toBe("left");
    expect(logicalEdge("right", false, "ltr")).toBe("right");
    expect(logicalEdge("top", false, "rtl")).toBe("top");
    expect(physicalEdges(edges, false, "rtl")).toEqual(edges);
  });

  it("maps physical left to start in LTR and end in RTL", () => {
    expect(logicalEdge("left", true, "ltr")).toBe("left");
    expect(logicalEdge("right", true, "ltr")).toBe("right");
    expect(logicalEdge("left", true, "rtl")).toBe("right");
    expect(logicalEdge("right", true, "rtl")).toBe("left");
    expect(logicalEdge("top", true, "rtl")).toBe("top");
    expect(logicalEdge("bottom", true, "ltr")).toBe("bottom");
  });

  it("does not guess when the direction is missing", () => {
    expect(logicalEdge("left", true, "unavailable")).toBeUndefined();
    expect(logicalEdge("left", true, undefined)).toBeUndefined();
    expect(logicalEdge("top", true, undefined)).toBe("top");
    expect(edgeLabel("left", true, "unavailable")).toBe("Left");
  });

  it("labels the physical edge with the logical name", () => {
    expect(edgeLabel("left", true, "ltr")).toBe("Start");
    expect(edgeLabel("right", true, "ltr")).toBe("End");
    expect(edgeLabel("left", true, "rtl")).toBe("End");
    expect(edgeLabel("right", true, "rtl")).toBe("Start");
    expect(edgeLabel("left", false, "rtl")).toBe("Left");
  });

  it("draws RTL start on the physical right", () => {
    expect(physicalEdges(edges, true, "rtl")).toEqual({ left: 4, top: 2, right: 8, bottom: 1 });
    expect(physicalEdges(edges, true, "ltr")).toEqual(edges);
  });

  it("applies a physical-left drag to the mapped field and leaves the other edges", () => {
    const mods = { shiftKey: false, altKey: false };
    expect(applyPaddingDrag(edges, "left", 6, 200, mods)).toEqual({ left: 14, top: 2, right: 4, bottom: 1 });
    expect(applyPaddingDrag(edges, "right", 6, 200, mods)).toEqual({ left: 8, top: 2, right: 10, bottom: 1 });
    expect(applyPaddingDrag(edges, "top", 3, 200, mods).bottom).toBe(1);
  });
});
