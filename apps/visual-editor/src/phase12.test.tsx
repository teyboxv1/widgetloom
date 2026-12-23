/** Phase 12: text typed on the canvas and button labels, spacers and the gap, several widgets at once (UX-020, 021, 027). */
import type { SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { useDrafts } from "./inspector/drafts";
import { useTextEdit } from "./state/textEdit";
import { useView } from "./state/view";
import { useEditor } from "./store";
import { send } from "./vscode";

vi.mock("./vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

/** jsdom has no layout: the canvas is 800 x 600. */
globalThis.ResizeObserver = class {
  constructor(private cb: ResizeObserverCallback) {}
  observe() {
    this.cb([{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry], this as never);
  }
  unobserve() {}
  disconnect() {}
} as never;

const FILE = "/w/lib/main.dart";
let line = 0;
const rec = (runtimeId: string, widgetType: string, more: Partial<WidgetRecord> = {}): WidgetRecord => ({
  runtimeId, widgetType, children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: FILE, line: ++line, column: 1 }, ...more,
});
const box = (x: number, y: number, w: number, h: number) => ({ box: [x, y, w, h], visible: [x, y, w, h] });
const receive = (m: object) => act(() => useEditor.getState().receive(m as never));
const sent = (kind: string) => vi.mocked(send).mock.calls.map(([m]) => m).filter((m) => m.kind === kind);
const words = (text: string, more: Partial<SourceProperty> = {}): SourceProperty => ({ name: "text", state: "literal", present: true, text, editableBy: "setText", ...more });

let seq = 1;
/** The host's answer to a selection: what the code says about [id]. */
function selected(id: string, properties: SourceProperty[] = [], more: object = {}) {
  receive({ kind: "selection", runtimeId: id, properties: [], textDirection: "ltr", text: { fontSize: 20, fontWeight: "w600", textAlign: "center", overflow: "clip" } });
  receive({
    kind: "sourceInfo", seq: ++seq, runtimeId: id, ok: true, file: FILE, sourceSha256: "a", elapsedMs: 1, status: "resolved",
    target: { widgetType: "", libraryUri: "", offset: 1, end: 2, line: 1, column: 1, constContext: false }, operations: [], unavailable: [], properties, ...more,
  });
}

function seed(records: WidgetRecord[], rects: Record<string, ReturnType<typeof box>>, view = { scale: 1, tx: 0, ty: 0 }) {
  const { panels } = useView.getState();
  Object.defineProperty(window, "innerWidth", { value: 1366, configurable: true });
  useView.setState({ tool: "select", narrow: false, drawer: undefined, canvas: { fit: false, view }, panels: { left: { ...panels.left, collapsed: false }, right: { ...panels.right, collapsed: false } } });
  useDrafts.setState({ owners: {}, request: undefined, refused: undefined });
  useEditor.setState({
    busy: false, connection: { mode: "launched" }, stream: { status: "off" }, status: undefined, preview: undefined, projectSymbols: undefined, selecting: undefined, selection: undefined, several: undefined,
    sourceInfo: undefined, sourcePhase: "idle", sourceFloor: 0, sourceSeq: 0, queue: [], sending: undefined, previewBeforeApply: false,
    history: { entries: [], cursor: 0 },
    components: { ...useEditor.getState().components, open: false },
    frame: { frameId: 1, pngBase64: "", logicalWidth: 400, logicalHeight: 800 },
    records: Object.fromEntries(records.map((r) => [r.runtimeId, r])), rootIds: [records[0].runtimeId],
    layout: { rects, view: { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800 } },
  } as never);
}
const canvas = () => document.querySelector<HTMLElement>("[data-canvas-viewport]")!;
const onCanvas = (name = "Text on the canvas") => screen.queryByLabelText<HTMLTextAreaElement>(name);
const doubleClick = (x: number, y: number) => {
  const overlay = screen.getByTestId("canvas-overlay");
  for (let i = 0; i < 2; i++) {
    fireEvent.pointerDown(overlay, { button: 0, pointerId: 1, clientX: x, clientY: y });
    fireEvent.pointerUp(overlay, { button: 0, pointerId: 1, clientX: x, clientY: y });
  }
  fireEvent.doubleClick(overlay, { clientX: x, clientY: y });
};

beforeEach(() => vi.mocked(send).mockClear());
afterEach(cleanup);

describe("words on the canvas and in buttons (UX-020)", () => {
  const button = (more: Partial<WidgetRecord> = {}) => rec("b", "FilledButton", { parentRuntimeId: "col", children: ["l"], supportedOperations: ["setText", "setPadding"], ...more });
  const screenOf = (more: Partial<WidgetRecord> = {}) => [
    rec("col", "Column", { children: ["t", "b", "box"] }),
    rec("t", "Text", { parentRuntimeId: "col", supportedOperations: ["setText"], ...more }),
    button(),
    rec("l", "Text", { parentRuntimeId: "b", supportedOperations: ["setText"] }),
    rec("box", "Container", { parentRuntimeId: "col", children: ["in"] }),
    rec("in", "Icon", { parentRuntimeId: "box" }),
  ];
  const rects = { col: box(0, 0, 400, 500), t: box(20, 20, 200, 30), b: box(20, 100, 200, 50), l: box(60, 115, 80, 20), box: box(20, 200, 200, 200), in: box(100, 300, 24, 24) };

  it("a button shows its label in the panel, and Enter writes it with the button selected", () => {
    seed(screenOf(), rects);
    render(<App />);
    selected("b", [words("Order")]);
    const field = screen.getByLabelText("Label");
    fireEvent.change(field, { target: { value: "Order now" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(sent("applyOperation")).toEqual([{ kind: "applyOperation", operation: { type: "setText", widgetId: "b", value: "Order now" } }]);
  });

  it("a bound label says where it comes from", () => {
    seed(screenOf(), rects);
    render(<App />);
    selected("b", [words("drink.name", { state: "variable", editableBy: undefined, reason: "It comes from there." })]);
    expect(screen.queryByLabelText("Label")).toBeNull();
    expect(screen.getByText(/^Comes from/).textContent).toContain("drink.name");
  });

  it("a double-click on a text opens a field over it; Enter applies, and it closes when that is written", () => {
    seed(screenOf(), rects);
    render(<App />);
    doubleClick(50, 30);
    expect(useEditor.getState().selecting?.runtimeId).toBe("t");
    expect(onCanvas(), "not before the code is read").toBeNull();
    selected("t", [words("Hello")]);
    const field = onCanvas()!;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Hello");
    fireEvent.change(field, { target: { value: "Hi\nthere" } });
    expect((document.getElementById("text-content") as HTMLTextAreaElement).value, "the panel shows the same draft").toBe("Hi\nthere");
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(sent("applyOperation")).toEqual([]);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(sent("applyOperation")).toEqual([{ kind: "applyOperation", operation: { type: "setText", widgetId: "t", value: "Hi\nthere" } }]);
    receive({ kind: "applied", action: "apply", runtimeId: "t", label: "x", result: { ok: true, edits: [{ offset: 0, length: 1, replacement: "x" }], changedLines: 1 } });
    expect(onCanvas()).toBeNull();
  });

  it("a refused text stays in the field, to be corrected", () => {
    seed(screenOf(), rects);
    render(<App />);
    doubleClick(50, 30);
    selected("t", [words("Hello")]);
    fireEvent.change(onCanvas()!, { target: { value: "Hi" } });
    fireEvent.keyDown(onCanvas()!, { key: "Enter" });
    receive({ kind: "applied", action: "apply", runtimeId: "t", label: "x", result: { ok: false, error: { code: "nonLiteralValue", message: "No." } } });
    expect(onCanvas()!.value).toBe("Hi");
  });

  it("Esc puts the text back, closes the field, and the keyboard goes on from the canvas", async () => {
    seed(screenOf(), rects);
    render(<App />);
    doubleClick(50, 30);
    selected("t", [words("Hello")]);
    fireEvent.change(onCanvas()!, { target: { value: "Hi" } });
    fireEvent.keyDown(onCanvas()!, { key: "Escape" });
    expect(onCanvas()).toBeNull();
    expect(Object.values(useDrafts.getState().owners).flatMap((o) => Object.keys({ ...o.fields, ...o.items }))).toEqual([]);
    expect(useEditor.getState().selection?.runtimeId, "still selected").toBe("t");
    await vi.waitFor(() => expect(document.activeElement).toBe(canvas()));
    // Enter on the selected text opens it again.
    fireEvent.keyDown(canvas(), { key: "Enter" });
    expect(onCanvas()!.value).toBe("Hello");
    fireEvent.keyDown(onCanvas()!, { key: "Enter" });
    expect(onCanvas(), "nothing typed: Enter only closes it").toBeNull();
    expect(sent("applyOperation")).toEqual([]);
  });

  it("a button's own area opens its label, over the words; Enter on a button still goes to what is in it", () => {
    seed(screenOf(), rects);
    render(<App />);
    doubleClick(30, 105);
    selected("b", [words("Order")]);
    const field = onCanvas("Label on the canvas")!;
    expect(field.closest<HTMLElement>("[data-testid=text-on-canvas]")!.style).toMatchObject({ left: "55px", top: "112px" });
    fireEvent.keyDown(field, { key: "Escape" });
    canvas().focus();
    fireEvent.keyDown(canvas(), { key: "Enter" });
    expect(useEditor.getState().selecting?.runtimeId).toBe("l");
  });

  it("where no text is hit a double-click still goes one level in", () => {
    seed(screenOf(), rects);
    render(<App />);
    act(() => useEditor.setState({ selection: { runtimeId: "col" } }));
    fireEvent.doubleClick(screen.getByTestId("canvas-overlay"), { clientX: 105, clientY: 305 });
    expect(useEditor.getState().selecting?.runtimeId).toBe("box");
    expect(useTextEdit.getState().id).toBeUndefined();
  });

  it("text from the code gives its reason there, with the way to it, and Esc closes that without deselecting", () => {
    seed(screenOf(), rects);
    render(<App />);
    doubleClick(50, 30);
    selected("t", [words("drink.name", { state: "variable", editableBy: undefined, origin: { name: "name", file: "/w/lib/menu.dart", line: 1, column: 1 } })]);
    expect(onCanvas()).toBeNull();
    const why = screen.getByRole("group", { name: "Why this text can't be typed over" });
    expect(why.textContent).toContain("Comes from drink.name");
    fireEvent.click(within(why).getByRole("button", { name: "Open name in menu.dart" }));
    expect(sent("revealOrigin")).toHaveLength(1);
    fireEvent.keyDown(why, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Why this text can't be typed over" })).toBeNull();
    expect(useEditor.getState().selection?.runtimeId).toBe("t");
  });

  it("the text of a shared widget shows its code first; Enter applies that, Esc discards it", () => {
    seed(screenOf({ editKind: "repeated", repeatCount: 3 }), rects);
    render(<App />);
    doubleClick(50, 30);
    selected("t", [words("Hello")]);
    expect(screen.getByTestId("text-on-canvas").textContent).toContain("Changes all 3 copies");
    fireEvent.change(onCanvas()!, { target: { value: "Hi" } });
    fireEvent.keyDown(onCanvas()!, { key: "Enter" });
    expect(sent("applyOperation")).toEqual([]);
    expect(sent("previewOperation")).toHaveLength(1);
    const preview = { kind: "preview", previewId: 7, runtimeId: "t", label: "x", shared: 3, result: { ok: true, file: FILE, edits: [{ offset: 0, length: 1, replacement: "x" }], changedLines: 1, diff: "-a\n+b" } };
    receive(preview);
    expect(onCanvas(), "it waits for the answer").not.toBeNull();
    fireEvent.keyDown(onCanvas()!, { key: "Enter" });
    expect(sent("applyPreview")).toEqual([{ kind: "applyPreview", previewId: 7 }]);

    act(() => useEditor.setState({ busy: false, sending: undefined }));
    fireEvent.keyDown(onCanvas()!, { key: "Escape" });
    expect(useEditor.getState().preview).toBeUndefined();
    expect(Object.values(useDrafts.getState().owners).flatMap((o) => Object.keys(o.items))).toEqual([]);
    expect(onCanvas()).toBeNull();
  });

  it.each([[0.25, 13], [0.5, 13], [1, 20], [3, 60], [8, 64]])("at %f zoom the type is %i px, and the field stays on the canvas", (scale, px) => {
    seed(screenOf(), rects, { scale, tx: 10, ty: 10 });
    render(<App />);
    act(() => useEditor.setState({ selection: { runtimeId: "t" } }));
    act(() => useTextEdit.setState({ id: "t" }));
    selected("t", [words("One\nTwo\nThree")]);
    const field = onCanvas()!;
    expect(field.style.fontSize).toBe(`${px}px`);
    expect(field.previousElementSibling!.textContent, "the field takes its size from the whole text").toContain("One\nTwo\nThree");
    const at = screen.getByTestId("text-on-canvas").style;
    expect(parseFloat(at.left) + 10).toBeGreaterThanOrEqual(8);
    expect(parseFloat(at.maxWidth)).toBeLessThanOrEqual(784);
  });

  it("leaving the field keeps the text as a pending change, and says so while the panel is closed", () => {
    seed(screenOf(), rects);
    render(<App />);
    act(() => useView.getState().togglePanel("right"));
    doubleClick(50, 30);
    selected("t", [words("Hello")]);
    fireEvent.change(onCanvas()!, { target: { value: "Hi" } });
    act(() => canvas().focus());
    expect(onCanvas()).toBeNull();
    expect(useEditor.getState().status?.text).toContain("not written yet");
    act(() => useView.getState().togglePanel("right"));
    expect((document.getElementById("text-content") as HTMLTextAreaElement).value).toBe("Hi");
    expect(screen.getByRole("button", { name: /^Apply/ })).toBeTruthy();
  });

  it("selecting another widget closes it", () => {
    seed(screenOf(), rects);
    render(<App />);
    doubleClick(50, 30);
    selected("t", [words("Hello")]);
    act(() => useEditor.getState().select("box"));
    expect(onCanvas()).toBeNull();
    expect(useTextEdit.getState().id).toBeUndefined();
  });
});

describe("spacers and the gap (UX-021)", () => {
  const spacing = (more: Partial<SourceProperty> = {}): SourceProperty => ({ name: "spacing", state: "absent", present: false, editableBy: "setSpacing", ...more });
  const show = (spacers: object | undefined, type = "Column", prop = spacing()) => {
    seed([rec("c", type, { supportedOperations: ["setSpacing", ...(type === "Column" ? ["setAlignment"] : [])] })], { c: box(0, 0, 100, 100) });
    render(<App />);
    selected("c", [prop], { spacers });
  };
  const gap = () => screen.queryByRole<HTMLInputElement>("textbox", { name: /^Between/ }) ?? screen.queryByRole<HTMLInputElement>("spinbutton", { name: /^Between/ });
  const even = { count: 6, distances: [8, 8, 8, 8, 8, 8], value: 8, changes: [] };

  it.each(["Column", "Row"])("a %s shows the distance the spacers make, and one button makes it a gap", (type) => {
    show(even, type);
    expect(gap()!.value).toBe("8");
    expect(screen.getByText("Spacers found: 6. They make a gap of 8.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Convert to gap" }));
    expect(sent("applyOperation")).toEqual([{ kind: "applyOperation", operation: { type: "setSpacing", widgetId: "c", value: 8 } }]);
  });

  it("a typed gap is the new distance: the same number is no change, another one is", () => {
    show(even);
    fireEvent.change(gap()!, { target: { value: "8.0" } });
    fireEvent.keyDown(gap()!, { key: "Enter" });
    expect(sent("applyOperation")).toEqual([]);
    fireEvent.change(gap()!, { target: { value: "12" } });
    fireEvent.keyDown(gap()!, { key: "Enter" });
    expect(sent("applyOperation")).toMatchObject([{ operation: { type: "setSpacing", value: 12 } }]);
  });

  it("uneven ones say what would change before anything is written, and the button names the number", () => {
    show({ count: 3, distances: [8, 16, 8], value: 8, changes: ["The distances are 8, 16 and 8 now. All of them become 8."] });
    expect(gap()!.value).toBe("");
    expect(gap()!.placeholder).toBe("Mixed");
    expect(screen.getByText("The distances are 8, 16 and 8 now. All of them become 8.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Convert to gap" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make every gap 8" }));
    expect(sent("applyOperation")).toMatchObject([{ operation: { value: 8 } }]);
  });

  it("those that can't be replaced give the reason, and the gap can't be typed", () => {
    show({ count: 2, distances: [0], refusal: "Some spacers are inside a `for`. Change them in the code." });
    expect(gap()).toBeNull();
    expect(screen.getByText("Spacers found: 2.")).toBeTruthy();
    expect(screen.getByText(/inside a `for`/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^(Convert|Make every)/ })).toBeNull();
  });

  it("without spacers, or with some only at the ends, the gap is the one in the code", () => {
    show(undefined, "Column", spacing({ state: "literal", present: true, number: 4, text: "4" }));
    expect(gap()!.value).toBe("4");
    expect(screen.queryByText(/Spacers found/)).toBeNull();
    cleanup();
    show({ count: 1, distances: [], value: 0, changes: [] });
    expect(gap()!.value).toBe("0");
    expect(screen.queryByText(/Spacers found/)).toBeNull();
  });

  it("the review says in words what else moves", () => {
    show(even);
    receive({ kind: "preview", previewId: 1, runtimeId: "c", label: "x", result: { ok: true, file: FILE, edits: [{ offset: 0, length: 1, replacement: "x" }], changedLines: 1, diff: "-a", notes: ["The space at the start changes from 4 to 8."] } });
    expect(within(screen.getByRole("list", { name: "What else changes" })).getByText("The space at the start changes from 4 to 8.")).toBeTruthy();
  });
});

describe("several widgets at once (UX-027)", () => {
  const ops = ["setPadding", "deleteWidget", "wrapWidget", "setPosition"];
  const tree = () => [
    rec("col", "Column", { children: ["a", "b", "c", "row"], supportedOperations: ["reorderChild", "insertWidget"] }),
    rec("a", "Text", { parentRuntimeId: "col", supportedOperations: ops }),
    rec("b", "Icon", { parentRuntimeId: "col", supportedOperations: ops }),
    rec("c", "Text", { parentRuntimeId: "col", supportedOperations: ops }),
    rec("row", "Row", { parentRuntimeId: "col", children: ["in"], supportedOperations: ops }),
    rec("in", "Text", { parentRuntimeId: "row", supportedOperations: ops }),
  ];
  const rects = { col: box(0, 0, 400, 500), a: box(20, 20, 200, 30), b: box(20, 60, 24, 24), c: box(20, 100, 200, 30), row: box(20, 140, 300, 40), in: box(20, 140, 100, 40) };
  const row = (id: string) => document.querySelector<HTMLElement>(`[role=treeitem][data-id=${id}]`)!;
  const chosen = () => [...document.querySelectorAll<HTMLElement>("[role=treeitem][aria-selected=true]")].map((el) => el.dataset.id);
  const start = (records = tree()) => {
    seed(records, rects);
    render(<App />);
  };
  const pick = (id: string, keys: object = {}) => fireEvent.click(row(id), keys);
  const status = () => useEditor.getState().status?.text;

  it("Shift+click takes the ones in between, Ctrl+click adds and removes one, a plain click leaves one", () => {
    start();
    pick("a");
    pick("c", { shiftKey: true });
    expect(chosen()).toEqual(["a", "b", "c"]);
    pick("b", { ctrlKey: true });
    expect(chosen()).toEqual(["a", "c"]);
    pick("row", { metaKey: true });
    expect(chosen()).toEqual(["a", "c", "row"]);
    // The first one is taken out: another is the one the host knows about.
    pick("a", { ctrlKey: true });
    expect(chosen()).toEqual(["c", "row"]);
    expect(sent("selectWidget").map((m) => (m as { runtimeId: string }).runtimeId)).toEqual(["a", "c"]);
    selected("c");
    pick("c");
    expect(chosen()).toEqual(["c"]);
    expect(useEditor.getState().several).toBeUndefined();
  });

  it("Shift+Arrow grows and shrinks the range over siblings only", () => {
    start();
    pick("b");
    selected("b");
    act(() => row("b").focus());
    fireEvent.keyDown(row("b"), { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
    expect(chosen()).toEqual(["b", "c", "row"]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
    expect(chosen()).toEqual(["b", "c", "row"]);
    expect(screen.getByText(/the last one in the Column/)).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
    expect(chosen()).toEqual(["a", "b"]);
  });

  it("a widget of another parent is not added, and the reason is in words", () => {
    start();
    pick("a");
    selected("a");
    pick("in", { shiftKey: true });
    expect(chosen()).toEqual(["a"]);
    expect(screen.getByText(/Only widgets that sit next to each other in the same parent.*in the Row, the Text in the Column/)).toBeTruthy();
    pick("col", { ctrlKey: true });
    expect(screen.getByText(/The Column is the outermost widget/)).toBeTruthy();
    expect(chosen()).toEqual(["a"]);
  });

  it("what a search hides is not selected with the range", () => {
    start();
    pick("a");
    selected("a");
    fireEvent.change(screen.getByLabelText("Search widgets"), { target: { value: "Text" } });
    pick("c", { shiftKey: true });
    expect(useEditor.getState().several).toEqual(["a", "c"]);
  });

  it("Delete is one edit of all of them, the first one selected in front", () => {
    start();
    pick("c");
    selected("c");
    pick("a", { shiftKey: true });
    fireEvent.keyDown(row("a"), { key: "Delete" });
    expect(sent("applyOperation")).toEqual([{ kind: "applyOperation", operation: { type: "deleteWidgets", widgetIds: ["c", "a", "b"] } }]);
  });

  it("the canvas outlines each, with one label and no handles, insert buttons or dragging", () => {
    start();
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    expect(screen.getAllByTestId("selection-outline")).toHaveLength(2);
    expect(screen.getByTestId("selection-label").textContent).toBe("2 widgets");
    expect(document.querySelector("[data-handle]")).toBeNull();
    const overlay = screen.getByTestId("canvas-overlay");
    fireEvent.pointerMove(overlay, { clientX: 30, clientY: 70 });
    expect(screen.queryByRole("button", { name: /^Insert (before|after|into)/ })).toBeNull();
    fireEvent.pointerDown(overlay, { button: 0, pointerId: 1, clientX: 30, clientY: 30 });
    fireEvent.pointerMove(overlay, { pointerId: 1, clientX: 30, clientY: 120 });
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 30, clientY: 120 });
    expect(sent("applyOperation")).toEqual([]);
  });

  it("the Design panel says how many, wraps and deletes them, and one can be picked out", () => {
    start();
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    expect(screen.getByRole("heading", { name: "2 widgets selected" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "design" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wrap in Row" }));
    expect(sent("applyOperation")).toEqual([{ kind: "applyOperation", operation: { type: "wrapWidgets", widgetIds: ["a", "b"], wrapper: "Row" } }]);
    act(() => useEditor.setState({ busy: false }));
    fireEvent.click(within(screen.getByRole("list", { name: "Selected widgets" })).getByTitle("Select only this Icon"));
    selected("b");
    expect(chosen()).toEqual(["b"]);
  });

  it("wrapping needs neighbours, and says so", () => {
    start();
    pick("a");
    selected("a");
    pick("c", { ctrlKey: true });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Wrap in Row" }).disabled).toBe(true);
    expect(screen.getByText(/There is a widget between these that is not selected/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Delete 2 widgets" }).disabled).toBe(false);
  });

  it("the menu of one of them is for all, with nothing that works on one", () => {
    start();
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    fireEvent.contextMenu(row("b"), { clientX: 5, clientY: 5 });
    const menu = screen.getByRole("menu", { name: "Actions for 2 widgets" });
    expect(within(menu).getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Wrap 2 Widgets With", "Delete 2 WidgetsDel", "UndoCtrl+Z", "RedoCtrl+Shift+Z"]);
    fireEvent.click(within(menu).getByText("Delete 2 Widgets"));
    expect(sent("applyOperation")).toMatchObject([{ operation: { type: "deleteWidgets", widgetIds: ["a", "b"] } }]);
    act(() => useEditor.setState({ busy: false }));
    // Another widget's menu is about that one.
    fireEvent.contextMenu(row("row"), { clientX: 5, clientY: 5 });
    expect(screen.getByRole("menu", { name: "Row actions" })).toBeTruthy();
    expect(useEditor.getState().several).toBeUndefined();
  });

  it("nothing else acts on just one of them, and every key says why", () => {
    start();
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    const said = (run: () => void) => {
      useEditor.setState({ status: undefined });
      run();
      expect(status()).toMatch(/^2 widgets are selected, and this works on one at a time/);
    };
    act(() => canvas().focus());
    for (const key of ["I", "/", "Enter", "F12", "ArrowLeft"]) said(() => fireEvent.keyDown(canvas(), { key }));
    const state = useEditor.getState();
    const padding = { type: "setPadding", widgetId: "a", value: { left: 1, top: 1, right: 1, bottom: 1 } } as const;
    said(() => act(() => state.requestApply(padding)));
    said(() => act(() => state.applySequence("a", [() => padding])));
    said(() => act(() => state.applyPending("x", [{ id: "p", label: "p", operation: padding } as never])));
    fireEvent.keyDown(row("a"), { key: "ArrowDown", altKey: true });
    expect(within(screen.getByRole("tree").parentElement!).getByText(/2 widgets are selected/)).toBeTruthy();
    expect(sent("applyOperation")).toEqual([]);
    expect(sent("previewOperation")).toEqual([]);
    expect(sent("revealSource")).toEqual([]);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Insert" }).disabled).toBe(true);
    // Esc leaves nothing selected.
    fireEvent.keyDown(canvas(), { key: "Escape" });
    expect(chosen()).toEqual([]);
  });

  it("they stay selected when the app is read again, and not after an edit or a tap in the app", () => {
    const records = tree();
    start(records);
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    const next = records.map((r) => ({ ...r, runtimeId: `n${r.runtimeId}`, parentRuntimeId: r.parentRuntimeId && `n${r.parentRuntimeId}`, children: r.children.map((c) => `n${c}`) }));
    receive({ kind: "widgetTree", records: next, rootIds: ["ncol"] });
    selected("na");
    expect(useEditor.getState().several).toEqual(["na", "nb"]);
    receive({ kind: "selection", runtimeId: "nb", fromDevice: true });
    expect(useEditor.getState().several).toBeUndefined();

    act(() => useEditor.getState().selectSeveral(["nb", "nc"]));
    act(() => useEditor.setState({ busy: true }));
    receive({ kind: "widgetTree", records: tree(), rootIds: ["col"] });
    expect(useEditor.getState().several).toBeUndefined();
  });

  it("when some are gone, that is said", () => {
    const records = tree();
    start(records);
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    receive({ kind: "widgetTree", records: records.filter((r) => r.runtimeId !== "b"), rootIds: ["col"] });
    expect(useEditor.getState().several).toBeUndefined();
    expect(status()).toMatch(/Not all of the selected widgets/);
  });

  it("copies made by the same code are reviewed first", () => {
    start(tree().map((r) => ({ ...r, editKind: "repeated", repeatCount: 3 }) as WidgetRecord));
    pick("a");
    selected("a");
    pick("b", { shiftKey: true });
    fireEvent.keyDown(row("b"), { key: "Delete" });
    expect(sent("previewOperation")).toMatchObject([{ operation: { type: "deleteWidgets" } }]);
  });
});
