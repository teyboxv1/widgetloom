import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { useEditor } from "../store";
import { send } from "../vscode";
import { openPalette, placeBeside } from "./InsertPalette";
import { usePalette } from "./state";

const mem = vi.hoisted(() => ({ stored: undefined as unknown }));
vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => mem.stored, saveState: (s: unknown) => (mem.stored = s) }));

// The full App lays out panels with ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...r,
});
const map = (...rs: WidgetRecord[]) => Object.fromEntries(rs.map((r) => [r.runtimeId, r]));

const column = rec({ runtimeId: "col", widgetType: "Column", children: ["pad", "t"], supportedOperations: ["insertWidget", "reorderChild"] });
const padding = rec({ runtimeId: "pad", widgetType: "Padding", parentRuntimeId: "col", children: ["btn"], supportedOperations: ["setPadding", "wrapWidget", "deleteWidget"] });
const text = rec({ runtimeId: "t", widgetType: "Text", parentRuntimeId: "col", supportedOperations: ["wrapWidget"] });
const btn = rec({ runtimeId: "btn", widgetType: "ElevatedButton", parentRuntimeId: "pad" });

function seed(selected = "pad", extra: Record<string, unknown> = {}) {
  useEditor.setState({
    busy: false,
    preview: undefined,
    history: { entries: [], cursor: 0 },
    records: map(column, padding, text, btn),
    rootIds: ["col"],
    selection: { runtimeId: selected, properties: [], size: { width: 10, height: 10 }, textDirection: "ltr" },
    sourceInfo: undefined,
    sourcePhase: "loading",
    previewBeforeApply: false,
    ...extra,
  });
  usePalette.setState({ open: undefined, preview: undefined });
  render(<App />);
}

const dialog = () => screen.getByRole("dialog", { name: /Insert near/ });
const option = (name: RegExp | string) => within(dialog()).getByRole("option", { name });
const applied = () => vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation").map(([m]) => m.kind === "applyOperation" && m.operation);

describe("insert palette", () => {
  beforeEach(() => {
    mem.stored = undefined;
    vi.mocked(send).mockClear();
  });
  afterEach(cleanup);

  it("I opens it at the selection, defaulting to After; Enter inserts at the next index", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    expect(within(dialog()).getByRole("radio", { name: "After" }).getAttribute("aria-checked")).toBe("true");
    expect(within(dialog()).getByRole("radio", { name: "Inside" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(dialog()).getByRole("radio", { name: "Inside" }).getAttribute("title")).toMatch(/A Padding doesn't hold a list/);
    const search = within(dialog()).getByRole("combobox", { name: "Search widgets to insert" });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "text" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(applied()).toEqual([{ type: "insertWidget", parentWidgetId: "col", index: 1, anchor: { side: "after", widgetId: "pad" }, template: "Text" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opened from the sidebar with an item chosen, starts on it; a disabled choice is not swapped for another", () => {
    seed();
    act(() => openPalette(undefined, "Divider", "insert:Divider"));
    expect(option(/Divider/).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(within(dialog()).getByRole("combobox"), { key: "Enter" });
    expect(applied()).toEqual([{ type: "insertWidget", parentWidgetId: "col", index: 1, anchor: { side: "after", widgetId: "pad" }, template: "Divider" }]);
    cleanup();
    // Inside a Padding there is no children list, and Spacer needs a Row or Column parent: nothing is active, and the reason shows.
    seed("btn");
    act(() => openPalette(undefined, "Spacer", "insert:Spacer"));
    expect(option(/Spacer/).getAttribute("aria-disabled")).toBe("true");
    expect(within(dialog()).queryAllByRole("option", { selected: true })).toHaveLength(0);
    expect(dialog().textContent).toMatch(/Spacer: /);
  });

  it("Before uses the selection's own index, and the canvas preview follows the active option", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "/" });
    fireEvent.click(within(dialog()).getByRole("radio", { name: "Before" }));
    fireEvent.pointerMove(option(/Divider/));
    expect(usePalette.getState().preview).toEqual({ kind: "insert", parentId: "col", index: 0, label: "Divider" });
    fireEvent.pointerMove(option(/Wrap with Center/));
    expect(usePalette.getState().preview).toEqual({ kind: "wrap", id: "pad", wrapper: "Center" });
    fireEvent.click(option(/Divider/));
    expect(applied()).toEqual([{ type: "insertWidget", parentWidgetId: "col", index: 0, anchor: { side: "before", widgetId: "pad" }, template: "Divider" }]);
    expect(usePalette.getState().preview).toBeUndefined();
  });

  it("disables what the engine would refuse, with its reason, and arrows skip it", () => {
    seed("pad", { sourcePhase: "resolved", sourceInfo: { kind: "sourceInfo", seq: 1, runtimeId: "pad", ok: true, file: "a.dart", sourceSha256: "x", elapsedMs: 1, status: "resolved", target: { widgetType: "Padding", libraryUri: "", offset: 0, end: 1, line: 1, column: 1, constContext: false }, operations: [], unavailable: [], properties: [], materialImport: false } });
    fireEvent.keyDown(document.body, { key: "i" });
    expect(option(/^SizedBox height/).getAttribute("aria-disabled")).toBe("true");
    expect(option(/^SizedBox height/).getAttribute("title")).toMatch(/material\.dart/);
    expect(option(/Wrap with Positioned/).getAttribute("title")).toMatch(/only works directly inside a Stack\. Wrap this/);
    expect(option(/Wrap with Expanded/).getAttribute("aria-disabled")).toBeNull();
    const search = within(dialog()).getByRole("combobox");
    // Every insert is off. A wrap is only offered, never what Enter starts on.
    expect(within(dialog()).queryAllByRole("option", { selected: true })).toHaveLength(0);
    expect(dialog().textContent).toMatch(/Nothing can be inserted here\. Press ↓ to choose a wrap\./);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(applied()).toEqual([]);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(option(/Wrap with Padding/).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(option(/Wrap with Center/).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(search, { key: "ArrowUp" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    // Wraps to the last enabled option: the scroll view comes after Positioned.
    expect(option(/Wrap with SingleChildScrollView/).getAttribute("aria-selected")).toBe("true");
  });

  it("Spacer is offered only into a Flex parent", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    expect(option(/^Spacer/).getAttribute("aria-disabled")).toBeNull();
    cleanup();
    const stack = rec({ runtimeId: "col", widgetType: "Stack", children: ["pad", "t"], supportedOperations: ["insertWidget"] });
    useEditor.setState({ records: map(stack, padding, text, btn) });
    render(<App />);
    fireEvent.keyDown(document.body, { key: "i" });
    expect(option(/^Spacer/).getAttribute("title")).toMatch(/not in a Stack/);
  });

  it("Esc closes the palette and keeps the selection; recents come first next time", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    fireEvent.click(option(/Wrap with Center/));
    expect(applied()).toEqual([{ type: "wrapWidget", widgetId: "pad", wrapper: "Center" }]);
    act(() => useEditor.setState({ busy: false }));
    fireEvent.keyDown(document.body, { key: "i" });
    const options = within(dialog()).getAllByRole("option");
    expect(options[0].textContent).toMatch(/Wrap with Center/);
    expect(within(within(dialog()).getByRole("listbox")).getByText("Recent")).toBeTruthy();
    fireEvent.keyDown(within(dialog()).getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useEditor.getState().selection?.runtimeId).toBe("pad");
  });

  it("a recent wrap is listed first but never preselected: Enter on opening doesn't wrap", () => {
    mem.stored = { palette: { recent: ["wrap:Center", "wrap:Padding", "insert:Divider"] } };
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    const search = within(dialog()).getByRole("combobox");
    const options = within(dialog()).getAllByRole("option");
    expect(options.slice(0, 3).map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    expect(options[2].textContent).toMatch(/^Divider/);
    expect(usePalette.getState().preview).toMatchObject({ kind: "insert" });
    // Typing and clearing the search doesn't bring it back.
    fireEvent.change(search, { target: { value: "center" } });
    expect(option(/Wrap with Center/).getAttribute("aria-selected")).toBe("true");
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(applied()).toMatchObject([{ type: "insertWidget", template: "Divider" }]);
    cleanup();

    // Only wraps used so far: the first insert. The arrows still reach the wrap.
    mem.stored = { palette: { recent: ["wrap:Center"] } };
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    expect(within(dialog()).getByRole("option", { selected: true }).textContent).toMatch(/^SizedBox height/);
    fireEvent.keyDown(within(dialog()).getByRole("combobox"), { key: "ArrowUp" });
    fireEvent.keyDown(within(dialog()).getByRole("combobox"), { key: "Enter" });
    expect(applied().at(-1)).toEqual({ type: "wrapWidget", widgetId: "pad", wrapper: "Center" });
  });

  it("shows the code a wrap writes, with its own arguments and slot", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    fireEvent.pointerMove(option(/Wrap with Padding/));
    expect(screen.getByTestId("palette-code").textContent).toBe("Padding(\n  padding: const EdgeInsets.all(8),\n  child: …,\n)");
    fireEvent.pointerMove(option(/Wrap with Column/));
    expect(screen.getByTestId("palette-code").textContent).toBe("Column(\n  children: [\n    …,\n  ],\n)");
  });

  it("follows the latest tree while open, so the index is current at Apply", () => {
    seed("t");
    fireEvent.keyDown(document.body, { key: "i" });
    // A reload put a new child first: Text is now at index 2.
    act(() => useEditor.setState({ records: map({ ...column, children: ["new", "pad", "t"] }, rec({ runtimeId: "new", widgetType: "Divider", parentRuntimeId: "col" }), padding, text, btn) }));
    fireEvent.click(option(/^Icon/));
    expect(applied()).toEqual([{ type: "insertWidget", parentWidgetId: "col", index: 3, anchor: { side: "after", widgetId: "t" }, template: "Icon" }]);
  });

  it("closes itself when the widget leaves the tree", () => {
    seed("t");
    fireEvent.keyDown(document.body, { key: "i" });
    act(() => useEditor.setState({ records: map({ ...column, children: ["pad"] }, padding, btn) }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("insert library (S6)", () => {
  beforeEach(() => {
    mem.stored = undefined;
    vi.mocked(send).mockClear();
  });
  afterEach(cleanup);

  const components = [
    { className: "SectionHeader", libraryUri: "package:brew_app/widgets/section_header.dart", file: "/w/lib/widgets/section_header.dart", line: 4, superclass: "StatelessWidget", snippet: "const SectionHeader(title: '')" },
    { className: "DrinkCard", libraryUri: "package:brew_app/widgets/drink_card.dart", file: "/w/lib/widgets/drink_card.dart", line: 7, superclass: "StatelessWidget", reason: "DrinkCard's required parameter `drink` is a Drink" },
  ];

  it("lists standard components and shows the active option's code", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    expect(within(within(dialog()).getByRole("listbox")).getByText("Standard Components")).toBeTruthy();
    const search = within(dialog()).getByRole("combobox");
    fireEvent.change(search, { target: { value: "accordion" } });
    expect(screen.getByTestId("palette-code").textContent).toMatch(/^const ExpansionTile\(/);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(applied()).toEqual([{ type: "insertWidget", parentWidgetId: "col", index: 1, anchor: { side: "after", widgetId: "pad" }, template: "ExpansionTile" }]);
  });

  it("a FAB only goes into a Scaffold; hovering a disabled option shows why", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    const fab = option(/^FAB/);
    expect(fab.getAttribute("aria-disabled")).toBe("true");
    fireEvent.pointerMove(fab);
    expect(within(screen.getByRole("region", { name: "Code preview" })).getByText(/Select the Scaffold and insert it there/)).toBeTruthy();
  });

  it("asks for the project's components and inserts one with its class and library", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    expect(send).toHaveBeenCalledWith({ kind: "listComponents", runtimeId: "pad" });
    expect(within(dialog()).getByText("Loading project components…")).toBeTruthy();
    act(() => useEditor.getState().receive({ kind: "projectComponents", components }));
    expect(within(within(dialog()).getByRole("listbox")).getByText("Project")).toBeTruthy();
    expect(option(/^DrinkCard/).getAttribute("aria-disabled")).toBe("true");
    expect(option(/^DrinkCard/).getAttribute("title")).toMatch(/`drink` is a Drink/);
    fireEvent.pointerMove(option(/^SectionHeader/));
    expect(screen.getByTestId("palette-code").textContent).toBe("const SectionHeader(title: '')");
    fireEvent.click(option(/^SectionHeader/));
    expect(applied()).toEqual([
      { type: "insertWidget", parentWidgetId: "col", index: 1, anchor: { side: "after", widgetId: "pad" }, template: "component", className: "SectionHeader", libraryUri: "package:brew_app/widgets/section_header.dart" },
    ]);
  });

  it("search covers project components, and a listing error is shown", () => {
    seed();
    fireEvent.keyDown(document.body, { key: "i" });
    act(() => useEditor.getState().receive({ kind: "projectComponents", components, error: undefined }));
    fireEvent.change(within(dialog()).getByRole("combobox"), { target: { value: "header" } });
    expect(within(dialog()).getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringMatching(/^SectionHeader/)]);
    act(() => useEditor.getState().receive({ kind: "projectComponents", components: [], error: "no pubspec.yaml" }));
    expect(within(dialog()).getByText(/Project components unavailable: no pubspec.yaml/)).toBeTruthy();
  });
});

describe("5G preview-before-applying through the app", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);
  const result = { ok: true as const, file: "a", sourceSha256: "a", newSha256: "b", target: { widgetType: "Column", line: 1, column: 1, source: "" }, edits: [{ offset: 0, length: 0, replacement: "x" }], changedLines: 1, diff: "", elapsedMs: 1 };

  it("a palette choice previews instead of applying, and Enter applies the diff", () => {
    seed("pad", { previewBeforeApply: true });
    fireEvent.keyDown(document.body, { key: "i" });
    fireEvent.click(option(/^Divider/));
    expect(vi.mocked(send).mock.calls.map(([m]) => m.kind)).toContain("previewOperation");
    expect(applied()).toEqual([]);
    act(() => useEditor.getState().receive({ kind: "preview", previewId: 4, runtimeId: "col", label: "Insert Divider", result }));
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(send).toHaveBeenCalledWith({ kind: "applyPreview", previewId: 4 });
  });

  it("Esc discards a pending preview before it deselects", () => {
    seed("pad", { previewBeforeApply: true });
    act(() => useEditor.getState().receive({ kind: "preview", previewId: 5, runtimeId: "pad", label: "x", result }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useEditor.getState().preview).toBeUndefined();
    expect(useEditor.getState().selection?.runtimeId).toBe("pad");
    expect(vi.mocked(send).mock.calls.some(([m]) => m.kind === "applyPreview")).toBe(false);
  });
});

describe("palette placement", () => {
  const win = { w: 1000, h: 800 };
  it("opens beside the selection so the canvas preview stays visible", () => {
    // Room on the right.
    expect(placeBeside({ left: 100, top: 50, right: 300, bottom: 150 }, 320, 400, win)).toEqual({ x: 308, y: 50 });
    // No room right: left.
    expect(placeBeside({ left: 500, top: 50, right: 900, bottom: 150 }, 320, 400, win)).toEqual({ x: 172, y: 50 });
    // Full-width selection: below it.
    expect(placeBeside({ left: 0, top: 50, right: 1000, bottom: 150 }, 320, 400, win)).toEqual({ x: 4, y: 158 });
    // Clamped into the window vertically.
    expect(placeBeside({ left: 100, top: 700, right: 300, bottom: 750 }, 320, 400, win).y).toBe(396);
  });
});

