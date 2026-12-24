/** Phase 2: what happens to changes that are not applied yet (UX-002, UX-010, UX-031). */
import type { HostToWebview, SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { useDrafts } from "./drafts";
import { Inspector } from "./Inspector";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const FILE = "C:/w/lib/main.dart";
type Rec = Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">;
const rec = (line: number, r: Rec): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: FILE, line, column: 5 }, ...r,
});
const column = (extra: Partial<WidgetRecord> = {}) => rec(3, { runtimeId: "col", widgetType: "Column", supportedOperations: ["setSpacing", "setAlignment"], ...extra });
const box = (extra: Partial<WidgetRecord> = {}) => rec(9, { runtimeId: "box", widgetType: "Container", supportedOperations: ["setPadding"], ...extra });

const columnProps = (gap = 8, cross = "center"): SourceProperty[] => [
  { name: "spacing", state: "literal", present: true, number: gap, text: String(gap), editableBy: "setSpacing" },
  { name: "mainAxisAlignment", state: "default", present: false, enumValue: "start", editableBy: "setAlignment" },
  { name: "crossAxisAlignment", state: "literal", present: true, enumValue: cross, text: `CrossAxisAlignment.${cross}`, editableBy: "setAlignment" },
];
const boxProps = (n = 4): SourceProperty[] => [
  { name: "padding", state: "literal", present: true, edges: { left: n, top: n, right: n, bottom: n }, directional: false, text: `EdgeInsets.all(${n})`, editableBy: "setPadding" },
];

const receive = (...messages: HostToWebview[]) => act(() => messages.forEach((m) => useEditor.getState().receive(m)));
let seq = 0;
const info = (r: WidgetRecord, properties: SourceProperty[], sha = "s1"): HostToWebview => ({
  kind: "sourceInfo", seq: ++seq, runtimeId: r.runtimeId, ok: true, file: FILE, sourceSha256: sha, elapsedMs: 1, status: "resolved",
  target: { widgetType: r.widgetType, libraryUri: "", offset: 1, end: 2, line: 3, column: 5, constContext: false },
  operations: r.supportedOperations, unavailable: [], properties,
});
const tree = (...records: WidgetRecord[]): HostToWebview => ({ kind: "widgetTree", records, rootIds: [records[0].runtimeId] });
const select = (r: WidgetRecord): HostToWebview => ({ kind: "selection", runtimeId: r.runtimeId, properties: [], textDirection: "ltr" }) as HostToWebview;
const applied = (extra: object = {}): HostToWebview => ({ kind: "applied", action: "apply", label: "", result: { ok: true, edits: [] }, ...extra }) as unknown as HostToWebview;
const moved = (before: string, after: string, ...moves: [number, number | undefined][]): HostToWebview => ({
  kind: "sourceMoved", file: FILE, beforeSha256: before, afterSha256: after,
  moves: moves.map(([from, to]) => ({ from: { line: from, column: 5 }, ...(to ? { to: { line: to, column: 5 } } : {}) })),
});

/** Opens the panel on the Column, with its source read. */
function open(...records: WidgetRecord[]) {
  const all = records.length ? records : [column(), box()];
  receive(tree(...all), select(all[0]), info(all[0], columnProps()));
  render(<Inspector />);
}
const gap = () => screen.getByRole("textbox", { name: "Between (vertical)" }) as HTMLInputElement;
const pad = () => screen.getByRole("textbox", { name: "Padding all sides" }) as HTMLInputElement;
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const cell = (name: string) => fireEvent.click(screen.getByRole("gridcell", { name }));
const footer = () => within(screen.getByRole("region", { name: "Unapplied changes" }));
const noFooter = () => expect(screen.queryByRole("region", { name: "Unapplied changes" })).toBeNull();
const sent = () => vi.mocked(send).mock.calls.map(([m]) => m).filter((m) => /Operation/.test(m.kind));
const GAP = { type: "setSpacing", widgetId: "col", value: 12 };
const CROSS = { type: "setAlignment", widgetId: "col", axis: "cross", value: "end" };
const MAIN = { type: "setAlignment", widgetId: "col", axis: "main", value: "end" };
const byKind = (op: { type: string }) => expect.objectContaining(op);

beforeEach(() => {
  vi.mocked(send).mockClear();
  useDrafts.setState({ owners: {}, request: undefined, refused: undefined }, true);
  useEditor.setState({ busy: false, preview: undefined, previewBeforeApply: false, records: {}, selection: undefined, sourceInfo: undefined, sourceSeq: 0, sourceFloor: 0, sourcePhase: "idle" });
  seq = 0;
});
afterEach(cleanup);

describe("one footer for everything pending", () => {
  it("two changes go out together and clear when they are written", () => {
    open();
    type(gap(), "12");
    cell("main start, cross end");
    expect(footer().getByText("2 changes")).toBeTruthy();
    expect(footer().getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(button("Apply all"));
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toEqual({ kind: "applyOperations", operations: expect.arrayContaining([byKind(GAP), byKind(CROSS)]) });
    expect(button("Apply all").disabled).toBe(true);
    receive(applied(), info(column(), columnProps(12, "end"), "s2"));
    noFooter();
    expect(gap().value).toBe("12");
  });

  it("three changes are one message", () => {
    open();
    type(gap(), "12");
    cell("main end, cross end");
    expect(footer().getByText("3 changes")).toBeTruthy();
    fireEvent.click(button("Apply all"));
    expect(sent()).toEqual([{ kind: "applyOperations", operations: expect.arrayContaining([byKind(GAP), byKind(CROSS), byKind(MAIN)]) }]);
  });

  it("one can be dropped; Discard drops all", () => {
    open();
    type(gap(), "12");
    cell("main start, cross end");
    fireEvent.click(button("Drop gap 12"));
    expect(gap().value).toBe("8");
    expect(footer().getByText("1 change")).toBeTruthy();
    type(gap(), "20");
    fireEvent.click(button("Discard 2 changes"));
    noFooter();
    expect(gap().value).toBe("8");
    expect(sent()).toEqual([]);
  });

  it("a refusal keeps every draft and says which change and why", () => {
    open();
    type(gap(), "12");
    cell("main end, cross end");
    fireEvent.click(button("Apply all"));
    const m = sent()[0];
    const operations = m.kind === "applyOperations" ? m.operations : [];
    const index = operations.findIndex((o) => o.type === "setAlignment" && o.axis === "main");
    const error = { code: "unsupported", message: "Nothing was written, because …" };
    receive(applied({ result: { ok: false, file: FILE, error }, refused: { index, message: "It is a variable." } }));
    expect(footer().getAllByRole("listitem")).toHaveLength(3);
    const alert = footer().getByRole("alert");
    expect(alert.textContent).toBe("Refused: It is a variable. Nothing was written.");
    expect(alert.closest("li")?.textContent).toMatch(/main/);
    expect(gap().value).toBe("12");
    // Dropping the refused one leaves the others ready to go.
    fireEvent.click(within(alert.closest("li")!).getByRole("button", { name: /^Drop/ }));
    expect(footer().queryByRole("alert")).toBeNull();
    expect(button("Apply all").disabled).toBe(false);
  });

  it("a failure that is not about one change keeps the drafts", () => {
    open();
    type(gap(), "12");
    fireEvent.click(button("Apply gap 12"));
    receive({ kind: "error", message: "the file changed" } as HostToWebview);
    expect(gap().value).toBe("12");
    // The next outcome belongs to something else.
    receive(applied());
    expect(gap().value).toBe("12");
  });
});

describe("previewed first", () => {
  it.each([
    ["shared widgets", () => open(column({ editKind: "repeated", repeatCount: 3 }), box()), /Changes all 3 widgets/],
    ["Review code before applying", () => { act(() => useEditor.setState({ previewBeforeApply: true })); open(); }, /Review code before applying is on/],
  ])("%s: the batch is one diff, applied as shown", (_, start, why) => {
    start();
    type(gap(), "12");
    cell("main start, cross end");
    expect(screen.queryByRole("button", { name: "Apply all" })).toBeNull();
    expect(button("Review all code").title).toMatch(why);
    fireEvent.click(button("Review all code"));
    expect(sent()).toEqual([{ kind: "previewOperations", operations: expect.arrayContaining([byKind(GAP), byKind(CROSS)]) }]);
    receive({ kind: "preview", previewId: 7, runtimeId: "col", label: "two", result: { ok: true, edits: [{ offset: 0, length: 1, replacement: "x" }], diff: "", changedLines: 2 } } as unknown as HostToWebview);
    // Not written yet: still drafts.
    expect(footer().getAllByRole("listitem")).toHaveLength(2);
    act(() => useEditor.getState().applyPreview());
    expect(vi.mocked(send)).toHaveBeenLastCalledWith({ kind: "applyPreview", previewId: 7 });
    receive(applied(), info(column(), columnProps(12, "end"), "s2"));
    noFooter();
  });

  const review = () => {
    open();
    type(gap(), "12");
    fireEvent.click(button("Review code"));
    receive({ kind: "preview", previewId: 1, runtimeId: "col", label: "", result: { ok: true, edits: [{ offset: 0, length: 1, replacement: "x" }], diff: "", changedLines: 1 } } as unknown as HostToWebview);
  };

  it("discarding the review puts the source's value back", () => {
    review();
    act(() => useEditor.getState().dismissPreview());
    expect(gap().value).toBe("8");
    noFooter();
    expect(sent().filter((m) => m.kind !== "previewOperation")).toEqual([]);
  });

  it("typing closes the review and keeps the draft, also after another edit is applied", () => {
    review();
    type(gap(), "13");
    expect(useEditor.getState().preview).toBeUndefined();
    type(gap(), "12");
    act(() => useEditor.getState().requestApply({ type: "deleteWidget", widgetId: "box" }));
    receive(applied());
    expect(gap().value).toBe("12");
  });
});

describe("drafts belong to their widget", () => {
  it("survive another selection, a screen without the widget, and are shown there", () => {
    open();
    type(gap(), "12");
    receive(select(box()), info(box(), boxProps()));
    noFooter();
    const others = within(screen.getByRole("region", { name: "Unapplied changes on other widgets" }));
    const go = others.getByRole("button", { name: "Go to Column, 1 change" });
    expect(go.textContent).toMatch(/main\.dart:3/);
    fireEvent.click(go);
    expect(send).toHaveBeenLastCalledWith({ kind: "selectWidget", runtimeId: "col" });

    // Another screen, nothing selected.
    receive(tree(rec(50, { runtimeId: "home", widgetType: "Scaffold" })));
    act(() => useEditor.getState().clearSelection());
    expect(button("Go to Column, 1 change").disabled).toBe(true);
    expect(screen.getByText(/not on this screen/)).toBeTruthy();

    // Back, with new runtime ids: the same code, the same draft.
    const again = column({ runtimeId: "col-9" });
    receive(tree(again, box()), select(again), info(again, columnProps()));
    expect(gap().value).toBe("12");
    fireEvent.click(button("Apply gap 12"));
    expect(sent()).toEqual([{ kind: "applyOperation", operation: { ...GAP, widgetId: "col-9" } }]);
  });

  it("can be discarded from anywhere", () => {
    open();
    type(gap(), "12");
    receive(select(box()), info(box(), boxProps()));
    fireEvent.click(button("Discard changes on Column"));
    expect(screen.queryByRole("region", { name: /Unapplied/ })).toBeNull();
  });

  it("are checked again before they can be applied", () => {
    open();
    type(gap(), "12");
    receive(select(box()), info(box(), boxProps()), select(column()));
    expect(footer().getByText("gap 12")).toBeTruthy();
    expect(button("Apply gap 12").disabled).toBe(true);
    receive(info(column(), columnProps()));
    expect(button("Apply gap 12").disabled).toBe(false);
  });
});

describe("the source changes under a draft", () => {
  it("an edit of something else keeps it, and follows the widget to its new line", () => {
    open();
    type(gap(), "12");
    const next = column({ runtimeId: "col-2", source: { file: FILE, line: 5, column: 5 } });
    receive(moved("s1", "s2", [3, 5], [9, 11]), tree(next, box()), select(next), info(next, columnProps(8, "end"), "s2"), applied());
    expect(gap().value).toBe("12");
    expect(button("Apply gap 12").disabled).toBe(false);
    expect(screen.queryByText(/Changed in the source/)).toBeNull();
  });

  it("clears when its own value was written by someone else", () => {
    open();
    type(gap(), "12");
    receive(moved("s1", "s2"), info(column(), columnProps(12), "s2"));
    noFooter();
  });

  it("a different value is a question, never an overwrite", () => {
    open();
    type(gap(), "12");
    cell("main start, cross end");
    receive(moved("s1", "s2"), info(column(), columnProps(30), "s2"));
    expect(footer().getByText(/Changed in the source after you edited it/)).toBeTruthy();
    expect(button("Apply all").disabled).toBe(true);
    // Typing again is not an answer.
    type(gap(), "14");
    expect(button("Apply all").disabled).toBe(true);
    fireEvent.click(button("Keep mine: gap 14"));
    expect(button("Apply all").disabled).toBe(false);
    // It changes once more: asked again.
    receive(moved("s2", "s3"), info(column(), columnProps(31), "s3"));
    expect(button("Apply all").disabled).toBe(true);
    fireEvent.click(button("Drop gap 14"));
    expect(gap().value).toBe("31");
    expect(button("Apply cross end").disabled).toBe(false);
  });

  it("a value that became an expression can't be written over", () => {
    open();
    type(gap(), "12");
    const props = columnProps();
    props[0] = { name: "spacing", state: "variable", present: true, text: "gap" };
    receive(moved("s1", "s2"), info(column(), props, "s2"));
    expect(footer().getByText(/can't be written here any more/)).toBeTruthy();
    expect(button("Apply gap 12").disabled).toBe(true);
  });

  it("removed code leaves the draft listed, to discard", () => {
    open();
    type(gap(), "12");
    receive(moved("s1", "s2", [3, undefined]), tree(box()));
    act(() => useEditor.getState().clearSelection());
    expect(screen.getByText(/removed or rewritten/)).toBeTruthy();
    // Other code now at the same place does not get it.
    receive(tree(column(), box()), select(column()), info(column(), columnProps(), "s2"));
    expect(gap().value).toBe("8");
    fireEvent.click(button("Discard changes on Column"));
    expect(screen.queryByRole("region", { name: /Unapplied/ })).toBeNull();
  });

  it("a file changed without a trace is a question", () => {
    open();
    type(gap(), "12");
    receive(info(column(), columnProps(), "s9"));
    expect(footer().getByText(/in a way Widgetloom didn't see/)).toBeTruthy();
    expect(button("Apply gap 12").disabled).toBe(true);
    fireEvent.click(button("Keep mine: gap 12"));
    expect(button("Apply gap 12").disabled).toBe(false);
  });

  it("a doubt about changes that are long applied does not stop new ones", () => {
    open();
    type(gap(), "12");
    fireEvent.click(button("Apply gap 12"));
    receive(applied(), info(column(), columnProps(12), "s2"));
    // The file is changed elsewhere, from a state the panel never read.
    receive(moved("s8", "s9"), info(column(), columnProps(12), "s9"));
    type(gap(), "20");
    expect(footer().queryByText(/in a way Widgetloom didn't see/)).toBeNull();
    expect(button("Apply gap 20").disabled).toBe(false);
  });
});

describe("the panel stays where it was", () => {
  it("scroll and folded sections survive an apply; another widget starts from its own", () => {
    open();
    const scroller = screen.getByTestId("inspector-scroll");
    scroller.scrollTop = 240;
    fireEvent.scroll(scroller);
    type(gap(), "12");
    // Folding the section of a pending change does not hold it back.
    fireEvent.click(button("Alignment & gap"));
    fireEvent.click(button("Apply gap 12"));
    expect(sent()).toHaveLength(1);
    const next = column({ runtimeId: "col-2", source: { file: FILE, line: 4, column: 5 } });
    receive(moved("s1", "s2", [3, 4]), { kind: "sourcePhase", runtimeId: "col", phase: "stale" } as HostToWebview, tree(next, box()));
    // The tree is replaced before the widget is selected again: the panel does not empty.
    expect(screen.queryByText(/Select a widget on the canvas/)).toBeNull();
    // What the browser does while the sections are short.
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    receive(select(next));
    receive(info(next, columnProps(12), "s2"));
    receive(applied({ runtimeId: "col-2" }));
    expect(screen.getByTestId("inspector-scroll")).toBe(scroller);
    expect(scroller.scrollTop).toBe(240);
    expect(button("Alignment & gap").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button("Alignment & gap"));
    noFooter();
    expect(gap().value).toBe("12");
  });
});

it("the padding of one widget is not offered to another of the same type", () => {
  const other = box({ runtimeId: "box2", source: { file: FILE, line: 20, column: 5 } });
  receive(tree(box(), other), select(box()), info(box(), boxProps()));
  render(<Inspector />);
  type(pad(), "9");
  receive(select(other), info(other, boxProps()));
  expect(pad().value).toBe("4");
});

it("a pending move keeps its place in the code while the app scrolls", () => {
  const texts = [4, 5, 6, 7].map((line) => rec(line, { runtimeId: `t${line}`, widgetType: "Text", parentRuntimeId: "list" }));
  const list = (...children: string[]) => rec(3, { runtimeId: "list", widgetType: "ListView", supportedOperations: ["reorderChild"], children });
  const source = (r: WidgetRecord): HostToWebview => ({
    ...info(r, []),
    childLists: [{ at: [3, 5, 3, 13], entries: texts.map((t) => ({ kind: "widget", at: [t.source!.line, 5, t.source!.line, 12] })) }],
  }) as HostToWebview;
  receive(tree(list("t4", "t5", "t6", "t7"), ...texts), select(texts[1]), source(texts[1]));
  render(<Inspector />);
  fireEvent.click(button("Move down"));
  expect(footer().getByRole("button", { name: "Apply Move to 3" })).toBeTruthy();
  // The first one scrolls away and is disposed: the others are one place earlier on screen, not in the code.
  receive(tree(list("t5", "t6", "t7"), ...texts.slice(1)), select(texts[1]), source(texts[1]));
  fireEvent.click(footer().getByRole("button", { name: "Apply Move to 3" }));
  expect(sent()).toEqual([{ kind: "applyOperation", operation: { type: "reorderChild", parentWidgetId: "list", widgetId: "t5", targetIndex: 2, anchor: { side: "after", widgetId: "t6" } } }]);
});
