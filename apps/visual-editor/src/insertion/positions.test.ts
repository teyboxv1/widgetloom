import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { anchorAt, enginePlacement, mapChildren, parseWebviewToHost, type ChildEntry, type ChildList, type WidgetLayout, type WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it, vi } from "vitest";
import { widgetMenu, type MenuContext, type MenuItem } from "../context-menu/actions";
import { gapLine, insertionIndex } from "../geometry";
import { layerDrop, stepMove } from "../layers/dnd";
import { insertTarget } from "./compat";
import { plusSpots } from "./plus";
import { anchored, gapText, moveReason, moveTo, placesOf, placeSlots, type FileLists } from "./positions";
import { previewVisuals } from "./preview";

interface SharedCase {
  name: string;
  list: { entries?: ChildEntry[] };
  screens: { why: string; at: ([number, number] | null)[]; entries: (number | null)[] | null }[];
}
const shared = JSON.parse(readFileSync(resolve(__dirname, "../../../../packages/dart-code-engine/test/fixtures/child_lists.json"), "utf8")) as SharedCase[];

describe("which entry made each widget on screen (the engine's cases)", () => {
  for (const c of shared) {
    for (const s of c.screens) {
      it(`${c.name}: ${s.why}`, () => {
        const mapped = mapChildren(c.list.entries!, s.at);
        expect(mapped ? mapped.map((k) => k ?? null) : null).toEqual(s.entries);
      });
    }
  }
});

// Brew's Home: a ListView of plain sections, then `for (final d in shown) DrinkCard(...)`.
const file = "/w/lib/home.dart";
const rec = (runtimeId: string, widgetType: string, line: number, column: number, r: Partial<WidgetRecord> = {}): WidgetRecord => ({
  runtimeId, widgetType, children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: ["wrapWidget"],
  parentRuntimeId: "list", source: { file, line, column }, ...r,
});
const entry = (kind: ChildEntry["kind"], from: number, to: number, local?: boolean): ChildEntry => ({ kind, at: [from, 11, to, 12], ...(local ? { local } : {}) });
const listOps = ["insertWidget", "reorderChild", "moveWidget"];
const cards = ["d1", "d2", "d3"].map((id, i) => rec(id, "DrinkCard", 41, 13, { editable: false, editKind: "custom", supportedOperations: [], repeatCount: 3, repeatIndex: i }));
const header = rec("header", "Padding", 10, 11);
const promo = rec("promo", "Padding", 20, 11);
const title = rec("title", "Padding", 30, 11);
const home = (children: string[]) => rec("list", "ListView", 5, 14, { parentRuntimeId: null, children, supportedOperations: listOps });
const map = (...rs: WidgetRecord[]) => Object.fromEntries(rs.map((r) => [r.runtimeId, r]));
const lists = (entries?: ChildEntry[], expression?: string): FileLists => ({ file, lists: [{ at: [5, 14, 5, 22], entries, expression } as ChildList] });
const brew = lists([entry("widget", 10, 15), entry("widget", 20, 25), entry("widget", 30, 35), entry("for", 40, 45, true)]);
const all = map(home(["header", "promo", "title", "d1", "d2", "d3"]), header, promo, title, ...cards);
const at = (records: Record<string, WidgetRecord>) => records.list;

describe("a list with a `for` (Brew's Home)", () => {
  it("counts everything the `for` makes as one place", () => {
    const p = placesOf(at(all), all, brew);
    expect(p.total).toBe(4);
    expect(p.places.map((x) => [x.rank, x.ids])).toEqual([[0, ["header"]], [1, ["promo"]], [2, ["title"]], [3, ["d1", "d2", "d3"]]]);
    // Before the source is read, copies of one constructor call side by side already count as one.
    expect(placesOf(at(all), all).total).toBe(4);
  });

  it("moves a plain widget past the whole `for`, and names it in the operation", () => {
    expect(moveTo(title, at(all), all, 3, brew)).toEqual({ rank: 3, anchor: { side: "after", widgetId: "d3" } });
    expect(moveTo(promo, at(all), all, 0, brew)).toEqual({ rank: 0, anchor: { side: "before", widgetId: "header" } });
    expect(stepMove(all, "title", 1, brew)).toMatchObject({ ok: true, operation: { targetIndex: 3, anchor: { side: "after", widgetId: "d3" } } });
    expect(moveTo(title, at(all), all, 4, brew).reason).toBe("Already last");
  });

  it("an item of the `for` can't be moved by itself, and says so before anything is sent", () => {
    const reason = "A `for` loop makes this DrinkCard, so it can't be moved by itself. Move the widgets around it instead.";
    expect(moveReason(cards[1], at(all), all, brew)).toBe(reason);
    expect(stepMove(all, "d2", -1, brew)).toEqual({ ok: false, reason });
    expect(layerDrop(all, "d2", "header", "before", brew)).toEqual({ ok: false, reason });
    // One item looks like a plain widget until the source is read.
    const one = map(home(["header", "d1"]), header, { ...cards[0], repeatCount: 1 });
    expect(moveReason(cards[0], at(one), one, brew)).toBe(reason);
    expect(moveReason(cards[1], at(all), all)).toMatch(/^The same code makes these 3 DrinkCards/);
  });

  it("a lazy ListView that dropped its first sections: positions come from the source", () => {
    const scrolled = map(home(["title", "d1", "d2"]), title, ...cards);
    const p = placesOf(at(scrolled), scrolled, brew);
    expect([p.places[0].rank, p.total]).toEqual([2, 4]);
    expect(moveTo(title, at(scrolled), scrolled, -1, brew).reason).toMatch(/not on screen\. Scroll the app/);
    expect(insertTarget(title, scrolled, "after", brew).target).toMatchObject({ index: 3, count: 4, anchor: { side: "after", widgetId: "title" } });
  });

  it("the tree refuses a drop between two items: its line would be drawn where nothing can go", () => {
    expect(layerDrop(all, "promo", "d1", "after", brew)).toEqual({ ok: false, reason: expect.stringMatching(/^Nothing can go between these DrinkCard widgets/) });
    expect(layerDrop(all, "promo", "d1", "before", brew)).toMatchObject({ ok: true, operation: { targetIndex: 2, anchor: { side: "before", widgetId: "d1" } } });
    expect(layerDrop(all, "promo", "d3", "after", brew)).toMatchObject({ ok: true, operation: { targetIndex: 3, anchor: { side: "after", widgetId: "d3" } } });
    expect(layerDrop(all, "title", "d1", "before", brew)).toEqual({ ok: true });
  });

  it("the context menu disables Up and Down with the reason, and numbers Down past the `for`", () => {
    const apply = vi.fn();
    const ctx = (record: WidgetRecord, known = brew): MenuContext => ({
      record, records: all, busy: false, history: { entries: [], cursor: 0 }, select: vi.fn(), reveal: vi.fn(), apply, command: vi.fn(), known,
    });
    const item = (record: WidgetRecord, id: string, known = brew) => widgetMenu(ctx(record, known)).find((e): e is MenuItem => "id" in e && e.id === id)!;
    expect(item(cards[1], "earlier").disabled).toMatch(/^A `for` loop makes this DrinkCard/);
    expect(item(cards[1], "later").disabled).toMatch(/^A `for` loop makes this DrinkCard/);
    item(title, "later").run!();
    expect(apply).toHaveBeenCalledWith({ type: "reorderChild", parentWidgetId: "list", widgetId: "title", targetIndex: 3, anchor: { side: "after", widgetId: "d3" } });
    const variable = lists(undefined, "sections");
    for (const id of ["earlier", "later", "insertBefore", "insertAfter", "insertInside"]) {
      if (id === "insertInside") continue;
      expect(item(promo, id, variable).disabled, id).toMatch(/come from `sections`, not from a list written here/);
    }
  });
});

describe("the canvas line is where the widget lands", () => {
  const layout = (y: number, h: number): WidgetLayout => ({ box: [0, y, 100, h], visible: [0, y, 100, h] });
  const rects: Record<string, WidgetLayout> = { list: layout(0, 400), header: layout(0, 40), promo: layout(40, 40), title: layout(80, 40), d1: layout(120, 60), d2: layout(180, 60), d3: layout(240, 60) };
  const rectOf = (id: string) => ({ x: rects[id].box[0], y: rects[id].box[1], w: rects[id].box[2], h: rects[id].box[3] });
  const drop = (y: number) => {
    const slots = placeSlots(placesOf(at(all), all, brew), rectOf, "promo");
    const targetIndex = insertionIndex(slots, "y", y)!;
    const op = anchored({ type: "reorderChild", parentWidgetId: "list", widgetId: "promo", targetIndex }, all, brew);
    return { line: gapLine(slots, targetIndex, "y", false, rectOf("promo"), 1).y + 1, op, slots: slots.length };
  };

  it("a drop inside the `for` snaps to its nearer edge", () => {
    expect(drop(190)).toMatchObject({ line: 120, slots: 3, op: { targetIndex: 2, anchor: { side: "after", widgetId: "title" } } });
    expect(drop(230)).toMatchObject({ line: 300, op: { targetIndex: 3, anchor: { side: "after", widgetId: "d3" } } });
    expect(drop(5)).toMatchObject({ line: 0, op: { targetIndex: 0, anchor: { side: "before", widgetId: "header" } } });
  });

  it("moving in from another parent goes next to the widget the line touches", () => {
    const op = { type: "moveWidget", widgetId: "x", newParentWidgetId: "list", targetIndex: 3 } as const;
    expect(anchored(op, all, brew)).toEqual({ ...op, anchor: { side: "after", widgetId: "title" } });
    const p = placesOf(at(all), all, brew);
    expect([0, 3, 4].map((k) => gapText(p, all, k))).toEqual(["Before Padding", "After Padding", "After 3 DrinkCards"]);
  });

  it("inserting before or after an item is before or after them all, and says so", () => {
    const text = map(...Object.values(all).map((r) => (r.widgetType === "DrinkCard" ? { ...r, widgetType: "Text", editable: true, editKind: "repeated" as const } : r)));
    const before = insertTarget(text.d2, text, "before", brew).target!;
    expect(before).toMatchObject({ index: 3, count: 4, note: "A `for` loop makes these 3 Texts, so this goes before all of them." });
    const after = insertTarget(text.d2, text, "after", brew).target!;
    expect(after).toMatchObject({ index: 4, note: "A `for` loop makes these 3 Texts, so this goes after all of them." });
    const line = (index: number) => previewVisuals({ kind: "insert", parentId: "list", index, label: "Text" }, text, rects, 1, brew);
    expect(line(before.index)).toMatchObject({ label: "Text · position 4 of 5", line: { y: 119 } });
    expect(line(after.index)).toMatchObject({ label: "Text · position 5 of 5", line: { y: 299 } });
    expect(insertTarget(title, all, "after", brew).target!.note).toBeUndefined();
  });

  it("no + between two items of the `for`", () => {
    expect(plusSpots(all, rects, "list", 1, brew).map((s) => s.y)).toEqual([0, 40, 80, 120, 300]);
    expect(plusSpots(all, rects, "d2", 1, brew)).toEqual([]);
    expect(plusSpots(all, rects, "d1", 1, brew).map((s) => [s.recordId, s.position])).toEqual([["d1", "before"]]);
    expect(plusSpots(all, rects, "d3", 1, brew).map((s) => [s.recordId, s.position])).toEqual([["d3", "after"]]);
    expect(plusSpots(all, rects, "list", 1, lists(undefined, "sections"))).toEqual([]);
  });

  it("the end of a list that is scrolled away is outlined, not drawn as a line somewhere else", () => {
    const top = map(home(["header"]), header);
    const v = previewVisuals({ kind: "insert", parentId: "list", index: 3, label: "Text" }, top, rects, 1, brew);
    expect(v.line).toBeUndefined();
    expect(v.label).toBe("Text · position 4 of 4, off screen");
  });
});

describe("other blocks", () => {
  it("an `if` that shows nothing has no place; one that shows a widget has one, and it can't move", () => {
    const known = lists([entry("widget", 10, 15), entry("if", 20, 25, true), entry("widget", 30, 35)]);
    const off = map(home(["header", "title"]), header, title);
    expect(placesOf(at(off), off, known)).toMatchObject({ total: 2, places: [{ rank: 0 }, { rank: 1 }] });
    expect(moveTo(title, at(off), off, 0, known).anchor).toEqual({ side: "before", widgetId: "header" });
    const on = map(home(["header", "promo", "title"]), header, promo, title);
    expect(moveReason(promo, at(on), on, known)).toMatch(/^An `if` in the code decides whether this Padding shows/);
  });

  it("two `for`s next to each other are two places", () => {
    const known = lists([entry("for", 20, 25, true), entry("for", 40, 45, true)]);
    const two = map(home(["p1", "p2", "d1", "d2"]), rec("p1", "Padding", 21, 13), rec("p2", "Padding", 21, 13), cards[0], cards[1]);
    expect(placesOf(at(two), two, known).places.map((p) => p.ids)).toEqual([["p1", "p2"], ["d1", "d2"]]);
    expect(insertTarget(two.p2, two, "after", known).target).toMatchObject({ index: 1, anchor: { side: "after", widgetId: "p2" } });
  });

  it("refuses a parent whose children are not a list, or that no longer match the code", () => {
    expect(insertTarget(at(all), all, "inside", lists(undefined, "sections")).reason).toBe("The widgets in this ListView come from `sections`, not from a list written here. Change it in the code.");
    expect(insertTarget(at(all), all, "inside", { file, lists: [] }).reason).toMatch(/has no list of widgets in the code/);
    const swapped = map(home(["title", "header"]), header, title);
    expect(insertTarget(title, swapped, "after", brew).reason).toMatch(/no longer matches the code\. Restart the app/);
    // Lists of another file say nothing about this one.
    expect(insertTarget(title, all, "after", { file: "/w/lib/other.dart", lists: [] }).reason).toBeUndefined();
  });

  it("a widget built elsewhere next to a block that could have made it can't be used as a neighbour", () => {
    const known = lists([entry("widget", 10, 15), entry("for", 20, 25), entry("expression", 30, 35)]);
    const helper = rec("h", "Text", 90, 3);
    const records = map(home(["header", "h", "h2"]), header, helper, { ...helper, runtimeId: "h2" });
    expect(insertTarget(helper, records, "after", known).reason).toMatch(/built in another part of the code/);
    expect(moveTo(header, at(records), records, 1, known).reason).toMatch(/^The Text next to this spot is built in another part/);
  });
});

describe("what the host sends the engine", () => {
  const get = (id: string) => all[id];
  it("names the neighbour and every child's location", () => {
    expect(enginePlacement(at(all), get, { side: "after", widgetId: "d2" })).toEqual({ side: "after", child: 4, children: [[10, 11], [20, 11], [30, 11], [41, 13], [41, 13], [41, 13]] });
    expect(enginePlacement(at(all), get, { side: "end" })).toEqual({ side: "end" });
    expect(() => enginePlacement(at(all), get, { side: "after", widgetId: "gone" })).toThrow(/no longer in this ListView/);
  });

  it("an index without an anchor counts on-screen children", () => {
    expect(anchorAt(at(all), 0)).toEqual({ side: "before", widgetId: "header" });
    expect(anchorAt(at(all), 6)).toEqual({ side: "after", widgetId: "d3" });
    expect(anchorAt(at(all), 0, "promo")).toEqual({ side: "before", widgetId: "header" });
    expect(anchorAt(at(all), 2, "promo")).toEqual({ side: "after", widgetId: "title" });
    expect(anchorAt(at(all), 1, "promo")).toEqual({ side: "before", widgetId: "promo" });
    expect(anchorAt(home([]), 0)).toEqual({ side: "end" });
    expect(() => anchorAt(at(all), 7)).toThrow(/out of range/);
  });

  it("validates the anchor", () => {
    const send = (anchor: unknown) => parseWebviewToHost({ kind: "applyOperation", operation: { type: "reorderChild", parentWidgetId: "p", widgetId: "w", targetIndex: 0, anchor } });
    expect(send({ side: "after", widgetId: "inspector-3" })).toMatchObject({ ok: true, value: { operation: { anchor: { side: "after", widgetId: "inspector-3" } } } });
    expect(send({ side: "end" }).ok).toBe(true);
    for (const bad of [{ side: "left", widgetId: "a" }, { side: "after" }, { side: "end", widgetId: "a" }, { side: "after", widgetId: "a", line: 3 }, "end", null]) {
      expect(send(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});
