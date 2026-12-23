/** Phase 10: linking a written out colour, one count of uses, and the values of an inserted component. */
import type { PreviewParameter, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { focusWhenInserted } from "../insertion/focusInserted";
import { useEditor } from "../store";
import { send } from "../vscode";
import { useDrafts } from "./drafts";
import { Inspector } from "./Inspector";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const caramel = { name: "BrewColors.caramel", value: "#FFC67C4E", file: "C:/w/lib/theme.dart", line: 8 };
const symbols = {
  packageName: "brew", screens: [], colorSchemeRoles: [], fileCount: 1, elapsedMs: 1, colors: [],
  components: [{ id: "h", name: "SectionHeader", superclass: "StatelessWidget", relPath: "lib/widgets/section_header.dart", line: 1, column: 1, uses: 3 }],
};

function open(record: Partial<WidgetRecord>, source: object, tokens: object[] = [caramel]) {
  const w = { runtimeId: "w", parentRuntimeId: "col", children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: "C:/w/a.dart", line: 3, column: 3 }, ...record } as WidgetRecord;
  const col = { ...w, runtimeId: "col", widgetType: "Column", editKind: "editable", parentRuntimeId: undefined, children: ["w"] } as WidgetRecord;
  useEditor.setState({
    busy: false, preview: undefined, previewBeforeApply: false, records: { col, w }, rootIds: ["col"], tokens: tokens as never, projectSymbols: symbols as never, layout: undefined,
    selection: { runtimeId: "w", properties: [], textDirection: "ltr" }, sourceInfo: undefined, sourceSeq: 0, sourceFloor: 0, sourcePhase: "loading",
  });
  const view = render(<Inspector />);
  read(record.widgetType!, source);
  return view;
}
const read = (widgetType: string, source: object) =>
  act(() => useEditor.getState().receive({
    kind: "sourceInfo", seq: useEditor.getState().sourceSeq + 1, runtimeId: "w", ok: true, file: "C:/w/a.dart", sourceSha256: "s", elapsedMs: 1, status: "resolved",
    target: { widgetType, libraryUri: "package:x/x.dart", offset: 1, end: 8, line: 3, column: 3, constContext: false }, operations: [], unavailable: [], properties: [], ...source,
  } as never));

beforeEach(() => {
  useDrafts.setState({ owners: {}, request: undefined, refused: undefined }, true);
  vi.mocked(send).mockClear();
});
afterEach(cleanup);

const colour = (color: string) => ({
  operations: ["setColor"],
  properties: [{ name: "color", state: "literal", present: true, color, text: `Color(0x${color.slice(1)})`, editableBy: "setColor" }],
});
const TEXT = { widgetType: "Text", supportedOperations: ["setColor"] };

it("a written out colour says which project colour it is, and one click links it", () => {
  open(TEXT, colour("#FFC67C4E"));
  expect(screen.getByLabelText("Color match").textContent).toBe("#C67C4E · matches caramel·Link");
  fireEvent.click(screen.getByRole("button", { name: "Link color to BrewColors.caramel" }));
  expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setColor", widgetId: "w", property: "color", token: "BrewColors.caramel" } });
  expect(vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation")).toHaveLength(1);
});

it("compares how solid a colour is too, and names every project colour with the value", () => {
  open(TEXT, colour("#80C67C4E"));
  expect(screen.queryByLabelText("Color match")).toBeNull();
  cleanup();
  open(TEXT, colour("#FFC67C4E"), [caramel, { ...caramel, name: "BrewColors.toffee" }, { name: "primary", value: "#FFC67C4E", theme: true }]);
  expect(screen.getByLabelText("Color match").textContent).toContain("matches caramel and toffee");
  fireEvent.click(screen.getByRole("button", { name: "Link color to BrewColors.toffee" }));
  expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: expect.objectContaining({ token: "BrewColors.toffee" }) });
});

it("a typed colour that matches is linked as the pending value", () => {
  open(TEXT, colour("#FF000000"));
  fireEvent.change(field("Color"), { target: { value: "c67c4e" } });
  fireEvent.click(screen.getByRole("button", { name: "Link color to BrewColors.caramel" }));
  expect(vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation")).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
  expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setColor", widgetId: "w", property: "color", token: "BrewColors.caramel" } });
});

const text = (name: string, value: string): PreviewParameter =>
  ({ name, type: "String", required: true, named: true, nullable: false, kind: "string", argument: { text: `'${value}'`, kind: "string", value }, editable: true });
const HEADER = { widgetType: "SectionHeader", editable: false, editKind: "custom" } as const;

it("an inserted component has its first text ready to type over, and Enter writes it", () => {
  focusWhenInserted("SectionHeader");
  open(HEADER, { arguments: [text("title", "Title")] });
  const title = field("Value title");
  expect(document.activeElement).toBe(title);
  expect([title.selectionStart, title.selectionEnd]).toEqual([0, 5]);
  expect(screen.getByText("Used in 3 places · 1 on this screen")).toBeTruthy();
  fireEvent.change(title, { target: { value: "Popular" } });
  fireEvent.keyDown(title, { key: "Enter" });
  expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setComponentValue", widgetId: "w", name: "title", value: { kind: "string", value: "Popular" } } });
});

it("a component that was only clicked leaves the keyboard alone, and a refused insert is forgotten", () => {
  open(HEADER, { arguments: [text("title", "Title")] });
  expect(document.activeElement).toBe(document.body);
  cleanup();
  act(() => useEditor.setState({ busy: true }));
  focusWhenInserted("SectionHeader");
  act(() => useEditor.setState({ busy: false, status: { tone: "error", text: "no" } }));
  open(HEADER, { arguments: [text("title", "Title")] });
  expect(document.activeElement).toBe(document.body);
});

it("a component built several times by one place shows its code first", () => {
  open({ ...HEADER, repeatCount: 4 }, { arguments: [text("title", "Title")] });
  fireEvent.change(field("Value title"), { target: { value: "New" } });
  const button = screen.getByRole("button", { name: /^Review code/ });
  expect(button.title).toContain("all 4 widgets");
  fireEvent.click(button);
  expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: expect.objectContaining({ type: "setComponentValue" }) });
});
