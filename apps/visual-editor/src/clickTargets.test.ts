import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { LayoutRect, ViewLayout, WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";
import { clickOrder, nextClick } from "./clickTargets";
import { hitStack } from "./geometry";

/** Brew's home screen as real Flutter laid it out (written by packages/dart-runtime/test/paint_test.dart, first two cards). */
const brew = JSON.parse(readFileSync(resolve(__dirname, "testdata/brewHome.json"), "utf8")) as { records: WidgetRecord[]; rects: Record<string, WidgetLayout> };
const records = Object.fromEntries(brew.records.map((r) => [r.runtimeId, r]));
const view: ViewLayout = { devicePixelRatio: 1, physicalWidth: 411, physicalHeight: 890 };
const at = (x: number, y: number) => clickOrder(records, brew.rects, { x, y }, view);
const names = (ids: string[]) => ids.map((id) => records[id].widgetType);
const byText = (text: string) => brew.records.find((r) => brew.rects[r.runtimeId]?.text === text)!.runtimeId;
const card = brew.records.find((r) => r.widgetType === "DrinkCard")!;
const down = (id: string, ...path: number[]): string => path.reduce((cur, i) => records[cur].children[i], id);
const container = down(card.runtimeId, 0, 0, 0);

describe("the Caramel Macchiato card", () => {
  it.each([
    ["between the text and the price", 330, 440],
    ["between the picture and the text", 110, 470],
    ["in its padding", 200, 420],
    ["at its edge", 21, 460],
    ["under the last line of text", 300, 490],
  ])("a click %s selects its Container", (_where, x, y) => {
    expect(at(x, y)[0]).toBe(container);
  });

  it("a click on a text, an icon or a painted box inside it still selects that", () => {
    expect(at(180, 440)[0]).toBe(byText("Caramel Macchiato"));
    expect(names(at(126, 489))[0]).toBe("Icon");
    expect(at(150, 489)[0]).toBe(byText("4.8"));
    // The picture is an Icon that fills its Container: the box first, then the icon.
    const picture = down(container, 0, 0);
    expect(at(60, 460)).toEqual([picture, down(picture, 0)]);
  });

  it("clicking again goes on to the widgets that lie over it and around it, and comes back", () => {
    const order = at(330, 440);
    expect(names(order)).toEqual(["Container", "Expanded", "Column", "InkWell"]);
    expect(new Set(order).size).toBe(order.length);
    let selected: string | undefined;
    const seen = order.map(() => (selected = nextClick(order, selected)));
    expect(seen).toEqual(order);
    expect(nextClick(order, selected)).toBe(container);
    expect(nextClick([], undefined)).toBeUndefined();
  });

  it("every widget under the pointer that could be clicked before is still in turn", () => {
    for (let y = 412; y < 516; y += 4) {
      for (let x = 2; x < 411; x += 4) {
        const top = hitStack(records, brew.rects, { x, y })[0];
        expect(at(x, y)).toContain(top);
      }
    }
  });
});

describe("the rest of the screen", () => {
  it("an empty area of the page selects the nearest layout widget, never the Scaffold", () => {
    expect(names(at(200, 395))[0]).toBe("Row"); // Between "Popular now" and "See all".
    expect(names(at(5, 395))[0]).toBe("Padding");
    expect(names(at(200, 700))[0]).toBe("ListView");
    for (let y = 5; y < 810; y += 10) for (let x = 5; x < 411; x += 10) expect(names(at(x, y))[0]).not.toBe("Scaffold");
  });

  it("without paint facts, clicks work as they did", () => {
    const bare = Object.fromEntries(Object.entries(brew.rects).map(([id, { box, visible }]) => [id, { box, visible }]));
    expect(names(clickOrder(records, bare, { x: 200, y: 420 }, view))).toEqual(["Container", "InkWell"]);
    expect(names(clickOrder(records, bare, { x: 110, y: 470 }, view))[0]).toBe("Row");
  });

  it("the search box, the banner and a chip select what is painted", () => {
    expect(names(at(300, 115))[0]).toBe("Container");
    expect(names(at(300, 270))[0]).toBe("Container");
    expect(names(at(105, 335))[0]).toBe("ChoiceChip");
    expect(names(at(60, 335))[0]).toBe("Text");
  });

  it("a painted box in a Positioned gives the Positioned first, so that it can be dragged", () => {
    expect(names(at(323, 175))).toEqual(["Positioned", "Container"]);
  });
});

/** A tree from nested `[id, type, box, extra, children]`. */
type Node = [id: string, type: string, box: LayoutRect, extra?: Partial<WidgetLayout> & { kind?: WidgetRecord["editKind"] }, children?: Node[]];
function build(root: Node) {
  const recs: Record<string, WidgetRecord> = {};
  const rects: Record<string, WidgetLayout> = {};
  const add = ([id, widgetType, box, { kind = "editable", ...layout } = {}, children = []]: Node, parent?: string) => {
    recs[id] = { runtimeId: id, widgetType, parentRuntimeId: parent, children: children.map((c) => c[0]), createdByLocalProject: true, editable: kind === "editable" || kind === "repeated", editKind: kind, supportedOperations: [] };
    rects[id] = { box, visible: box, ...layout };
    children.forEach((c) => add(c, id));
  };
  add(root);
  return (x: number, y: number, v: ViewLayout | undefined = { devicePixelRatio: 2, physicalWidth: 800, physicalHeight: 1600 }) => clickOrder(recs, rects, { x, y }, v);
}

describe("other layouts", () => {
  it("a margin is not painted: a click there goes past the Container", () => {
    const click = build(["outer", "Card", [0, 0, 300, 300], { fills: true }, [["c", "Container", [50, 50, 100, 100], { fills: [60, 60, 80, 80] }, [["row", "Row", [60, 60, 80, 80]]]]]]);
    expect(click(55, 55)[0]).toBe("outer");
    expect(click(100, 100)[0]).toBe("c");
  });

  it("a button is one thing, also between the icon and the words inside it", () => {
    const click = build(["card", "Container", [0, 0, 300, 300], { fills: true }, [
      ["button", "TextButton", [50, 50, 200, 40], { solid: true }, [["row", "Row", [60, 60, 180, 20], {}, [["icon", "Icon", [60, 60, 20, 20], { solid: true }], ["label", "Text", [100, 60, 50, 20], { solid: true }]]]]],
    ]]);
    expect(click(90, 70)[0]).toBe("button");
    expect(click(55, 55)[0]).toBe("button");
    expect(click(70, 70)[0]).toBe("icon");
    expect(click(110, 70)[0]).toBe("label");
  });

  it("a background that is a neighbour in a Stack counts, and so does a text on top of an empty Column", () => {
    const click = build(["stack", "Stack", [0, 0, 300, 300], {}, [
      ["back", "Container", [0, 0, 300, 300], { fills: true }],
      ["column", "Column", [0, 0, 300, 300], {}, [["row", "Row", [0, 0, 300, 100]]]],
      ["text", "Text", [10, 10, 50, 20], { solid: true }],
    ]]);
    expect(click(200, 50)[0]).toBe("back");
    expect(click(20, 20)[0]).toBe("text");
  });

  it("a full-screen colour gives way to the nearer Padding, but fills a cell of the component canvas", () => {
    const click = build(["page", "Container", [0, 0, 400, 700], { fills: true }, [["pad", "Padding", [0, 0, 400, 100], {}, [["t", "Text", [20, 20, 50, 20], { solid: true }]]]]]);
    expect(click(5, 5)[0]).toBe("pad");
    expect(click(5, 500)[0]).toBe("page");
    expect(clickOrderIn(click, 5, 5)[0]).toBe("page");
  });
  const clickOrderIn = (click: ReturnType<typeof build>, x: number, y: number) => click(x, y, { devicePixelRatio: 0, physicalWidth: 0, physicalHeight: 0 });

  it("only a background that can be changed is preferred", () => {
    const click = build(["card", "Card", [0, 0, 300, 300], { fills: true }, [["ink", "Ink", [10, 10, 200, 200], { fills: true, kind: "unsupported" }, [["row", "Row", [20, 20, 100, 100]]]]]]);
    expect(click(50, 50)[0]).toBe("card");
  });

  it("an empty Scaffold is selected rather than what is around it", () => {
    const click = build(["app", "App", [0, 0, 400, 800], { kind: "custom" }, [["m", "MaterialApp", [0, 0, 400, 800], { kind: "unsupported" }, [["s", "Scaffold", [0, 0, 400, 800], { fills: true }]]]]]);
    expect(click(50, 50)[0]).toBe("s");
  });

  it("a plain coloured box in an Expanded is selected at once, too", () => {
    const click = build(["expanded", "Expanded", [0, 0, 100, 100], {}, [["box", "Container", [0, 0, 100, 100], { fills: true }]]]);
    expect(click(5, 5)).toEqual(["box", "expanded"]);
  });

  it("a card in an Expanded is selected at once; a Divider is not taken for a gap", () => {
    const click = build(["card", "Card", [0, 0, 300, 300], { fills: true }, [
      ["expanded", "Expanded", [0, 0, 300, 100], {}, [["box", "Container", [0, 0, 300, 100], { fills: true }, [["row", "Row", [10, 10, 50, 50]]]]]],
      ["divider", "Divider", [0, 100, 300, 16], { fills: [0, 107, 300, 1] }],
      ["gap", "SizedBox", [0, 116, 300, 16]],
    ]]);
    expect(click(5, 5)).toEqual(["box", "expanded"]);
    expect(click(50, 102)[0]).toBe("divider");
    expect(click(50, 120)).toEqual(["card", "gap"]);
  });

  it("an InkWell around a Text of the same size does not take its click", () => {
    const click = build(["ink", "InkWell", [0, 0, 50, 20], { kind: "unsupported" }, [["t", "Text", [0, 0, 50, 20], { solid: true }]]]);
    expect(click(5, 5)).toEqual(["t", "ink"]);
  });
});
