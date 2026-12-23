/** UX-009, UX-032 and UX-038 in the webview: every press goes out, history entries are clickable, and keys follow the last click. */
import type { HistoryEntry, HostToWebview, TransformResult, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { Overlay } from "./components/Overlay";
import { useContextMenu } from "./context-menu/ContextMenu";
import { usePalette } from "./insertion/state";
import { SELECT_TIMEOUT_MS, useEditor } from "./store";
import { send } from "./vscode";

vi.mock("./vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable",
  supportedOperations: ["deleteWidget", "wrapWidget", "setPosition"], source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...r,
});
const records = {
  stack: rec({ runtimeId: "stack", widgetType: "Stack", children: ["a", "b"], supportedOperations: ["insertWidget"] }),
  a: rec({ runtimeId: "a", widgetType: "Positioned", parentRuntimeId: "stack", children: ["aa"] }),
  aa: rec({ runtimeId: "aa", widgetType: "Icon", parentRuntimeId: "a" }),
  b: rec({ runtimeId: "b", widgetType: "Positioned", parentRuntimeId: "stack", children: ["bb"] }),
  bb: rec({ runtimeId: "bb", widgetType: "Text", parentRuntimeId: "b" }),
};
const entry = (id: number, label = `edit ${id}`): HistoryEntry => ({ id, label, file: "main.dart", line: id, changedLines: 1, widget: "Padding" });
const ok: TransformResult = { ok: true, file: "a", sourceSha256: "", newSha256: "", target: { widgetType: "", line: 1, column: 1, source: "" }, edits: [{ offset: 0, length: 1, replacement: "x" }], changedLines: 1, diff: "", elapsedMs: 1 };

const sent = () => vi.mocked(send).mock.calls.map(([m]) => m).filter((m) => !["listComponents", "ready"].includes(m.kind));
const receive = (m: HostToWebview) => act(() => useEditor.getState().receive(m));
const key = (k: string, init: object = {}) => fireEvent.keyDown(document.body, { key: k, ...init });
const ctrlZ = (n = 1) => { for (let i = 0; i < n; i++) key("z", { ctrlKey: true, repeat: i > 0 }); };
const state = () => useEditor.getState();
const undone = (steps: number, extra: object = {}): HostToWebview => ({ kind: "applied", action: "undo", label: "edit 1", result: ok, reloadMs: 5, history: { steps }, ...extra });

beforeEach(() => {
  useEditor.setState({
    busy: false, historyAsked: false, historyWaiting: undefined, selecting: undefined, status: undefined, preview: undefined, transaction: undefined, queue: [],
    previewBeforeApply: false, connection: { mode: "launched" }, records, rootIds: ["stack"],
    history: { entries: [entry(1), entry(2), entry(3)], cursor: 3 },
    layout: { rects: Object.fromEntries(Object.keys(records).map((id, i) => [id, { box: [0, i * 50, 100, 40], visible: [0, i * 50, 100, 40] }])) as never, view: { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 400 } },
    selection: { runtimeId: "a", properties: [], textDirection: "ltr" }, sourceInfo: undefined, sourcePhase: "resolved",
  });
  usePalette.setState({ open: undefined });
  useContextMenu.getState().close();
  render(<App />);
  vi.mocked(send).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("undo and redo presses", () => {
  it("every press goes to the host, also while one is running, and one outcome ends it", () => {
    ctrlZ(3);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    key("y", { ctrlKey: true });
    expect(sent().map((m) => m.kind === "command" && m.command)).toEqual(["undo", "undo", "undo", "undo", "redo"]);
    receive({ kind: "transaction", phase: "applying", label: "Undo edit 2", history: { action: "undo", step: 2, of: 3 } });
    expect(screen.getByText("Undoing 2 of 3…")).toBeTruthy();
    receive({ kind: "transaction", phase: "reloading", label: "x", history: { action: "undo", step: 3, of: 3 } });
    expect(screen.getByText("Reloading the app…")).toBeTruthy();
    receive(undone(3));
    expect(state().busy).toBe(false);
    expect(state().status).toEqual({ tone: "success", text: "Undid 3 steps, back to before “edit 1” · hot reload 5 ms" });
  });

  it("with nothing to undo it says so, and an outcome that still matters stays", () => {
    useEditor.setState({ history: { entries: [entry(1)], cursor: 0 } });
    ctrlZ();
    expect(state().status).toEqual({ tone: "info", text: "Nothing to undo." });
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
    useEditor.setState({ status: { tone: "error", text: "hot reload failed: x", offerRetry: true } });
    ctrlZ(2);
    expect(state().status).toEqual({ tone: "error", text: "hot reload failed: x. Nothing to undo.", offerRetry: true });
    expect(sent()).toEqual([]);
    expect(state().busy).toBe(false);
  });

  it("during an edit it goes out, waits visibly, and the editor stays busy for both outcomes", () => {
    act(() => state().requestApply({ type: "deleteWidget", widgetId: "b" }));
    act(() => useEditor.setState({ history: { entries: [], cursor: 0 } }));
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(false);
    ctrlZ();
    expect(sent().at(-1)).toEqual({ kind: "command", command: "undo" });
    expect(screen.getByText("Undo waits for this change.")).toBeTruthy();
    receive({ kind: "applied", action: "apply", label: "Delete", result: ok, reloadMs: 1 });
    expect(state()).toMatchObject({ busy: true, historyAsked: true, historyWaiting: undefined });
    receive(undone(1));
    expect(state()).toMatchObject({ busy: false, historyAsked: false });
  });

  it("a refused edit keeps its reason next to why the undo did nothing", () => {
    act(() => state().requestApply({ type: "deleteWidget", widgetId: "b" }));
    ctrlZ();
    receive({ kind: "applied", action: "apply", label: "Delete", result: { ok: false, file: "a", error: { code: "nonLiteralValue", message: "It is a variable." } } });
    receive({ kind: "historyNotice", message: "Undo did nothing: the change it waited for was not written." });
    expect(state().busy).toBe(false);
    expect(state().status).toMatchObject({ tone: "error", code: "nonLiteralValue", text: "It is a variable. Undo did nothing: the change it waited for was not written." });
  });

  it("a press that crossed the outcome on its way is shown as running again", () => {
    ctrlZ();
    receive(undone(1));
    receive({ kind: "transaction", phase: "applying", history: { action: "undo", step: 1, of: 1 } });
    expect(state().busy).toBe(true);
    receive(undone(1));
    expect(state().busy).toBe(false);
  });

  it("text fields keep their own undo", () => {
    const field = document.createElement("input");
    document.body.append(field);
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    field.remove();
    expect(sent()).toEqual([]);
  });
});

describe("what several steps came to", () => {
  it("stopping partway names the entry, the reason and what is left", () => {
    receive(undone(2, { label: "edit 4", history: { steps: 2, stopped: { label: "edit 3", message: "main.dart changed after this edit.", left: 3 } } }));
    expect(state().status).toMatchObject({
      tone: "error", title: "Stopped after 2 of 5 steps", offerRetry: false,
      text: "Undid 2 steps, back to before “edit 4”. Stopped at “edit 3”: main.dart changed after this edit. The app shows the steps that were done.",
    });
  });

  it("a failed reload offers a retry, and no single Undo for several steps", () => {
    receive({ kind: "applied", action: "redo", label: "edit 3", result: ok, reloadError: "x", history: { steps: 3 } });
    expect(state().status).toMatchObject({ tone: "error", offerRetry: true, offerUndo: false, text: "Redid 3 steps, up to “edit 3”, and saved the file, but hot reload failed: x" });
    receive({ kind: "applied", action: "redo", label: "edit 3", result: ok, appError: { fresh: true, summary: "Overflow." }, history: { steps: 3 } });
    expect(state().status).toMatchObject({ title: "This change caused an error in the app", offerUndo: false });
    receive({ kind: "applied", action: "redo", label: "edit 3", result: ok, reloadError: "x", history: { steps: 1 } });
    expect(state().status).toMatchObject({ offerUndo: true, text: "Redid “edit 3” and saved the file, but hot reload failed: x" });
  });

  it("presses too many are mentioned and stay readable", () => {
    receive(undone(2, { history: { steps: 2, note: "There was nothing more to undo." } }));
    expect(state().status).toEqual({ tone: "info", text: "Undid 2 steps, back to before “edit 1” · hot reload 5 ms. There was nothing more to undo." });
  });
});

describe("history entries", () => {
  const button = (name: string) => screen.getByRole("button", { name, hidden: true });

  it("say what they do, go there with one message, and the start can be reached", () => {
    receive({ kind: "history", entries: [entry(1), entry(2), entry(3), entry(4)], cursor: 3 });
    expect(button("edit 3. You are here").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button("edit 3. You are here"));
    expect(sent()).toEqual([]);
    fireEvent.click(button("edit 1. Go back to here (2 steps)"));
    expect(sent()).toEqual([{ kind: "historyJump", entryId: 1, side: "after" }]);
    expect(state().busy).toBe(true);
    receive(undone(2));
    // Undone entries stay, and lead forward again.
    receive({ kind: "history", entries: [entry(1), entry(2), entry(3), entry(4)], cursor: 1 });
    fireEvent.click(button("edit 4. Redo up to here (3 steps)"));
    fireEvent.click(button("Before the first edit. Go back to here (1 step)"));
    expect(sent().slice(1)).toEqual([{ kind: "historyJump", entryId: 4, side: "after" }, { kind: "historyJump", entryId: 1, side: "before" }]);
  });

  it("are real buttons for the keyboard, and show the same words on screen", () => {
    const b = button("edit 2. Go back to here (1 step)");
    expect([b.tagName, b.tabIndex, (b as HTMLButtonElement).disabled]).toEqual(["BUTTON", 0, false]);
    expect(within(b).getByText("Go back to here (1 step)")).toBeTruthy();
    b.focus();
    // A jump moves the current state: the button under the focus is still the same element.
    receive({ kind: "history", entries: [entry(1), entry(2), entry(3)], cursor: 2 });
    expect(document.activeElement).toBe(button("edit 2. You are here"));
  });

  it("the oldest state is not called the first when entries were dropped", () => {
    receive({ kind: "history", entries: [entry(9)], cursor: 1, trimmed: true });
    expect(button("Before the oldest edit listed. Go back to here (1 step)")).toBeTruthy();
  });
});

describe("keys before the host has answered a click", () => {
  // The canvas has no size here, so the app itself does not draw it.
  beforeEach(() => void render(<Overlay scale={1} />));
  const click = (id: string) => act(() => state().select(id));
  const selected = (runtimeId: string): HostToWebview => ({ kind: "selection", runtimeId, properties: [] });
  const operations = () => sent().flatMap((m) => ("operation" in m ? [m.operation] : []));

  it("Delete is about the clicked widget, never the one before it", () => {
    click("b");
    expect(state().selection?.runtimeId).toBe("a");
    key("Delete");
    expect(operations()).toEqual([{ type: "deleteWidget", widgetId: "b" }]);
  });

  it("nor when the clicked one can't be deleted", () => {
    click("stack");
    key("Delete");
    expect(operations()).toEqual([]);
  });

  it("Enter, Shift+Enter, F12, I and the menu key follow the click too", () => {
    click("b");
    key("F12");
    expect(sent().at(-1)).toEqual({ kind: "revealSource", runtimeId: "b" });
    key("i");
    expect(usePalette.getState().open?.runtimeId).toBe("b");
    act(() => usePalette.getState().close());
    key("F10", { shiftKey: true });
    expect(useContextMenu.getState().open?.runtimeId).toBe("b");
    act(() => useContextMenu.getState().close());
    key("Enter");
    expect(state().selecting).toEqual({ runtimeId: "bb" });
    key("Enter", { shiftKey: true });
    expect(state().selecting).toEqual({ runtimeId: "b" });
    expect(operations()).toEqual([]);
  });

  it("arrows wait with a sign, which goes away with the answer", () => {
    click("b");
    const viewport = document.querySelector("[data-canvas-viewport]")!;
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect(state().status).toEqual({ tone: "info", text: "Still selecting the Positioned. Try again when it is selected." });
    receive(selected("b"));
    expect(state()).toMatchObject({ selecting: undefined, status: undefined });
    expect(operations()).toEqual([]);
  });

  it("applying drafts, an open diff or a button of the old widget waits as well", () => {
    receive({ kind: "preview", previewId: 4, runtimeId: "a", label: "x", result: ok });
    click("b");
    key("Enter");
    act(() => state().applyPending("k", [{ id: "x", label: "x", operation: { type: "deleteWidget", widgetId: "a" } }]));
    act(() => state().requestApply({ type: "unwrapWidget", widgetId: "a" }));
    expect(sent()).toEqual([{ kind: "selectWidget", runtimeId: "b" }]);
    expect(state().busy).toBe(false);
    expect(state().status?.text).toMatch(/^Still selecting/);
  });

  it("Esc takes the click back", () => {
    click("b");
    key("Escape");
    expect(state()).toMatchObject({ selecting: undefined, selection: undefined });
    expect(sent().at(-1)).toEqual({ kind: "clearSelection" });
  });

  it("clicking back on the old widget asks for it again", () => {
    click("b");
    click("a");
    expect(sent()).toEqual([{ kind: "selectWidget", runtimeId: "b" }, { kind: "selectWidget", runtimeId: "a" }]);
    // The answer to the first click is not the end of the wait.
    receive(selected("b"));
    expect(state().selecting).toEqual({ runtimeId: "a" });
    receive(selected("a"));
    expect(state().selecting).toBeUndefined();
  });

  it("an answer that never comes ends the wait with nothing selected", () => {
    vi.useFakeTimers();
    click("b");
    act(() => vi.advanceTimersByTime(SELECT_TIMEOUT_MS));
    expect(state()).toMatchObject({ selecting: undefined, selection: undefined });
    expect(state().status?.text).toMatch(/could not be selected: no answer/);
    key("Delete");
    expect(operations()).toEqual([]);
    click("a");
    expect(sent().at(-1)).toEqual({ kind: "selectWidget", runtimeId: "a" });
  });

  it("a click the host refuses selects nothing, and leaves an edit under way alone", () => {
    click("b");
    act(() => useEditor.setState({ busy: true }));
    receive({ kind: "error", message: "gone", notSelected: "b" });
    expect(state()).toMatchObject({ selecting: undefined, selection: undefined, busy: true, status: { text: "gone" } });
  });

  it("a tree with new ids, a tap on the device and a disconnect end the wait", () => {
    click("b");
    receive({ kind: "widgetTree", records: [records.stack, records.a], rootIds: ["stack"] });
    expect(state()).toMatchObject({ selecting: undefined, selection: undefined });
    receive({ kind: "widgetTree", records: Object.values(records), rootIds: ["stack"] });
    click("b");
    receive({ ...selected("aa"), fromDevice: true } as HostToWebview);
    expect(state()).toMatchObject({ selecting: undefined, selection: { runtimeId: "aa" } });
    click("b");
    receive({ kind: "widgetTree", records: [], rootIds: [] });
    expect(state().selecting).toBeUndefined();
  });
});

describe("the pointer before the host has answered a click", () => {
  it("a drag right after a click moves nothing; a click there still selects", () => {
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const at = (x: number, y: number) => ({ button: 0, pointerId: 1, clientX: x, clientY: y });
    act(() => state().select("bb"));
    vi.mocked(send).mockClear();
    // Inside "a", which is still drawn as selected.
    fireEvent.pointerDown(overlay, at(10, 60));
    fireEvent.pointerMove(overlay, at(60, 80));
    fireEvent.pointerUp(overlay, at(60, 80));
    expect(sent()).toEqual([]);
    expect(state().status?.text).toMatch(/^Still selecting the Text/);
    fireEvent.pointerDown(overlay, at(10, 60));
    fireEvent.pointerUp(overlay, at(10, 60));
    expect(sent()).toEqual([{ kind: "selectWidget", runtimeId: "a" }]);
  });
});
