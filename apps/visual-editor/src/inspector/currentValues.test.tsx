/** UX-014: the panel shows what is there now, and showing it is never a change. */
import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { useDrafts } from "./drafts";
import { Inspector } from "./Inspector";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const choice = (name: string) => screen.getByRole("combobox", { name }) as HTMLSelectElement;
const shownOption = (name: string) => choice(name).selectedOptions[0].textContent;
const drafts = () => Object.values(useDrafts.getState().owners).flatMap((o) => Object.keys(o.fields));
const text = { fontSize: 14, fontWeight: "FontWeight.w400", color: "Color(alpha: 1.0000, red: 0.1137, green: 0.1059, blue: 0.1255, colorSpace: ColorSpace.sRGB)", height: 1.43, textAlign: "start", overflow: "clip" };

function open(widgetType: string, supportedOperations: string[], properties: unknown[], selection: object = {}) {
  const record = { runtimeId: "w", widgetType, parentRuntimeId: "col", children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations, source: { file: "C:/w/a.dart", line: 3, column: 3 } } as WidgetRecord;
  const parent = { ...record, runtimeId: "col", widgetType: "Column", parentRuntimeId: undefined, children: ["w"] } as WidgetRecord;
  useEditor.setState({
    busy: false, preview: undefined, records: { col: parent, w: record }, tokens: [],
    selection: { runtimeId: "w", properties: [], size: { width: 119.6666, height: 48 }, textDirection: "ltr", ...selection },
    sourceInfo: undefined, sourceSeq: 0, sourceFloor: 0, sourcePhase: "loading",
  });
  render(<Inspector />);
  read(supportedOperations, widgetType, properties);
}
const read = (operations: string[], widgetType: string, properties: unknown[]) =>
  act(() => useEditor.getState().receive({
    kind: "sourceInfo", seq: useEditor.getState().sourceSeq + 1, runtimeId: "w", ok: true, file: "C:/w/a.dart", sourceSha256: "s", elapsedMs: 1, status: "resolved",
    target: { widgetType, libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 3, column: 3, constContext: false },
    operations, unavailable: [], properties: properties as never[],
  } as never));

const TEXT = ["setTextStyle", "setTextLayout", "setColor"];
const absent = (name: string, editableBy: string) => ({ name, state: "absent", present: false, editableBy });

beforeEach(() => {
  useDrafts.setState({ owners: {}, request: undefined, refused: undefined }, true);
  vi.mocked(send).mockClear();
});
afterEach(() => {
  cleanup();
  // Nothing in this file applies anything: a value on show is not a change.
  expect(vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation")).toEqual([]);
});

describe("a Text", () => {
  it("shows size and weight from the source, also after an edit, whatever the app reported", () => {
    const size = (n: number) => [
      { name: "fontSize", state: "literal", present: true, number: n, text: String(n), editableBy: "setTextStyle" },
      { name: "fontWeight", state: "literal", present: true, enumValue: "w700", text: "FontWeight.w700", editableBy: "setTextStyle" },
    ];
    open("Text", TEXT, size(18), { text: { ...text, fontSize: 16 } });
    expect(field("Size").value).toBe("18");
    expect(choice("Weight").value).toBe("w700");
    expect(within(choice("Weight")).queryByText(/default|unchanged/)).toBeNull();
    read(TEXT, "Text", size(24));
    expect(field("Size").value).toBe("24");
    expect(drafts()).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
  });

  it("shows inherited values as defaults, without a change", () => {
    open("Text", TEXT, [
      absent("fontSize", "setTextStyle"), absent("fontWeight", "setTextStyle"), absent("height", "setTextStyle"),
      absent("textAlign", "setTextLayout"), absent("maxLines", "setTextLayout"), absent("overflow", "setTextLayout"), absent("color", "setColor"),
    ], { text });
    expect([field("Size").value, field("Size").placeholder]).toEqual(["", "14 (default)"]);
    expect(shownOption("Weight")).toBe("w400 (default)");
    expect(field("Line height").placeholder).toBe("1.43 (default)");
    expect(shownOption("Align")).toBe("start (default)");
    expect(shownOption("Overflow")).toBe("clip (default)");
    expect([field("Color").value, field("Color").placeholder]).toEqual(["", "#1D1B20 (default)"]);
    expect(screen.queryByText("unchanged")).toBeNull();
    expect(drafts()).toEqual([]);

    // The arrow keys go on from the value on show, not from 0.
    fireEvent.keyDown(field("Size"), { key: "ArrowUp" });
    expect(field("Size").value).toBe("15");
    expect(screen.getByRole("button", { name: "Apply Text style" })).toBeTruthy();
    fireEvent.change(field("Size"), { target: { value: "" } });
    expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
  });

  it("says 'not set' when the app didn't answer, and shows value and code for a theme style", () => {
    open("Text", TEXT, [absent("fontSize", "setTextStyle"), absent("fontWeight", "setTextStyle")]);
    expect(field("Size").placeholder).toBe("not set");
    expect(shownOption("Weight")).toBe("not set");
    cleanup();
    const style = { state: "theme", present: true, text: "Theme.of(context).textTheme.titleLarge" };
    open("Text", TEXT, [{ name: "fontSize", ...style }, { name: "fontWeight", ...style }], { text: { ...text, fontSize: 22 } });
    expect(screen.getByText("22 · Theme.of(context).textTheme.titleLarge")).toBeTruthy();
    expect(screen.getByText("w400 · Theme.of(context).textTheme.titleLarge")).toBeTruthy();
  });
});

describe("Fill", () => {
  it("shows a button's colour from the source", () => {
    open("FilledButton", ["setColor"], [
      { name: "backgroundColor", state: "literal", present: true, text: "const Color(0xFFC67C4E)", color: "#FFC67C4E", editableBy: "setColor" },
      { name: "foregroundColor", state: "literal", present: true, text: "Colors.black26", color: "#42000000", editableBy: "setColor" },
    ]);
    expect(field("Background").value).toBe("#C67C4E");
    expect(field("Foreground").value).toBe("#42000000");
    expect(drafts()).toEqual([]);
  });

  it("names the code when its value can't be read", () => {
    open("FilledButton", ["setColor"], [{ name: "backgroundColor", state: "literal", present: true, text: "Colors.odd", editableBy: "setColor" }]);
    expect(field("Background").placeholder).toBe("Colors.odd");
  });
});

describe("dimensions", () => {
  const width = () => within(screen.getByRole("radiogroup", { name: "Width mode" }));
  const DIM = ["setDimension", "setSize"];
  it.each([
    ["hug", absent("width", "setDimension")],
    ["fill", { name: "width", state: "literal", present: true, enumValue: "infinity", text: "double.infinity", editableBy: "setDimension" }],
  ])("Fixed starts from the size on screen (from %s), and going back leaves nothing to apply", (mode, source) => {
    open("Container", DIM, [source, absent("height", "setDimension")]);
    expect(drafts()).toEqual([]);
    fireEvent.click(width().getByRole("radio", { name: "fixed" }));
    expect(field("Width").value).toBe("119.67");
    expect(screen.getByRole("button", { name: "Apply width 119.67" })).toBeTruthy();
    fireEvent.click(width().getByRole("radio", { name: mode as string }));
    expect(drafts()).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
  });

  it("a cleared number names the size it has now", () => {
    open("Container", DIM, [{ name: "width", state: "literal", present: true, number: 120, text: "120", editableBy: "setDimension" }]);
    fireEvent.change(field("Width"), { target: { value: "" } });
    expect(field("Width").placeholder).toBe("now 119.67");
    expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
  });
});
