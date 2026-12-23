import type { WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";
import { dragReason, layerDrop, stepMove } from "./dnd";

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...r,
});
const map = (...rs: WidgetRecord[]) => Object.fromEntries(rs.map((r) => [r.runtimeId, r]));
const col = rec({ runtimeId: "col", widgetType: "Column", children: ["a", "b", "c"], supportedOperations: ["reorderChild"] });
const a = rec({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "col" });
const b = rec({ runtimeId: "b", widgetType: "Row", parentRuntimeId: "col", children: ["i"] });
const c = rec({ runtimeId: "c", widgetType: "Text", parentRuntimeId: "col" });
const i = rec({ runtimeId: "i", widgetType: "Icon", parentRuntimeId: "b" });
const records = map(col, a, b, c, i);
const op = (id: string, targetIndex: number, side: string, widgetId: string) => ({ type: "reorderChild", parentWidgetId: "col", widgetId: id, targetIndex, anchor: { side, widgetId } });

describe("layers drag-reorder", () => {
  it("drops within the same parent at the final index the engine expects", () => {
    expect(layerDrop(records, "a", "c", "after")).toEqual({ ok: true, operation: op("a", 2, "after", "c") });
    expect(layerDrop(records, "a", "c", "before")).toEqual({ ok: true, operation: op("a", 1, "before", "c") });
    expect(layerDrop(records, "c", "a", "before")).toEqual({ ok: true, operation: op("c", 0, "before", "a") });
    expect(layerDrop(records, "c", "b", "after")).toEqual({ ok: true });
    expect(layerDrop(records, "a", "a", "after")).toEqual({ ok: true });
  });

  it("refuses targets that can't take a moved widget, and the root, with a reason", () => {
    expect(layerDrop(records, "a", "i", "before")).toEqual({ ok: false, reason: expect.stringMatching(/Nothing can be dropped into this Row/) });
    expect(dragReason(col, records)).toMatch(/outermost/);
    expect(stepMove(records, "i", 1)).toEqual({ ok: false, reason: expect.stringMatching(/order in this Row can't be changed/) });
  });

  describe("moving to another parent (Phase 7 S1)", () => {
    const row = rec({ runtimeId: "b", widgetType: "Row", parentRuntimeId: "col", children: ["i"], supportedOperations: ["reorderChild", "moveWidget"] });
    const colM = rec({ ...col, supportedOperations: ["reorderChild", "moveWidget"] });
    const box = rec({ runtimeId: "box", widgetType: "Container", parentRuntimeId: "col", supportedOperations: ["moveWidget"] });
    const all = map({ ...colM, children: ["a", "b", "c", "box"] }, a, row, c, i, box);
    const move = (id: string, to: string, targetIndex: number, side: string, widgetId?: string) => ({ type: "moveWidget", widgetId: id, newParentWidgetId: to, targetIndex, anchor: widgetId ? { side, widgetId } : { side } });

    it("drops next to a row in another parent, at that row's position", () => {
      expect(layerDrop(all, "a", "i", "before")).toEqual({ ok: true, operation: move("a", "b", 0, "before", "i") });
      expect(layerDrop(all, "a", "i", "after")).toEqual({ ok: true, operation: move("a", "b", 1, "after", "i") });
      expect(layerDrop(all, "i", "c", "after")).toEqual({ ok: true, operation: move("i", "col", 3, "after", "c") });
    });

    it("drops inside a row that takes children or an empty child slot, at the end", () => {
      expect(layerDrop(all, "a", "b", "inside")).toEqual({ ok: true, operation: move("a", "b", 1, "end") });
      expect(layerDrop(all, "c", "box", "inside")).toEqual({ ok: true, operation: move("c", "box", 0, "end") });
      expect(layerDrop(all, "a", "col", "inside")).toEqual({ ok: true });
    });

    it("refuses moving a widget into itself and across files", () => {
      expect(layerDrop(all, "b", "i", "before")).toEqual({ ok: false, reason: expect.stringMatching(/inside itself/) });
      const far = rec({ runtimeId: "far", widgetType: "Column", parentRuntimeId: "col", supportedOperations: ["moveWidget"], source: { file: "/w/lib/other.dart", line: 3, column: 1 } });
      expect(layerDrop(map(...Object.values(all), far), "a", "far", "inside")).toEqual({ ok: false, reason: expect.stringMatching(/another file/) });
    });
  });

  it("Alt+arrows step one place and stop at the ends", () => {
    expect(stepMove(records, "b", -1)).toEqual({ ok: true, operation: op("b", 0, "before", "a") });
    expect(stepMove(records, "c", 1)).toEqual({ ok: false, reason: "Already last" });
  });
});
