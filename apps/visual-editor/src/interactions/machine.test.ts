import { describe, expect, it } from "vitest";
import { dragVisuals, isDragging, moveDrag, radiusAfterDrag, releaseDrag, type Drag, type DropTarget } from "./machine";

const none = { shiftKey: false, altKey: false };
const box = { x: 0, y: 0, w: 100, h: 50 };

const ops = (d: Drag) => {
  const r = releaseDrag(d);
  return r.kind === "sequence" ? r.ops.map((op) => op("again-1")) : r;
};

describe("gesture machine", () => {
  it("padding: one side, Alt mirrors, Shift sets all; clamped to the box", () => {
    const d: Drag = {
      kind: "padding", id: "p", side: "top", logical: "top", directional: false, direction: "physical", sourceSeq: 1,
      start: { x: 50, y: 12 }, box, from: { left: 12, top: 12, right: 12, bottom: 12 }, value: { left: 12, top: 12, right: 12, bottom: 12 },
    };
    expect(moveDrag(d, { x: 50, y: 20 }, none, 1)).toMatchObject({ value: { top: 20, bottom: 12 } });
    expect(moveDrag(d, { x: 50, y: 20 }, { shiftKey: false, altKey: true }, 1)).toMatchObject({ value: { top: 20, bottom: 20, left: 12 } });
    expect(moveDrag(d, { x: 50, y: 20 }, { shiftKey: true, altKey: false }, 1)).toMatchObject({ value: { top: 20, bottom: 20, left: 20, right: 20 } });
    expect(moveDrag(d, { x: 50, y: 999 }, none, 1)).toMatchObject({ value: { top: 50 } });
    expect(ops(moveDrag(d, { x: 50, y: 20 }, none, 1))).toEqual([
      { type: "setPadding", widgetId: "again-1", value: { left: 12, top: 20, right: 12, bottom: 12 } },
    ]);
    expect(releaseDrag(d)).toEqual({ kind: "none" });
  });

  it("a physical left drag writes start in LTR and end in RTL, and leaves top and bottom", () => {
    const from = { left: 8, top: 2, right: 4, bottom: 1 };
    const drag = (logical: "left" | "right"): Drag => ({
      kind: "padding", id: "p", side: "left", logical, directional: true, direction: logical === "left" ? "ltr" : "rtl", sourceSeq: 1,
      start: { x: 0, y: 10 }, box, from, value: from,
    });
    expect(ops(moveDrag(drag("left"), { x: 6, y: 10 }, none, 1))).toEqual([
      { type: "setPadding", widgetId: "again-1", value: { left: 14, top: 2, right: 4, bottom: 1 } },
    ]);
    expect(ops(moveDrag(drag("right"), { x: 6, y: 10 }, none, 1))).toEqual([
      { type: "setPadding", widgetId: "again-1", value: { left: 8, top: 2, right: 10, bottom: 1 } },
    ]);
    const physical: Drag = {
      kind: "padding", id: "p", side: "left", logical: "left", directional: false, direction: "physical", sourceSeq: 1,
      start: { x: 0, y: 10 }, box, from, value: from,
    };
    expect(ops(moveDrag(physical, { x: 6, y: 10 }, none, 1))).toEqual([
      { type: "setPadding", widgetId: "again-1", value: { left: 14, top: 2, right: 4, bottom: 1 } },
    ]);
  });

  it("resize snaps within 6 screen px, so the logical threshold shrinks when zoomed in", () => {
    const d: Drag = { kind: "resize", id: "c", start: { x: 100, y: 50 }, box, width: true, height: false, xs: [110], ys: [], rect: box, guides: [] };
    expect(moveDrag(d, { x: 105, y: 50 }, none, 1)).toMatchObject({ rect: { w: 110 }, guides: [{ axis: "x", at: 110 }] });
    expect(moveDrag(d, { x: 105, y: 50 }, none, 2)).toMatchObject({ rect: { w: 105 }, guides: [] });
  });

  it("corner resize is one setSize with both dimensions", () => {
    const d: Drag = { kind: "resize", id: "c", start: { x: 100, y: 50 }, box, width: true, height: true, xs: [], ys: [], rect: box, guides: [] };
    expect(ops(moveDrag(d, { x: 120, y: 70 }, none, 1))).toEqual([{ type: "setSize", widgetId: "again-1", width: 120, height: 70 }]);
  });

  it("edge resize writes only its axis; a corner that moved one axis writes only that one", () => {
    const edge: Drag = { kind: "resize", id: "c", start: { x: 100, y: 50 }, box, width: true, height: false, xs: [], ys: [], rect: box, guides: [] };
    expect(ops(moveDrag(edge, { x: 130, y: 90 }, none, 1))).toEqual([{ type: "setSize", widgetId: "again-1", width: 130 }]);
    const corner: Drag = { ...edge, height: true };
    expect(ops(moveDrag(corner, { x: 100, y: 64 }, none, 1))).toEqual([{ type: "setSize", widgetId: "again-1", height: box.h + 14 }]);
    expect(releaseDrag(moveDrag(corner, { x: 100, y: 50 }, none, 1))).toEqual({ kind: "none" });
  });

  it("move and reorder only become drags after 3 screen px", () => {
    const move: Drag = { kind: "move", id: "m", start: { x: 10, y: 10 }, box, stack: { x: 0, y: 0, w: 400, h: 400 }, from: { left: 16, top: 16 }, xs: [], ys: [], dx: 0, dy: 0, guides: [], active: false };
    expect(isDragging(moveDrag(move, { x: 11, y: 11 }, none, 1))).toBe(false);
    expect(isDragging(moveDrag(move, { x: 11, y: 11 }, none, 3))).toBe(true);
    expect(ops(moveDrag(move, { x: 30, y: 10 }, none, 1))).toEqual([{ type: "setPosition", widgetId: "again-1", left: 36 }]);
  });

  it("Shift locks a move to the axis moved further, without snapping the other axis", () => {
    const move: Drag = { kind: "move", id: "m", start: { x: 0, y: 0 }, box, stack: { x: 0, y: 0, w: 400, h: 400 }, from: { left: 16, top: 16 }, xs: [], ys: [3], dx: 0, dy: 0, guides: [], active: false };
    const shift = { shiftKey: true, altKey: false };
    expect(moveDrag(move, { x: 30, y: 4 }, shift, 1)).toMatchObject({ dx: 30, dy: 0, guides: [] });
    expect(moveDrag(move, { x: 4, y: 30 }, shift, 1)).toMatchObject({ dx: 0, dy: 30 });
    expect(ops(moveDrag(move, { x: 30, y: 4 }, shift, 1))).toEqual([{ type: "setPosition", widgetId: "again-1", left: 46 }]);
  });

  it("resizing a Positioned writes setPosition with legal fields", () => {
    const d: Drag = { kind: "resize", id: "p", start: { x: 100, y: 50 }, box, width: true, height: true, xs: [], ys: [], rect: box, guides: [], positioned: { right: 20, top: 8 } };
    expect(ops(moveDrag(d, { x: 110, y: 60 }, none, 1))).toEqual([{ type: "setPosition", widgetId: "again-1", right: 10, width: 110, height: 60 }]);
  });

  it("move keeps the anchors the source uses (right/bottom move the other way)", () => {
    const move: Drag = { kind: "move", id: "m", start: { x: 0, y: 0 }, box, stack: { x: 0, y: 0, w: 400, h: 400 }, from: { right: 20, bottom: 8 }, xs: [], ys: [], dx: 0, dy: 0, guides: [], active: false };
    expect(ops(moveDrag(move, { x: 10, y: 5 }, none, 1))).toEqual([{ type: "setPosition", widgetId: "again-1", right: 10, bottom: 3 }]);
  });

  it("reorder sends one reorderChild with the insertion index, nothing when dropped in place", () => {
    const siblings = [{ index: 0, rect: { x: 0, y: 60, w: 100, h: 40 } }, { index: 1, rect: { x: 0, y: 110, w: 100, h: 40 } }];
    const d: Drag = { kind: "reorder", id: "a", parentId: "col", start: { x: 50, y: 20 }, box: { x: 0, y: 0, w: 100, h: 50 }, axis: "y", siblings, reversed: false, index: 0, target: 0, delta: 0, active: false };
    const moved = moveDrag(d, { x: 50, y: 140 }, none, 1);
    expect(moved).toMatchObject({ active: true, target: 2 });
    expect(releaseDrag(moved)).toEqual({ kind: "operation", operation: { type: "reorderChild", parentWidgetId: "col", widgetId: "a", targetIndex: 2 } });
    expect(releaseDrag(moveDrag(d, { x: 50, y: 30 }, none, 1))).toEqual({ kind: "none" });
    expect(dragVisuals(moved, 1).insertion).toEqual({ x: 0, y: 149, w: 100, h: 2 });
  });

  describe("moving into another parent (Phase 7 S1)", () => {
    const siblings = [{ index: 0, rect: { x: 0, y: 60, w: 100, h: 40 } }];
    // A Row beside the Column, holding two icons; the dragged Text starts in the Column.
    const row: DropTarget = {
      id: "row", type: "Row", rect: { x: 200, y: 0, w: 200, h: 40 }, axis: "x", reversed: false,
      slots: [{ index: 0, rect: { x: 200, y: 0, w: 40, h: 40 } }, { index: 1, rect: { x: 300, y: 0, w: 40, h: 40 } }],
    };
    const col: DropTarget = { id: "col", type: "Column", rect: { x: 0, y: 0, w: 120, h: 120 }, axis: "y", reversed: false, slots: [] };
    const box: DropTarget = { id: "box", type: "Container", rect: { x: 0, y: 200, w: 80, h: 80 }, reversed: false, slots: [] };
    const start: Drag = {
      kind: "reorder", id: "t", parentId: "col", start: { x: 50, y: 20 }, box: { x: 0, y: 0, w: 100, h: 40 }, axis: "y", siblings,
      reversed: false, index: 0, target: 0, delta: 0, active: false, reorderable: true, targets: [row, col, box],
    };

    it("over another parent, release sends one moveWidget at the gap under the pointer", () => {
      const d = moveDrag(start, { x: 270, y: 20 }, { shiftKey: false, altKey: false }, 1);
      expect(d).toMatchObject({ active: true, into: { id: "row", index: 1 } });
      expect(releaseDrag(d)).toEqual({ kind: "operation", operation: { type: "moveWidget", widgetId: "t", newParentWidgetId: "row", targetIndex: 1 } });
      const v = dragVisuals(d, 1);
      expect(v.dropTarget).toEqual(row.rect);
      expect(v.label).toBe("into Row · position 2 of 3");
      expect(v.insertion).toMatchObject({ x: 269, w: 2 });
    });

    it("an empty box takes it at position 1; back over the own parent it is a reorder again", () => {
      const d = moveDrag(start, { x: 40, y: 240 }, { shiftKey: false, altKey: false }, 1);
      expect(releaseDrag(d)).toEqual({ kind: "operation", operation: { type: "moveWidget", widgetId: "t", newParentWidgetId: "box", targetIndex: 0 } });
      const back = moveDrag(d, { x: 50, y: 110 }, { shiftKey: false, altKey: false }, 1);
      expect(back.kind === "reorder" && back.into).toBeUndefined();
      expect(releaseDrag(back)).toEqual({ kind: "operation", operation: { type: "reorderChild", parentWidgetId: "col", widgetId: "t", targetIndex: 1 } });
    });

    it("a parent that can't reorder only moves: dropped outside any target, nothing is sent", () => {
      const d = moveDrag({ ...start, reorderable: false }, { x: 50, y: 110 }, { shiftKey: false, altKey: false }, 1);
      expect(releaseDrag(d)).toEqual({ kind: "none" });
      expect(dragVisuals(d, 1).label).toMatch(/drop into/);
    });
  });

  it("reorder in a right-to-left Row writes the source index, not the screen index", () => {
    // Source order a, b, c laid out right to left: c | b | a. Dragging a (index 0) to the far left
    // puts it after c in source order.
    const siblings = [{ index: 0, rect: { x: 100, y: 0, w: 100, h: 40 } }, { index: 1, rect: { x: 0, y: 0, w: 100, h: 40 } }];
    const d: Drag = { kind: "reorder", id: "a", parentId: "row", start: { x: 250, y: 20 }, box: { x: 200, y: 0, w: 100, h: 40 }, axis: "x", siblings, reversed: true, index: 0, target: 0, delta: 0, active: false };
    const left = moveDrag(d, { x: 10, y: 20 }, none, 1);
    expect(left).toMatchObject({ active: true, target: 2 });
    expect(releaseDrag(left)).toMatchObject({ operation: { targetIndex: 2 } });
    // The line is drawn at the left edge of c, where the drop will land on screen.
    expect(dragVisuals(left, 1).insertion).toEqual({ x: -1, y: 0, w: 2, h: 40 });
    // Between b and c on screen = between b and c in source.
    const middle = moveDrag(d, { x: 120, y: 20 }, none, 1);
    expect(middle).toMatchObject({ target: 1 });
    expect(dragVisuals(middle, 1).insertion).toEqual({ x: 99, y: 0, w: 2, h: 40 });
    expect(releaseDrag(moveDrag(d, { x: 260, y: 20 }, none, 1))).toEqual({ kind: "none" });
  });

  it("reorder keeps source indices when some siblings are not laid out", () => {
    // Five children; the dragged one is index 4, siblings 0 and 1 are scrolled off and have no rect.
    const siblings = [
      { index: 0 }, { index: 1 },
      { index: 2, rect: { x: 0, y: 0, w: 100, h: 40 } },
      { index: 3, rect: { x: 0, y: 50, w: 100, h: 40 } },
    ];
    const d: Drag = { kind: "reorder", id: "e", parentId: "list", start: { x: 50, y: 120 }, box: { x: 0, y: 100, w: 100, h: 40 }, axis: "y", siblings, reversed: false, index: 4, target: 4, delta: 0, active: false };
    // Above the first visible sibling: just before it (index 2), not index 0.
    expect(moveDrag(d, { x: 50, y: 5 }, none, 1)).toMatchObject({ target: 2 });
    // Between the two visible siblings.
    expect(moveDrag(d, { x: 50, y: 45 }, none, 1)).toMatchObject({ target: 3 });
    expect(releaseDrag(moveDrag(d, { x: 50, y: 130 }, none, 1))).toEqual({ kind: "none" });
  });
  it("radius: inward along the diagonal grows it, clamped to 0 and half the shorter side", () => {
    expect(radiusAfterDrag(10, 4, 6, box)).toBe(15);
    expect(radiusAfterDrag(10, -30, -30, box)).toBe(0);
    expect(radiusAfterDrag(10, 200, 200, box)).toBe(25);
    const d: Drag = { kind: "radius", id: "c", start: { x: 5, y: 5 }, box, from: 10, value: 10 };
    expect(isDragging(d)).toBe(true);
    expect(releaseDrag(d)).toEqual({ kind: "none" });
    const moved = moveDrag(d, { x: 9, y: 11 }, none, 1);
    expect(dragVisuals(moved, 1).label).toBe("radius 15");
    expect(ops(moved)).toEqual([{ type: "setRadius", widgetId: "again-1", value: 15 }]);
  });
});
