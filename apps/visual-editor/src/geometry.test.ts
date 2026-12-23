import type { WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";
import { axisReversed, hitStack, hitTest, insertionIndex, isClippedAway, isUnpainted, paintedRects, paintedScreen } from "./geometry";

const rec = (runtimeId: string, parentRuntimeId?: string): WidgetRecord => ({
  runtimeId,
  widgetType: "W",
  parentRuntimeId,
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
});
const at = (x: number, y: number, w: number, h: number): WidgetLayout => ({ box: [x, y, w, h], visible: [x, y, w, h] });

// A Stack with two overlapping children; the second one paints on top. The first has a child.
const records = Object.fromEntries(
  [rec("stack"), rec("a", "stack"), rec("aChild", "a"), rec("b", "stack")].map((r) => [r.runtimeId, r]),
);
const rects = { stack: at(0, 0, 200, 200), a: at(0, 0, 100, 100), aChild: at(10, 10, 20, 20), b: at(50, 50, 100, 100) };

describe("hit stack", () => {
  it("lists everything under the point, topmost first, and agrees with hitTest", () => {
    expect(hitStack(records, rects, { x: 60, y: 60 })).toEqual(["b", "a", "stack"]);
    expect(hitStack(records, rects, { x: 15, y: 15 })).toEqual(["aChild", "a", "stack"]);
    for (const p of [{ x: 60, y: 60 }, { x: 15, y: 15 }, { x: 190, y: 190 }]) {
      expect(hitStack(records, rects, p)[0]).toBe(hitTest(records, rects, p));
    }
    expect(hitStack(records, rects, { x: 500, y: 500 })).toEqual([]);
  });
});

describe("reorder direction", () => {
  const r = (x: number, y = 0) => ({ x, y, w: 10, h: 10 });

  it("reads reversal from the rects in source order", () => {
    expect(axisReversed([r(0), r(20), r(40)], "x")).toBe(false);
    expect(axisReversed([r(40), r(20), r(0)], "x")).toBe(true);
    expect(axisReversed([r(0, 40), r(0, 0)], "y")).toBe(true);
  });

  it("does not call a layout reversed without evidence", () => {
    expect(axisReversed([r(0), r(0)], "x")).toBe(false);
    expect(axisReversed([undefined, r(5), undefined], "x")).toBe(false);
    expect(axisReversed([], "y")).toBe(false);
    // Missing rects are skipped, not treated as position 0.
    expect(axisReversed([r(10), undefined, r(30)], "x")).toBe(false);
  });

  it("has no index when no sibling is laid out", () => {
    expect(insertionIndex([{ index: 0 }, { index: 1 }], "y", 50)).toBeUndefined();
  });
});

describe("what is painted", () => {
  const hidden = (x: number, y: number, w: number, h: number): WidgetLayout => ({ box: [x, y, w, h], visible: [x, y, 0, 0], painted: false });
  const typed = (id: string, widgetType: string, parent?: string) => ({ ...rec(id, parent), widgetType });
  // Shell > IndexedStack > [Home > homeText, Cart > cartList > cartRow]; the cart is deeper but not showing.
  const tree = Object.fromEntries(
    [
      typed("shell", "ShellScreen"), typed("tabs", "IndexedStack", "shell"),
      typed("home", "HomeScreen", "tabs"), typed("homeText", "Text", "home"),
      typed("cart", "CartScreen", "tabs"), typed("cartList", "ListView", "cart"), typed("cartSliver", "SliverList", "cartList"), typed("cartRow", "Row", "cartList"),
    ].map((r) => [r.runtimeId, r]),
  );
  const screens = new Set(["ShellScreen", "HomeScreen", "CartScreen"]);
  const onHome = {
    shell: at(0, 0, 400, 800), tabs: at(0, 0, 400, 700),
    home: at(0, 0, 400, 700), homeText: at(20, 20, 100, 20),
    cart: hidden(0, 0, 400, 700), cartList: hidden(0, 0, 400, 700), cartRow: hidden(0, 0, 400, 60),
  };
  const onCart = {
    ...onHome,
    home: hidden(0, 0, 400, 700), homeText: hidden(20, 20, 100, 20),
    cart: at(0, 0, 400, 700), cartList: at(0, 0, 400, 700), cartRow: at(0, 0, 400, 60),
  };

  it("a point never hits a hidden tab, however deep its widgets are", () => {
    for (let x = 5; x < 400; x += 10) {
      for (let y = 5; y < 800; y += 10) {
        const stack = hitStack(tree, onHome, { x, y });
        expect(stack.some((id) => id.startsWith("cart"))).toBe(false);
        expect(stack[0]).toBe(hitTest(tree, onHome, { x, y }));
      }
    }
    expect(hitTest(tree, onHome, { x: 30, y: 30 })).toBe("homeText");
    expect(hitTest(tree, onCart, { x: 30, y: 30 })).toBe("cartRow");
  });

  it("paintedRects drops hidden widgets and returns the same object when there are none", () => {
    expect(Object.keys(paintedRects(onHome))).toEqual(["shell", "tabs", "home", "homeText"]);
    expect(paintedRects(rects)).toBe(rects);
  });

  it("scrolled away is not unpainted; a widget without a rect goes by the one around it", () => {
    const scrolled: WidgetLayout = { box: [0, 900, 100, 50], visible: [0, 900, 0, 0] };
    expect(isUnpainted(tree, { ...onHome, homeText: scrolled }, "homeText")).toBe(false);
    expect(isClippedAway(scrolled)).toBe(true);
    expect(isClippedAway({ box: [0, 10, 0, 8], visible: [0, 10, 0, 0] })).toBe(false);
    expect(isUnpainted(tree, onHome, "cartRow")).toBe(true);
    expect(isUnpainted(tree, onHome, "cartSliver")).toBe(true);
    expect(isUnpainted(tree, onHome, "home")).toBe(false);
    expect(isUnpainted(tree, undefined, "home")).toBe(false);
  });

  it("the painted screen is the innermost one showing", () => {
    expect(paintedScreen(tree, onHome, screens)).toBe("HomeScreen");
    expect(paintedScreen(tree, onCart, screens)).toBe("CartScreen");
    expect(paintedScreen(tree, onHome, new Set(["CartScreen"]))).toBeUndefined();
    // Two screens side by side in a pager: the one that takes most of the view.
    expect(paintedScreen(tree, { ...onHome, home: at(0, 0, 40, 700), cart: at(40, 0, 360, 700) }, screens)).toBe("CartScreen");
  });
});
