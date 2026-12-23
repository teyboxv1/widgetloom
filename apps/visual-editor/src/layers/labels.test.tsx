import type { WidgetLayout, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { labelsOf } from "./labels";
import { LayersPanel } from "./LayersPanel";
import { useLabels } from "./useLabels";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const rec = (runtimeId: string, widgetType: string, children: string[] = [], parentRuntimeId?: string, more: Partial<WidgetRecord> = {}): WidgetRecord => ({
  runtimeId, widgetType, children, parentRuntimeId, createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...more,
});
const records = Object.fromEntries(
  [
    rec("col", "Column", ["head", "button", "icon"]),
    rec("head", "Text", [], "col", { text: "Popular now" }),
    rec("button", "FilledButton", ["pad"], "col"),
    rec("pad", "Padding", ["label"], "button"),
    rec("label", "Text", [], "pad"),
    rec("icon", "Icon", [], "col", { editable: false, editKind: "unsupported" }),
  ].map((r) => [r.runtimeId, r]),
);
const at = (more: Partial<WidgetLayout> = {}): WidgetLayout => ({ box: [0, 0, 9, 9], visible: [0, 0, 9, 9], ...more });
const rects = (head = "Popular now"): Record<string, WidgetLayout> => ({
  col: at(), head: at({ solid: true, text: head }), button: at({ solid: true, fills: true }), pad: at(), label: at({ solid: true, text: "Add to cart" }), icon: at({ solid: true, text: "Rating" }),
});
const layout = (r: Record<string, WidgetLayout>) => ({ rects: r, view: { devicePixelRatio: 1, physicalWidth: 9, physicalHeight: 9 } });
const names = () => screen.queryAllByRole("treeitem").map((r) => r.getAttribute("aria-label"));

beforeEach(() => useEditor.setState({ busy: false, selecting: undefined, selection: undefined, records, rootIds: ["col"], layout: layout(rects()) }));
afterEach(cleanup);

it("a row says what its widget shows; a button goes by the text in it, a layout widget has none", () => {
  render(<LayersPanel />);
  expect(names()).toEqual(["Column", "Text “Popular now”", "FilledButton “Add to cart”", "Padding", "Text “Add to cart”", "Icon “Rating”, can't be changed here"]);
  expect(screen.getByRole("treeitem", { name: "Text “Popular now”" }).textContent).toBe("Text“Popular now”");
});

it("the search finds a text by its words, whatever their case", () => {
  render(<LayersPanel />);
  fireEvent.change(screen.getByLabelText("Search widgets"), { target: { value: "popular" } });
  expect(names()).toEqual(["Column", "Text “Popular now”"]);
});

it("follows the running app, and does not draw again when only positions change", () => {
  let draws = 0;
  const Probe = () => {
    useLabels();
    draws++;
    return null;
  };
  render(<><LayersPanel /><Probe /></>);
  const first = draws;
  act(() => useEditor.setState({ layout: layout({ ...rects(), head: at({ solid: true, text: "Popular now", box: [5, 5, 9, 9] }) }) }));
  expect(draws).toBe(first);
  act(() => useEditor.setState({ layout: layout(rects("Popular today")) }));
  expect(names()[1]).toBe("Text “Popular today”");
});

it("between a new tree and its layout the words read with the tree are used; an emptied text has none", () => {
  expect(labelsOf(records, undefined)).toEqual({ head: "Popular now" });
  expect(labelsOf(records, { head: at({ solid: true }) })).toEqual({});
});
