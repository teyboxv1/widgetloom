import type { WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";
import { ancestorIds, flattenTree, treeKey, type TreeQuery } from "./treeModel";

const rec = (runtimeId: string, widgetType: string, children: string[] = [], parentRuntimeId?: string, editable = true): WidgetRecord => ({
  runtimeId,
  widgetType,
  children,
  parentRuntimeId,
  createdByLocalProject: true,
  editable,
  editKind: editable ? "editable" : "unsupported",
  supportedOperations: [],
  source: { file: `C:\\w\\lib\\${runtimeId === "card" ? "card.dart" : "main.dart"}`, line: 1, column: 1 },
});

//  scaffold
//   └ column
//      ├ text
//      ├ row ─ icon (not editable)
//      └ card
const records = Object.fromEntries(
  [
    rec("scaffold", "Scaffold", ["column"]),
    rec("column", "Column", ["text", "row", "card"], "scaffold"),
    rec("text", "Text", [], "column"),
    rec("row", "Row", ["icon"], "column"),
    rec("icon", "Icon", [], "row", false),
    rec("card", "Card", [], "column"),
  ].map((r) => [r.runtimeId, r]),
);
const q = (over: Partial<TreeQuery> = {}): TreeQuery => ({ collapsed: new Set(), filter: "", editableOnly: false, ...over });
const ids = (query: TreeQuery) => flattenTree(records, ["scaffold"], query).map((r) => r.id);

describe("layers tree model", () => {
  it("flattens in tree order with depths", () => {
    const rows = flattenTree(records, ["scaffold"], q());
    expect(rows.map((r) => [r.id, r.depth])).toEqual([
      ["scaffold", 0], ["column", 1], ["text", 2], ["row", 2], ["icon", 3], ["card", 2],
    ]);
    expect(rows.find((r) => r.id === "text")).toMatchObject({ hasChildren: false, expanded: false });
  });

  it("collapsing hides descendants only", () => {
    expect(ids(q({ collapsed: new Set(["row"]) }))).toEqual(["scaffold", "column", "text", "row", "card"]);
    expect(ids(q({ collapsed: new Set(["column"]) }))).toEqual(["scaffold", "column"]);
  });

  it("search shows matches with their ancestors, ignoring collapsed nodes", () => {
    const rows = flattenTree(records, ["scaffold"], q({ filter: "ico", collapsed: new Set(["column"]) }));
    expect(rows.map((r) => r.id)).toEqual(["scaffold", "column", "row", "icon"]);
    expect(rows.filter((r) => r.match).map((r) => r.id)).toEqual(["icon"]);
  });

  it("search also matches the file name", () => {
    expect(ids(q({ filter: "card.dart" }))).toEqual(["scaffold", "column", "card"]);
  });

  it("editable only drops read-only widgets but keeps editable ancestors as context", () => {
    expect(ids(q({ editableOnly: true }))).toEqual(["scaffold", "column", "text", "row", "card"]);
    expect(ids(q({ editableOnly: true, filter: "icon" }))).toEqual([]);
  });

  it("ancestors, nearest first", () => {
    expect(ancestorIds(records, "icon")).toEqual(["row", "column", "scaffold"]);
    expect(ancestorIds(records, undefined)).toEqual([]);
  });

  it("arrow keys follow the tree pattern", () => {
    const rows = flattenTree(records, ["scaffold"], q());
    expect(treeKey(rows, records, "text", "ArrowDown")).toEqual({ focus: "row" });
    expect(treeKey(rows, records, "text", "ArrowUp")).toEqual({ focus: "column" });
    expect(treeKey(rows, records, "row", "ArrowRight")).toEqual({ focus: "icon" });
    expect(treeKey(rows, records, "row", "ArrowLeft")).toEqual({ toggle: "row" });
    expect(treeKey(rows, records, "icon", "ArrowLeft")).toEqual({ focus: "row" });
    expect(treeKey(rows, records, "text", "ArrowRight")).toBeUndefined();
    expect(treeKey(rows, records, "card", "End")).toEqual({ focus: "card" });
    expect(treeKey(rows, records, "card", "Home")).toEqual({ focus: "scaffold" });
    const collapsed = flattenTree(records, ["scaffold"], q({ collapsed: new Set(["row"]) }));
    expect(treeKey(collapsed, records, "row", "ArrowRight")).toEqual({ toggle: "row" });
  });
});
