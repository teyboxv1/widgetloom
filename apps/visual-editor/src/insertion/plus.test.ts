import type { WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";
import { plusSpots } from "./plus";

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...r,
});
const lay = (x: number, y: number, w: number, h: number): WidgetLayout => ({ box: [x, y, w, h], visible: [x, y, w, h] });

// A Column of three 40px rows, 10px apart.
const col = rec({ runtimeId: "col", widgetType: "Column", children: ["a", "b", "c"], supportedOperations: ["insertWidget"] });
const a = rec({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "col" });
const b = rec({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "col" });
const c = rec({ runtimeId: "c", widgetType: "Text", parentRuntimeId: "col" });
const records = Object.fromEntries([col, a, b, c].map((r) => [r.runtimeId, r]));
const rects = { col: lay(0, 0, 200, 140), a: lay(0, 0, 200, 40), b: lay(0, 50, 200, 40), c: lay(0, 100, 200, 40) };

describe("hover + between children (Phase 7 S1)", () => {
  it("a hovered child gets a + in the gap before and after it, at the gap's middle", () => {
    expect(plusSpots(records, rects, "b", 1)).toEqual([
      { key: "col:1", x: 100, y: 45, recordId: "b", position: "before" },
      { key: "col:2", x: 100, y: 95, recordId: "c", position: "before" },
    ]);
    // After the last child: the palette opens "after" it.
    expect(plusSpots(records, rects, "c", 1).at(-1)).toMatchObject({ y: 140, recordId: "c", position: "after" });
  });

  it("the hovered Column itself shows every gap; an empty one shows one + that inserts inside", () => {
    expect(plusSpots(records, rects, "col", 1).map((s) => s.y)).toEqual([0, 45, 95, 140]);
    const empty = rec({ runtimeId: "e", widgetType: "Row", supportedOperations: ["insertWidget"] });
    expect(plusSpots({ e: empty }, { e: lay(0, 0, 100, 20) }, "e", 1)).toEqual([{ key: "e:in", x: 50, y: 10, recordId: "e", position: "inside" }]);
  });

  it("nothing for parents that don't take new children or are inspect-only", () => {
    const fixed = { ...records, col: { ...col, supportedOperations: [] } };
    expect(plusSpots(fixed, rects, "b", 1)).toEqual([]);
    const shared = { ...records, col: { ...col, editable: false, editKind: "custom" as const } };
    expect(plusSpots(shared, rects, "b", 1)).toEqual([]);
  });
});
