import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useContextMenu } from "../context-menu/ContextMenu";
import { useHover } from "../state/hover";
import { useEditor } from "../store";
import { send } from "../vscode";
import { LayersPanel } from "./LayersPanel";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const rec = (runtimeId: string, widgetType: string, children: string[] = [], parentRuntimeId?: string): WidgetRecord => ({
  runtimeId,
  widgetType,
  children,
  parentRuntimeId,
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
});

function seed() {
  useEditor.setState({
    busy: false,
    selecting: undefined,
    records: Object.fromEntries(
      [rec("col", "Column", ["text", "row"]), rec("text", "Text", [], "col"), rec("row", "Row", ["icon"], "col"), rec("icon", "Icon", [], "row")].map(
        (r) => [r.runtimeId, r],
      ),
    ),
    rootIds: ["col"],
    selection: undefined,
  });
  useHover.setState({ id: undefined, source: undefined });
  useContextMenu.setState({ open: undefined });
}

const row = (name: string) => screen.getByRole("treeitem", { name });
const names = () => screen.queryAllByRole("treeitem").map((r) => r.getAttribute("aria-label"));

describe("layers panel", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
  });
  afterEach(cleanup);

  it("has one tab stop and moves it with the arrow keys", () => {
    render(<LayersPanel />);
    expect(screen.getAllByRole("treeitem").filter((r) => r.tabIndex === 0)).toHaveLength(1);
    row("Column").focus();
    fireEvent.keyDown(row("Column"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("Text"));
    expect(row("Text").tabIndex).toBe(0);
    expect(row("Column").tabIndex).toBe(-1);
    fireEvent.keyDown(row("Text"), { key: "Enter" });
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "text" });
  });

  it("ArrowLeft collapses, ArrowRight expands; keys don't reach the app-level shortcuts", () => {
    render(<LayersPanel />);
    const onWindow = vi.fn();
    window.addEventListener("keydown", onWindow);
    fireEvent.keyDown(row("Row"), { key: "ArrowLeft" });
    expect(names()).toEqual(["Column", "Text", "Row"]);
    expect(row("Row").getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(row("Row"), { key: "ArrowRight" });
    expect(names()).toEqual(["Column", "Text", "Row", "Icon"]);
    fireEvent.keyDown(row("Row"), { key: "Enter" });
    expect(onWindow).not.toHaveBeenCalled();
    window.removeEventListener("keydown", onWindow);
  });

  it("selecting a hidden widget expands its ancestors", () => {
    render(<LayersPanel />);
    fireEvent.keyDown(row("Column"), { key: "ArrowLeft" });
    expect(names()).toEqual(["Column"]);
    act(() => useEditor.setState({ selection: { runtimeId: "icon" } }));
    expect(names()).toEqual(["Column", "Text", "Row", "Icon"]);
    expect(row("Icon").getAttribute("aria-selected")).toBe("true");
  });

  it("search filters to matches with their ancestors", () => {
    render(<LayersPanel />);
    fireEvent.change(screen.getByLabelText("Search widgets"), { target: { value: "icon" } });
    expect(names()).toEqual(["Column", "Row", "Icon"]);
    fireEvent.change(screen.getByLabelText("Search widgets"), { target: { value: "nothing" } });
    expect(screen.getByText("No widgets match.")).toBeTruthy();
  });

  it("hover is shared with the canvas in both directions", () => {
    render(<LayersPanel />);
    fireEvent.mouseEnter(row("Text"));
    expect(useHover.getState()).toMatchObject({ id: "text", source: "layers" });
    act(() => useHover.getState().set("icon", "canvas"));
    expect(row("Icon").className).toContain("bg-accent");
  });

  it("right-click selects the row and opens its menu", () => {
    render(<LayersPanel />);
    fireEvent.contextMenu(row("Row"), { clientX: 40, clientY: 60 });
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "row" });
    expect(useContextMenu.getState().open).toEqual({ x: 40, y: 60, runtimeId: "row" });
  });

  describe("drag-reorder (5F)", () => {
    /** Column children text, row (Row holds icon). Column reorders; Row does not. */
    function seedReorder() {
      const r = useEditor.getState().records;
      useEditor.setState({ records: { ...r, col: { ...r.col, supportedOperations: ["reorderChild"] } } });
    }
    /**
     * jsdom has no DragEvent (fireEvent's drag events carry no clientY), so
     * these dispatch MouseEvents of the drag types over a 22px row at y=100:
     * above 111 is "before", below is "after".
     */
    const at = (type: "dragover" | "drop", name: string, clientY: number) => {
      const el = row(name);
      el.getBoundingClientRect = () => ({ top: 100, height: 22, bottom: 122, left: 0, right: 200, width: 200, x: 0, y: 100, toJSON: () => ({}) });
      act(() => {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientY }));
      });
    };
    const dragTo = (from: string, to: string, clientY: number) => {
      fireEvent.dragStart(row(from));
      at("dragover", to, clientY);
    };

    it("drops within the same parent as one reorderChild at the final index", () => {
      seedReorder();
      render(<LayersPanel />);
      expect(row("Text").getAttribute("draggable")).toBe("true");
      // Any widget from your source can be dragged; where it may land is checked per target.
      expect(row("Icon").getAttribute("draggable")).toBe("true");
      dragTo("Text", "Row", 118);
      expect(row("Row").getAttribute("data-drop")).toBe("after");
      at("dragover", "Row", 104);
      expect(row("Row").getAttribute("data-drop")).toBe("before");
      at("dragover", "Row", 118);
      at("drop", "Row", 118);
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "reorderChild", parentWidgetId: "col", widgetId: "text", targetIndex: 1, anchor: { side: "after", widgetId: "row" } } });
      expect(row("Row").getAttribute("data-drop")).toBeNull();
    });

    it("refuses a parent that can't take moved widgets, with a red line and a reason, and sends nothing", () => {
      seedReorder();
      render(<LayersPanel />);
      dragTo("Text", "Icon", 104);
      expect(row("Icon").getAttribute("data-drop")).toBe("before-invalid");
      expect(screen.getByRole("status").textContent).toMatch(/Nothing can be dropped into this Row/);
      at("drop", "Icon", 104);
      fireEvent.dragEnd(row("Text"));
      expect(send).not.toHaveBeenCalled();
      expect(screen.getByRole("status").textContent).toBe("");
    });

    it("drops into another parent as one moveWidget: the middle of a row means inside (Phase 7 S1)", () => {
      const r = useEditor.getState().records;
      useEditor.setState({
        records: { ...r, col: { ...r.col, supportedOperations: ["reorderChild", "moveWidget"] }, row: { ...r.row, supportedOperations: ["reorderChild", "moveWidget"] } },
      });
      render(<LayersPanel />);
      dragTo("Text", "Row", 111);
      expect(row("Row").getAttribute("data-drop")).toBe("inside");
      at("drop", "Row", 111);
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "moveWidget", widgetId: "text", newParentWidgetId: "row", targetIndex: 1, anchor: { side: "end" } } });
    });

    it("a drop that changes nothing sends nothing", () => {
      seedReorder();
      render(<LayersPanel />);
      dragTo("Row", "Text", 118);
      at("drop", "Text", 118);
      expect(send).not.toHaveBeenCalled();
    });

    it("Alt+Up / Alt+Down move one place, and say why not at the ends", () => {
      seedReorder();
      render(<LayersPanel />);
      fireEvent.keyDown(row("Row"), { key: "ArrowUp", altKey: true });
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "reorderChild", parentWidgetId: "col", widgetId: "row", targetIndex: 0, anchor: { side: "before", widgetId: "text" } } });
      vi.mocked(send).mockClear();
      act(() => useEditor.setState({ busy: false }));
      fireEvent.keyDown(row("Row"), { key: "ArrowDown", altKey: true });
      expect(send).not.toHaveBeenCalled();
      expect(screen.getByRole("status").textContent).toBe("Already last");
    });
  });
});
