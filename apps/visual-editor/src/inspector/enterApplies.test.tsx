/** Phase 6: Enter, Esc, leaving a field, and the code under review (UX-008, UX-007, UX-026, UX-028). */
import type { HostToWebview, SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasStrips } from "../components/status/CanvasStrips";
import { StatusBar } from "../components/status/StatusBar";
import { useEditor } from "../store";
import { send } from "../vscode";
import { useDrafts } from "./drafts";
import { Inspector } from "./Inspector";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const FILE = "C:/w/lib/main.dart";
const literal = (name: string, editableBy: string, value: Partial<SourceProperty>): SourceProperty => ({ name, state: "literal", present: true, editableBy, ...value }) as SourceProperty;
const number = (name: string, editableBy: string, n: number) => literal(name, editableBy, { number: n, text: String(n) });
const absent = (name: string, editableBy: string) => ({ name, state: "absent", present: false, editableBy }) as SourceProperty;

const receive = (m: object) => act(() => useEditor.getState().receive(m as HostToWebview));
let current: WidgetRecord;
let seq = 0;
const read = (properties: SourceProperty[], sha = "s1") =>
  receive({
    kind: "sourceInfo", seq: ++seq, runtimeId: "w", ok: true, file: FILE, sourceSha256: sha, elapsedMs: 1, status: "resolved",
    target: { widgetType: current.widgetType, libraryUri: "", offset: 1, end: 2, line: 3, column: 5, constContext: false },
    operations: current.supportedOperations, unavailable: [], properties,
  });
function open(widgetType: string, supportedOperations: string[], properties: SourceProperty[], extra: Partial<WidgetRecord> = {}) {
  const parent = { runtimeId: "p", widgetType: extra.parentRuntimeId ?? "Column", children: ["w"], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: FILE, line: 1, column: 1 } } as unknown as WidgetRecord;
  current = { ...parent, runtimeId: "w", widgetType, children: [], supportedOperations, source: { file: FILE, line: 3, column: 5 }, ...extra, parentRuntimeId: "p" } as WidgetRecord;
  receive({ kind: "widgetTree", records: [parent, current], rootIds: ["p"] });
  receive({ kind: "selection", runtimeId: "w", properties: [], textDirection: "ltr" });
  render(<><Inspector /><CanvasStrips /><StatusBar /></>);
  read(properties);
}
const openColumn = (extra: Partial<WidgetRecord> = {}) =>
  open("Column", ["setSpacing", "setAlignment"], [
    number("spacing", "setSpacing", 8),
    { name: "mainAxisAlignment", state: "default", present: false, enumValue: "start", editableBy: "setAlignment" } as SourceProperty,
    literal("crossAxisAlignment", "setAlignment", { enumValue: "center", text: "CrossAxisAlignment.center" }),
  ], extra);

const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const gap = () => field("Between (vertical)");
const type = (f: HTMLElement, value: string) => fireEvent.change(f, { target: { value } });
const press = (f: HTMLElement, key: string, init: object = {}) => fireEvent.keyDown(f, { key, ...init });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const strip = () => screen.queryByRole("region", { name: "Code to review" });
const code = () => screen.queryByRole("region", { name: "Changed lines" });
const footer = () => screen.queryByRole("region", { name: "Unapplied changes" });
const sent = () => vi.mocked(send).mock.calls.map(([m]) => m).filter((m) => /Operation|applyPreview/.test(m.kind));
const GAP = { type: "setSpacing", widgetId: "w", value: 12 };
const CROSS = { type: "setAlignment", widgetId: "w", axis: "cross", value: "end" };
const good = { ok: true, file: FILE, edits: [{ offset: 0, length: 1, replacement: "12" }], diff: "--- a/lib/main.dart\n+++ b/lib/main.dart\n@@ -3 +3 @@\n-spacing: 8\n+spacing: 12\n", changedLines: 1 };
let previewId = 0;
const review = (extra: object = {}, result: object = good) => receive({ kind: "preview", previewId: ++previewId, runtimeId: "w", label: "gap 12", result, ...extra });
const written = () => receive({ kind: "applied", action: "apply", label: "gap 12", result: good, reloadMs: 5 });
const refusal = { ok: false, file: FILE, error: { code: "unsupported", message: "It is a variable." } };
/** What a screen reader says about the field. */
const described = (f: HTMLElement) => document.getElementById(f.getAttribute("aria-describedby") ?? "")?.textContent;

beforeEach(() => {
  vi.mocked(send).mockClear();
  useDrafts.setState({ owners: {}, request: undefined, refused: undefined }, true);
  useEditor.setState({
    busy: false, sending: undefined, preview: undefined, previewBeforeApply: false, status: undefined, transaction: undefined, records: {}, selection: undefined, selecting: undefined,
    sourceInfo: undefined, sourceSeq: 0, sourceFloor: 0, sourcePhase: "idle", connection: { mode: "launched" }, tokens: [],
  });
  seq = 0;
});
afterEach(cleanup);

describe("Enter", () => {
  it("applies the value, once, and says so before", () => {
    openColumn();
    type(gap(), "12");
    expect(within(footer()!).getByText("Enter in a field applies it.")).toBeTruthy();
    press(gap(), "Enter");
    press(gap(), "Enter");
    expect(sent()).toEqual([{ kind: "applyOperation", operation: GAP }]);
    written();
    read([number("spacing", "setSpacing", 12)], "s2");
    expect(footer()).toBeNull();
    expect(gap().value).toBe("12");
  });

  it("applies everything pending on the widget as one change, from any of its fields", () => {
    openColumn();
    fireEvent.click(screen.getByRole("gridcell", { name: "main start, cross end" }));
    // The field itself is unchanged.
    expect(footer()).toBeTruthy();
    type(gap(), "12");
    expect(within(footer()!).getByText("Enter in a field applies all 2.")).toBeTruthy();
    press(gap(), "Enter");
    expect(sent()).toEqual([{ kind: "applyOperations", operations: expect.arrayContaining([expect.objectContaining(GAP), expect.objectContaining(CROSS)]) }]);
    expect(sent()).toHaveLength(1);
  });

  it("does nothing when nothing changed", () => {
    openColumn();
    press(gap(), "Enter");
    type(gap(), "8.0");
    press(gap(), "Enter");
    expect(sent()).toEqual([]);
    expect(gap().value).toBe("8");
    expect(useEditor.getState().status).toBeUndefined();
  });

  it("writes nothing for a value that can't be written, and says why", () => {
    openColumn();
    fireEvent.click(screen.getByRole("gridcell", { name: "main start, cross end" }));
    type(gap(), "-5");
    press(gap(), "Enter");
    expect(sent()).toEqual([]);
    expect(described(gap())).toBe("Use a number from 0.");
    expect(gap().getAttribute("aria-invalid")).toBe("true");
  });

  it("that ends an IME composition is not ours", () => {
    openColumn();
    type(gap(), "12");
    press(gap(), "Enter", { isComposing: true });
    press(gap(), "Enter", { keyCode: 229 });
    expect(sent()).toEqual([]);
    press(gap(), "Enter");
    expect(sent()).toHaveLength(1);
  });

  it.each([
    ["with Review code before applying on", () => { useEditor.setState({ previewBeforeApply: true }); openColumn(); }],
    ["for a widget built several times", () => openColumn({ editKind: "repeated", repeatCount: 3 })],
  ])("shows the code first %s; held down it applies nothing, pressed again it does", (_, start) => {
    start();
    type(gap(), "12");
    expect(within(footer()!).getByText("Enter in a field shows the code first.")).toBeTruthy();
    press(gap(), "Enter");
    expect(sent()).toEqual([{ kind: "previewOperation", operation: GAP }]);
    review();
    expect(strip()).toBeTruthy();
    press(gap(), "Enter", { repeat: true });
    expect(sent()).toHaveLength(1);
    press(gap(), "Enter");
    expect(sent()[1]).toEqual({ kind: "applyPreview", previewId });
  });
});

describe("the text of a Text", () => {
  const openText = () => open("Text", ["setText"], [literal("text", "setText", { text: "Hello" })]);

  it("Enter applies and never adds a line break; Shift+Enter is left to the field", () => {
    openText();
    expect(screen.getByText("Enter applies. Shift+Enter makes a new line.")).toBeTruthy();
    const box = field("Text");
    type(box, "Hi");
    const prevented = (init: object) => {
      const e = createEvent.keyDown(box, { key: "Enter", ...init });
      fireEvent(box, e);
      return e.defaultPrevented;
    };
    expect(prevented({ shiftKey: true })).toBe(false);
    expect(sent()).toEqual([]);
    expect([prevented({}), prevented({ repeat: true }), prevented({ ctrlKey: true })]).toEqual([true, true, true]);
    expect(sent()).toEqual([{ kind: "applyOperation", operation: { type: "setText", widgetId: "w", value: "Hi" } }]);
  });

  it("a pasted line loses the line break at its end, not the ones inside", () => {
    openText();
    const box = field("Text") as unknown as HTMLTextAreaElement;
    box.setSelectionRange(0, 5);
    fireEvent.paste(box, { clipboardData: { getData: () => "one\r\ntwo\r\n" } });
    expect(box.value).toBe("one\ntwo");
  });

  it("too long is explained", () => {
    openText();
    type(field("Text"), "x".repeat(10_001));
    expect(described(field("Text"))).toMatch(/at most 10000 characters/);
    press(field("Text"), "Enter");
    expect(sent()).toEqual([]);
  });
});

describe("Esc and leaving a field", () => {
  it("Esc puts the source's value back, valid or not, and keeps the other changes", () => {
    openColumn();
    fireEvent.click(screen.getByRole("gridcell", { name: "main start, cross end" }));
    for (const value of ["12", "abc"]) {
      type(gap(), value);
      press(gap(), "Escape");
      expect(gap().value).toBe("8");
      expect(gap().getAttribute("aria-invalid")).toBeNull();
    }
    expect(within(footer()!).getByText("1 change")).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it("leaving keeps a good value pending, unwritten, and puts a bad one back", () => {
    openColumn();
    gap().focus();
    type(gap(), "12");
    act(() => gap().blur());
    expect(gap().value).toBe("12");
    expect(within(footer()!).getByText(/not applied yet/)).toBeTruthy();
    gap().focus();
    type(gap(), "");
    expect(described(gap())).toBe("Use a number from 0.");
    act(() => gap().blur());
    expect(gap().value).toBe("8");
    expect(sent()).toEqual([]);
  });

  it("a bad value stays until the click that leaves the field is over, so the click doesn't miss", async () => {
    openColumn();
    gap().focus();
    type(gap(), "-5");
    fireEvent.pointerDown(document.body);
    act(() => gap().blur());
    expect(gap().value).toBe("-5");
    fireEvent.pointerUp(document.body);
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(gap().value).toBe("8");
  });

  it("only the window losing focus puts nothing back", () => {
    openColumn();
    gap().focus();
    type(gap(), "-5");
    // The field stays the active element.
    fireEvent.blur(gap());
    expect(gap().value).toBe("-5");
    expect(described(gap())).toBe("Use a number from 0.");
  });

  it("does nothing while the change is being written", () => {
    openColumn();
    type(gap(), "12");
    press(gap(), "Enter");
    press(gap(), "Escape");
    expect(gap().value).toBe("12");
  });
});

describe("every field explains what it can't take, and comes back on Esc", () => {
  const box = { left: 4, top: 4, right: 4, bottom: 4 };
  const uneven = { left: 1, top: 2, right: 3, bottom: 4 };
  const shadow = literal("shadow", "setShadow", { text: "x", values: { color: "#33000000", blur: 8, x: 0, y: 2, spread: 0 } } as never);
  it.each<[string, string, string[], SourceProperty[], string, RegExp, string | undefined]>([
    ["Padding all sides", "Container", ["setPadding"], [literal("padding", "setPadding", { edges: box, text: "x" } as never)], "-1", /number from 0\./, "6"],
    ["Padding left", "Container", ["setPadding"], [literal("padding", "setPadding", { edges: uneven, text: "x" } as never)], "-1", /number from 0\./, "6"],
    ["Margin all sides", "Container", ["setMargin"], [literal("margin", "setMargin", { edges: box, text: "x" } as never)], "a", /number from 0\./, "6"],
    ["Width", "Container", ["setDimension"], [number("width", "setDimension", 50)], "-1", /number from 0\./, "60"],
    ["Flex", "Expanded", ["setFlex"], [number("flex", "setFlex", 2)], "1.5", /whole number from 1 to 1000/, "3"],
    ["Size", "Text", ["setTextStyle"], [number("fontSize", "setTextStyle", 14)], "0", /number above 0\./, "20"],
    ["Line height", "Text", ["setTextStyle"], [number("fontSize", "setTextStyle", 14), number("height", "setTextStyle", 1.4)], "0", /number above 0\./, "2"],
    ["Max lines", "Text", ["setTextLayout"], [number("maxLines", "setTextLayout", 2)], "0", /whole number/, "3"],
    ["Color", "Text", ["setColor"], [literal("color", "setColor", { color: "#FF112233", text: "x" })], "red", /colour like #C67C4E/, "#445566"],
    ["Blur", "Container", ["setShadow"], [shadow], "-1", /number from 0\./, "3"],
    ["X", "Container", ["setShadow"], [shadow], "-", /^Use a number\.$/, "-4"],
    ["Y", "Container", ["setShadow"], [shadow], "", /^Use a number\.$/, "-4"],
    ["Spread", "Container", ["setShadow"], [shadow], "x", /^Use a number\.$/, "-2"],
  ])("%s", (name, widgetType, operations, properties, bad, message, fine) => {
    open(widgetType, operations, properties);
    const before = field(name).value;
    expect(before).not.toBe("");
    type(field(name), bad);
    expect(described(field(name))).toMatch(message);
    press(field(name), "Enter");
    expect(sent()).toEqual([]);
    press(field(name), "Escape");
    expect(field(name).value).toBe(before);
    expect(footer()).toBeNull();
    type(field(name), fine!);
    expect(described(field(name))).toBeUndefined();
    press(field(name), "Enter");
    expect(sent()).toHaveLength(1);
  });

  it("one side of a padding that isn't there yet: the others are 0", () => {
    open("Container", ["setPadding"], [absent("padding", "setPadding")]);
    fireEvent.click(button(/sides/i));
    type(field("Padding left"), "6");
    press(field("Padding left"), "Enter");
    expect(sent()).toEqual([{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "w", value: { left: 6, top: 0, right: 0, bottom: 0 } } }]);
  });
});

describe("applying", () => {
  it("says so at once, takes no second click, and never says 'not applied yet' meanwhile", () => {
    openColumn();
    type(gap(), "12");
    const apply = button("Apply gap 12");
    fireEvent.click(apply);
    expect(within(footer()!).getByRole("status").textContent).toBe("1 change · Applying…");
    expect(document.body.textContent).not.toMatch(/not applied yet/i);
    expect(apply.disabled).toBe(true);
    fireEvent.click(apply);
    expect(sent()).toHaveLength(1);
  });

  it.each([
    ["refused", () => receive({ kind: "applied", action: "apply", label: "x", result: refusal })],
    ["failed", () => receive({ kind: "error", message: "The file changed." })],
  ])("%s: the value stays to be corrected, and the status says so", (_, answer) => {
    openColumn();
    type(gap(), "12");
    press(gap(), "Enter");
    answer();
    expect(gap().value).toBe("12");
    expect(useEditor.getState().status).toMatchObject({ tone: "error", text: expect.stringMatching(/Your changes are still in the panel, so you can correct them\.$/) });
    type(gap(), "13");
    press(gap(), "Enter");
    expect(sent()).toHaveLength(2);
  });
});

describe("the code under review", () => {
  const ask = (how: () => void = () => press(gap(), "Enter")) => {
    type(gap(), "12");
    how();
  };
  const before = () => { useEditor.setState({ previewBeforeApply: true }); openColumn(); };

  it("is behind Show code, which is remembered", () => {
    before();
    ask();
    review();
    expect(code()).toBeNull();
    expect(strip()!.textContent).toMatch(/gap 12 · 1 line · not applied yet/);
    fireEvent.click(button("Show code"));
    expect(code()!.textContent).toContain("+spacing: 12");
    press(gap(), "Escape");
    ask();
    review();
    expect(code()).toBeTruthy();
    fireEvent.click(button("Hide code"));
    press(gap(), "Escape");
    ask();
    review();
    expect(code()).toBeNull();
  });

  it.each([
    ["several widgets", { shared: 3 }, good],
    ["several files", {}, { ...good, otherFiles: [{ file: "C:/w/lib/theme.dart", edits: good.edits }] }],
  ])("is open by itself when it changes %s", (_, extra, result) => {
    before();
    ask();
    review(extra, result);
    expect(code()).toBeTruthy();
  });

  it("asked for with Review code: open, focused, and Enter applies it", () => {
    openColumn();
    ask(() => { button("Review code").focus(); fireEvent.click(button("Review code")); });
    expect(within(footer()!).getByRole("status").textContent).toMatch(/Preparing the code…/);
    review();
    expect(document.activeElement).toBe(code());
    expect(within(footer()!).queryByRole("button", { name: /^Apply/ })).toBeNull();
    press(code()!, "Enter", { repeat: true });
    expect(sent()).toHaveLength(1);
    press(code()!, "Enter");
    expect(sent()[1]).toEqual({ kind: "applyPreview", previewId });
    expect(strip()!.textContent).toMatch(/Applying…/);
    expect(document.body.textContent).not.toMatch(/not applied yet/i);
    written();
    expect(strip()).toBeNull();
  });

  it("Discard and Esc put every field back", () => {
    before();
    for (const discard of [() => fireEvent.click(within(strip()!).getByRole("button", { name: /Discard/ })), () => press(gap(), "Escape")]) {
      ask();
      review();
      discard();
      expect(strip()).toBeNull();
      expect(footer()).toBeNull();
      expect(gap().value).toBe("8");
    }
    expect(sent().filter((m) => m.kind === "applyPreview")).toEqual([]);
  });

  it("is dropped when the value changed on the way: it is not the code of what is typed", () => {
    before();
    ask();
    type(gap(), "13");
    review();
    expect(strip()).toBeNull();
    expect(gap().value).toBe("13");
    expect(useEditor.getState().status?.text).toMatch(/changed a value in the meantime.*Nothing was written/);
  });

  it("refused or without a change: no strip, just the reason", () => {
    before();
    ask();
    review({}, refusal);
    expect(strip()).toBeNull();
    expect(gap().value).toBe("12");
    expect(useEditor.getState()).toMatchObject({ busy: false, status: { tone: "error", text: expect.stringMatching(/still in the panel/) } });
    ask();
    review({}, { ...good, edits: [], diff: "", changedLines: 0 });
    expect(strip()).toBeNull();
    expect(footer()).toBeNull();
  });
});
