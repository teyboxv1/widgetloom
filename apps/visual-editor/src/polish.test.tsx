import type { HistoryEntry, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { groupHistory } from "./components/history/HistoryList";
import { useShortcuts } from "./components/Shortcuts";
import { ariaKeys, useContextMenu } from "./context-menu/ContextMenu";
import { NARROW_WIDTH, useView } from "./state/view";
import { useEditor } from "./store";
import { send } from "./vscode";

vi.mock("./vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...r,
});
const column = rec({ runtimeId: "col", widgetType: "Column", children: ["pad"], supportedOperations: ["insertWidget", "reorderChild"] });
const padding = rec({ runtimeId: "pad", widgetType: "Padding", parentRuntimeId: "col", supportedOperations: ["setPadding", "wrapWidget", "deleteWidget", "unwrapWidget"] });

const entry = (id: number, widget: string | undefined, line: number, label = `edit ${id}`): HistoryEntry => ({ id, label, file: "main.dart", line, changedLines: 1, widget });

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

function seed(extra: Record<string, unknown> = {}) {
  useEditor.setState({
    busy: false,
    preview: undefined,
    transaction: undefined,
    previewBeforeApply: false,
    connection: { mode: "launched", deviceId: "emulator-5554" },
    history: { entries: [entry(1, "Padding", 4, "Padding padding → 8"), entry(2, "Padding", 4, "Padding padding → 12")], cursor: 2 },
    records: { col: column, pad: padding },
    rootIds: ["col"],
    selection: { runtimeId: "pad", properties: [], size: { width: 10, height: 10 }, textDirection: "ltr" },
    sourceInfo: undefined,
    sourcePhase: "loading",
    ...extra,
  });
  useView.setState({ drawer: undefined });
  useShortcuts.setState({ open: false });
  return render(<App />);
}

describe("history grouped by widget", () => {
  it("joins consecutive edits of one widget, keeps order, and splits when another widget comes between", () => {
    const groups = groupHistory([entry(1, "Padding", 4), entry(2, "Padding", 4), entry(3, "Text", 9), entry(4, "Padding", 4), entry(5, "Padding", 7)]);
    expect(groups.map((g) => [g.widget, g.line, g.items.map((i) => i.index)])).toEqual([
      ["Padding", 4, [0, 1]],
      ["Text", 9, [2]],
      ["Padding", 4, [3]],
      ["Padding", 7, [4]],
    ]);
    expect(groupHistory([entry(1, undefined, 1)])[0].widget).toBe("Edits");
  });

  it("renders one group per widget, marks the current step and strikes undone entries", () => {
    setWidth(1400);
    seed({ history: { entries: [entry(1, "Padding", 4, "Padding padding → 8"), entry(2, "Padding", 4, "Padding padding → 12"), entry(3, "Text", 9, "Text font → size 18")], cursor: 2 } });
    const list = screen.getByRole("list", { name: "Edit history" });
    const groups = within(list).getAllByRole("listitem").filter((li) => li.parentElement === list);
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Padding, 2 edits", "Text, 1 edit"]);
    expect(within(list).getByText("Padding padding → 12").closest("li")!.getAttribute("aria-current")).toBe("step");
    expect(within(list).getByText("Text font → size 18").closest("li")!.className).toMatch(/line-through/);
    cleanup();
  });
});

describe("small window", () => {
  afterEach(() => {
    cleanup();
    setWidth(1400);
  });

  it(`below ${NARROW_WIDTH}px the sidebars become rails with drawers, and the saved layout is untouched`, () => {
    setWidth(1400);
    seed();
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toBeTruthy();
    const saved = useView.getState().panels;
    act(() => setWidth(900));
    expect(screen.queryByRole("complementary", { name: "Sidebar" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Properties" })).toBeNull();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Properties rail" })).getByRole("button", { name: "Properties" }));
    expect(screen.getByRole("complementary", { name: "Properties" })).toBeTruthy();
    // The toolbar toggle drives the same drawer.
    fireEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Properties" })).toBeNull();
    expect(useView.getState().panels).toEqual(saved);
    // Esc inside the drawer closes it, not the selection.
    fireEvent.keyDown(screen.getByRole("tree"), { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Sidebar" })).toBeNull();
    expect(useEditor.getState().selection?.runtimeId).toBe("pad");
    act(() => setWidth(1400));
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toBeTruthy();
  });
});

describe("keyboard and screen reader", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  it("? opens the shortcuts list with focus inside; Esc closes it and keeps the selection", () => {
    setWidth(1400);
    seed();
    fireEvent.keyDown(document.body, { key: "?" });
    const sheet = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(document.activeElement).toBe(within(sheet).getByRole("searchbox", { name: "Search shortcuts" }));
    expect(within(sheet).getByText("Apply the code under review")).toBeTruthy();
    fireEvent.change(within(sheet).getByRole("searchbox", { name: "Search shortcuts" }), { target: { value: "zoom selection" } });
    expect(within(sheet).getByText("Zoom to the selection")).toBeTruthy();
    expect(within(sheet).queryByText("Apply the code under review")).toBeNull();
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    expect(useEditor.getState().selection?.runtimeId).toBe("pad");
  });

  it("every control, tree item and menu item has an accessible name", () => {
    setWidth(1400);
    seed();
    act(() => useContextMenu.getState().show(10, 10, "pad"));
    for (const role of ["button", "treeitem", "menuitem", "radio", "textbox", "searchbox", "checkbox", "slider", "combobox"] as const) {
      const all = screen.queryAllByRole(role);
      const named = screen.queryAllByRole(role, { name: /\S/ });
      expect(all.filter((el) => !named.includes(el)).map((el) => el.outerHTML.slice(0, 120)), role).toEqual([]);
    }
    expect(screen.getAllByRole("treeitem").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(0);
    expect(screen.getByRole("menuitem", { name: /Delete/ }).getAttribute("aria-keyshortcuts")).toBe("Delete");
  });

  it("menu shortcuts are spelled the way aria-keyshortcuts expects", () => {
    expect(ariaKeys("Ctrl+Shift+Z")).toBe("Control+Shift+Z");
    expect(ariaKeys("Del")).toBe("Delete");
    expect(ariaKeys("Shift+Enter")).toBe("Shift+Enter");
  });

  it("the toolbar switch asks the host to change the setting; the host's answer flips it", () => {
    setWidth(1400);
    seed();
    const item = () => {
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      return screen.getByRole("menuitemcheckbox", { name: /Review code before applying/ });
    };
    const toggle = item();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(send).toHaveBeenCalledWith({ kind: "setPreviewBeforeApply", enabled: true });
    expect(useEditor.getState().previewBeforeApply).toBe(false);
    act(() => useEditor.getState().receive({ kind: "settings", previewBeforeApply: true }));
    expect(item().getAttribute("aria-checked")).toBe("true");
  });
});
