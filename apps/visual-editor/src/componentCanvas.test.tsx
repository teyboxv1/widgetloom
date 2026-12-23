/** Phase 7 S5: the component canvas on `@Preview` (protocol helpers, guards, store, inspector, cells). */
import {
  CANVAS_MARGIN,
  CELL_LABEL,
  GROUP_HEADER,
  cellFactsFromProperties,
  cellOf,
  layoutComponentCanvas,
  parsePreviewerLine,
  parseWebviewToHost,
  previewNameFromDescription,
  type PreviewInfo,
  type PreviewParameter,
  type WidgetRecord,
} from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CellsLayer } from "./canvas/CellsLayer";
import { Canvas, componentStatusText } from "./components/Canvas";
import { useDrafts } from "./inspector/drafts";
import { Inspector } from "./inspector/Inspector";
import { StudioHeader, suggestedVariantName } from "./components/StudioHeader";
import { useStudioScope } from "./state/studio";
import { argumentDraftOf, optionsDraftOf, previewOptionsChange, previewValueOf, toggleParameters } from "./inspector/PreviewSection";
import { useEditor } from "./store";
import { send } from "./vscode";

vi.mock("./vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  ...r,
});

const line = (...items: object[]) => JSON.stringify(items);

describe("previewer output", () => {
  it("reads the URL, the debug service and readiness", () => {
    expect(parsePreviewerLine(line({ event: "widget_preview.started", params: { url: "http://localhost:65337" } }))).toEqual([
      { type: "started", url: "http://localhost:65337" },
    ]);
    const ws = parsePreviewerLine(
      line({ event: "widget_preview.logMessage", params: { level: "status", message: "Debug service listening on ws://127.0.0.1:65342/abc=/ws" } }),
    );
    expect(ws[0]).toEqual({ type: "vmService", wsUri: "ws://127.0.0.1:65342/abc=/ws" });
    const done = parsePreviewerLine(line({ event: "widget_preview.logMessage", params: { level: "status", message: "Done loading previews." } }));
    expect(done.map((e) => e.type)).toEqual(["done", "log"]);
  });

  it("detects the LSP startup race, ignores traces and non-JSON lines", () => {
    const race = parsePreviewerLine(
      line({ event: "widget_preview.logMessage", params: { level: "error", message: "Unknown method Lsp.dart/workspace/getFlutterWidgetPreviews" } }),
    );
    expect(race[0]).toEqual({ type: "lspRace" });
    const trace = parsePreviewerLine(
      line({ event: "widget_preview.logMessage", params: { level: "trace", message: "Debug service listening on ws://127.0.0.1:1/x/ws" } }),
    );
    expect(trace.map((e) => e.type)).toEqual(["log"]);
    expect(parsePreviewerLine("Resolving dependencies...")).toEqual([]);
    expect(parsePreviewerLine("[not json")).toEqual([]);
  });
});

/** Two cells in one group, the second with a Text inside a Padding; one cell in another group. */
function previewTree() {
  const records: Record<string, WidgetRecord> = {
    root: rec({ runtimeId: "root", widgetType: "WidgetPreviewScaffold", children: ["c1", "c2", "c3"] }),
    c1: rec({ runtimeId: "c1", widgetType: "PreviewWidget", parentRuntimeId: "root", children: ["r1"], description: '@Preview(name: "Macchiato")' }),
    r1: rec({ runtimeId: "r1", widgetType: "DrinkCard", parentRuntimeId: "c1" }),
    c2: rec({ runtimeId: "c2", widgetType: "PreviewWidget", parentRuntimeId: "root", children: ["r2"], description: '@Preview(name: "Cold brew")' }),
    r2: rec({ runtimeId: "r2", widgetType: "DrinkCard", parentRuntimeId: "c2", children: ["p2"] }),
    p2: rec({ runtimeId: "p2", widgetType: "Padding", parentRuntimeId: "r2", children: ["t2"] }),
    t2: rec({ runtimeId: "t2", widgetType: "Text", parentRuntimeId: "p2" }),
    c3: rec({ runtimeId: "c3", widgetType: "PreviewWidget", parentRuntimeId: "root", children: ["r3"], description: "@Preview()" }),
    r3: rec({ runtimeId: "r3", widgetType: "Tag", parentRuntimeId: "c3" }),
  };
  const rects = {
    r1: { box: [500, 130, 380, 110], visible: [500, 130, 380, 110] },
    r2: { box: [1000, 130, 380, 110], visible: [1000, 130, 380, 110] },
    t2: { box: [1100, 150, 100, 20], visible: [1100, 150, 400, 20] },
    r3: { box: [40, 400, 120, 40], visible: [40, 400, 120, 40] },
  } as const;
  return { records, rects: rects as unknown as Record<string, { box: [number, number, number, number]; visible: [number, number, number, number] }> };
}

describe("cells", () => {
  it("finds the cell of a widget and the preview name", () => {
    const { records } = previewTree();
    expect(cellOf(records, "t2")?.runtimeId).toBe("c2");
    expect(cellOf(records, "c1")?.runtimeId).toBe("c1");
    expect(cellOf(records, "root")).toBeUndefined();
    expect(previewNameFromDescription('@Preview(name: "Say \\"hi\\"")')).toBe('Say "hi"');
    expect(previewNameFromDescription("@Preview()")).toBeUndefined();
  });

  it("reads cell facts from the previewer's properties, skipping null", () => {
    expect(
      cellFactsFromProperties([
        { name: "name", value: "Macchiato" },
        { name: "group", value: "DrinkCard" },
        { name: "size", value: "Size(380.0, 110.0)" },
        { name: "brightness", value: "null" },
        { name: "other", value: "x" },
      ]),
    ).toEqual({ name: "Macchiato", group: "DrinkCard", size: "Size(380.0, 110.0)" });
  });

  it("lays cells out by group and moves the rects inside them", () => {
    const { records, rects } = previewTree();
    const facts = { c1: { group: "DrinkCard" }, c2: { group: "DrinkCard", brightness: "Brightness.dark" }, c3: {} };
    const out = layoutComponentCanvas(records, ["root"], rects, facts);
    expect(out.groups).toEqual([
      { name: "DrinkCard", top: CANVAS_MARGIN },
      { name: "Default", top: expect.any(Number) },
    ]);
    const [a, b, c] = out.cells;
    expect(a).toMatchObject({ id: "c1", rootId: "r1", name: "Macchiato", group: "DrinkCard" });
    expect(a.rect).toEqual([CANVAS_MARGIN, CANVAS_MARGIN + GROUP_HEADER + CELL_LABEL, 380, 110]);
    // Same row, after a gap.
    expect(b.rect[1]).toBe(a.rect[1]);
    expect(b.rect[0]).toBeGreaterThan(a.rect[0] + 380);
    expect(b.brightness).toBe("Brightness.dark");
    // Unnamed preview: the widget type.
    expect(c).toMatchObject({ name: "Tag", group: "Default" });
    expect(c.rect[1]).toBeGreaterThan(a.rect[1] + 110);
    // The Text keeps its offset inside the card; its visible rect is cut to the cell.
    const t = out.rects.t2;
    expect(t.box).toEqual([b.rect[0] + 100, b.rect[1] + 20, 100, 20]);
    expect(t.visible[0] + t.visible[2]).toBe(b.rect[0] + 380);
    // So does the part it paints.
    const painted = layoutComponentCanvas(records, ["root"], { ...rects, t2: { ...rects.t2, fills: [1110, 155, 80, 10] }, r2: { ...rects.r2, fills: true } }, facts).rects;
    expect(painted.t2.fills).toEqual([b.rect[0] + 110, b.rect[1] + 25, 80, 10]);
    expect(painted.r2.fills).toBe(true);
    // The cell record covers its picture, so a click on it selects inside the cell.
    expect(out.rects.c2.box).toEqual(b.rect);
    expect(out.surface.w).toBeGreaterThanOrEqual(b.rect[0] + 380);
    expect(out.surface.h).toBeGreaterThanOrEqual(c.rect[1] + 40);
  });

  it("leaves out cells with no rect yet (offscreen in the previewer)", () => {
    const { records, rects } = previewTree();
    delete rects.r3;
    const out = layoutComponentCanvas(records, ["root"], rects, {});
    expect(out.cells.map((c) => c.id)).toEqual(["c1", "c2"]);
  });
});

describe("preview operations are validated", () => {
  const op = (operation: object) => parseWebviewToHost({ kind: "applyOperation", operation });
  it("accepts the four preview operations", () => {
    for (const good of [
      { type: "addPreviewVariant", widgetId: "inspector-1" },
      { type: "addPreviewVariant", widgetId: "inspector-1", name: "Dark" },
      { type: "addPreviewToggle", widgetId: "inspector-1", parameter: "selected" },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "label", value: { kind: "string", value: "Hi" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "count", value: { kind: "number", value: 3 } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "tint", value: { kind: "color", value: "#FFC67C4E" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "kind", value: { kind: "enum", value: "TagKind.hot" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "icon", value: { kind: "icon", value: "Icons.star" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "note", value: { kind: "absent" } },
      { type: "setPreviewOptions", widgetId: "inspector-1", size: { width: 380, height: 110 }, brightness: "dark" },
      { type: "setPreviewOptions", widgetId: "inspector-1", size: null, textScaleFactor: 1.5 },
    ]) {
      expect(op(good).ok, JSON.stringify(good)).toBe(true);
    }
    expect(parseWebviewToHost({ kind: "command", command: "openComponentCanvas" }).ok).toBe(true);
    expect(parseWebviewToHost({ kind: "command", command: "closeComponentCanvas" }).ok).toBe(true);
  });

  it("refuses malformed ones", () => {
    for (const bad of [
      { type: "addPreviewToggle", widgetId: "inspector-1", parameter: "not an identifier" },
      { type: "addPreviewToggle", widgetId: "inspector-1" },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "label", value: { kind: "string" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "tint", value: { kind: "color", value: "red" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "kind", value: { kind: "enum", value: "hot" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "icon", value: { kind: "icon", value: "star()" } },
      { type: "setPreviewArgument", widgetId: "inspector-1", name: "x", value: { kind: "code", value: "foo()" } },
      { type: "setPreviewOptions", widgetId: "inspector-1" },
      { type: "setPreviewOptions", widgetId: "inspector-1", size: { width: -1, height: 10 } },
      { type: "setPreviewOptions", widgetId: "inspector-1", brightness: "dim" },
      { type: "addPreviewVariant", widgetId: "inspector-1", file: "C:/evil.dart" },
    ]) {
      expect(op(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

const info: Extract<PreviewInfo, { ok: true }> = {
  ok: true,
  file: "C:/w/lib/widgets/tag.previews.dart",
  sourceSha256: "s1",
  functionName: "tagDefault",
  widgetType: "Tag",
  annotation: { line: 5, column: 1, name: "Default", group: "Tag", size: { width: 200, height: 60 }, hasTheme: true, hasWrapper: false },
  root: { line: 6, column: 24 },
  parameters: [
    { name: "label", type: "String", required: true, named: true, nullable: false, kind: "string", argument: { text: "'Hot'", kind: "string", value: "Hot" }, editable: true },
    { name: "selected", type: "bool", required: false, named: true, nullable: false, defaultValue: "false", kind: "bool", editable: true },
    {
      name: "kind",
      type: "TagKind",
      required: false,
      named: true,
      nullable: false,
      defaultValue: "TagKind.plain",
      kind: "enum",
      options: ["TagKind.plain", "TagKind.hot"],
      editable: true,
    },
    { name: "count", type: "int", required: false, named: true, nullable: true, kind: "number", editable: true },
    { name: "onTap", type: "VoidCallback?", required: false, named: true, nullable: true, argument: { text: "() {}" }, editable: false, reason: "Edited in code." },
  ],
};

describe("preview drafts", () => {
  it("cell properties: only what changed, size as a pair, empty clears", () => {
    const a = info.annotation;
    const d = optionsDraftOf(a);
    expect(d).toEqual({ name: "Default", width: "200", height: "60", brightness: "", textScale: "" });
    expect(previewOptionsChange(a, d)).toBeUndefined();
    expect(previewOptionsChange(a, { ...d, width: "240" })).toEqual({ size: { width: 240, height: 60 } });
    expect(previewOptionsChange(a, { ...d, width: "", height: "" })).toEqual({ size: null });
    expect(previewOptionsChange(a, { ...d, width: "" })).toBeUndefined();
    expect(previewOptionsChange(a, { ...d, brightness: "dark", textScale: "1.5" })).toEqual({ brightness: "dark", textScaleFactor: 1.5 });
    expect(previewOptionsChange(a, { ...d, textScale: "abc" })).toBeUndefined();
    expect(previewOptionsChange(a, { ...d, name: "Hot tag" })).toEqual({ name: "Hot tag" });
  });

  it("arguments: typed values by kind, unset removes, invalid drafts write nothing", () => {
    const [label, selected, kind, count] = info.parameters as PreviewParameter[];
    expect(argumentDraftOf(label)).toBe("Hot");
    expect(argumentDraftOf(selected)).toBe("");
    expect(previewValueOf(label, "Cold")).toEqual({ kind: "string", value: "Cold" });
    expect(previewValueOf(label, "")).toBeUndefined(); // required
    expect(previewValueOf(selected, "true")).toEqual({ kind: "bool", value: true });
    expect(previewValueOf(selected, "")).toEqual({ kind: "absent" });
    expect(previewValueOf(kind, "TagKind.hot")).toEqual({ kind: "enum", value: "TagKind.hot" });
    expect(previewValueOf(kind, "TagKind.cold")).toBeUndefined();
    expect(previewValueOf(count, "3")).toEqual({ kind: "number", value: 3 });
    expect(previewValueOf(count, "2.5")).toBeUndefined(); // int
    expect(previewValueOf(count, "null")).toEqual({ kind: "null" });
    expect(previewValueOf({ ...label, kind: "color" }, "#c67c4e")).toEqual({ kind: "color", value: "#C67C4E" });
    expect(previewValueOf({ ...label, kind: "icon" }, "Icons.star")).toEqual({ kind: "icon", value: "Icons.star" });
    expect(toggleParameters(info).map((p) => p.name)).toEqual(["selected"]);
  });
});

const cellRecords = () => {
  const { records } = previewTree();
  return records;
};

function selectInCell(runtimeId = "t2") {
  useEditor.setState({
    busy: false,
    preview: undefined,
    previewBeforeApply: false,
    history: { entries: [], cursor: 0 },
    records: cellRecords(),
    selection: { runtimeId, properties: [], size: { width: 100, height: 20 }, textDirection: "ltr" },
    sourceInfo: undefined,
    sourcePhase: "loading",
    components: { open: true, status: "ready", cells: [], groups: [], surface: { w: 800, h: 400 } },
    previewInfo: undefined,
  });
}

describe("store", () => {
  beforeEach(() => vi.mocked(send).mockClear());

  it("switching canvases drops the other canvas's picture and selection", () => {
    useEditor.setState({
      components: { open: false, status: "off", cells: [], groups: [], surface: { w: 0, h: 0 } },
      frame: { frameId: 1, pngBase64: "x", logicalWidth: 400, logicalHeight: 800 } as never,
      selection: { runtimeId: "a", properties: [], textDirection: "ltr" } as never,
    });
    useEditor.getState().receive({ kind: "componentCanvas", state: { open: true, status: "starting", detail: "Building…", cells: [], groups: [], surface: { w: 0, h: 0 } } });
    expect(useEditor.getState().frame).toBeUndefined();
    expect(useEditor.getState().selection).toBeUndefined();
    expect(useEditor.getState().components.detail).toBe("Building…");
    // Progress while open keeps everything else.
    useEditor.setState({ selection: { runtimeId: "b", properties: [], textDirection: "ltr" } as never });
    useEditor.getState().receive({ kind: "componentCanvas", state: { open: true, status: "ready", cells: [], groups: [], surface: { w: 10, h: 10 } } });
    expect(useEditor.getState().selection?.runtimeId).toBe("b");
  });

  it("preview info is kept only for the current selection", () => {
    selectInCell("t2");
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "r1", cellId: "c1", info });
    expect(useEditor.getState().previewInfo).toBeUndefined();
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    expect(useEditor.getState().previewInfo?.cellId).toBe("c2");
    useEditor.getState().clearSelection();
    expect(useEditor.getState().previewInfo).toBeUndefined();
  });
});

describe("preview inspector", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    useDrafts.setState({ owners: {}, request: undefined, refused: undefined }, true);
  });
  afterEach(cleanup);

  it("adds a variant and a toggle for bool parameters", () => {
    selectInCell("t2");
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    render(
      <>
        <StudioHeader />
        <Inspector />
      </>,
    );
    expect(screen.getByText(/tagDefault\(\) · Tag/)).toBeTruthy();
    // The header names the component and its variants; the inspector edits preview values by default.
    expect(screen.getByRole("radio", { name: "Preview values" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Add toggle: selected" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "addPreviewToggle", widgetId: "t2", parameter: "selected" } });
  });

  it("asks for the new preview's name, suggests a free one and closes once it is there", () => {
    selectInCell("t2");
    const cell = (id: string, name: string) => ({ id, rootId: id, name, group: "Drinks", rect: [0, 0, 10, 10] }) as never;
    useEditor.setState((s) => ({ components: { ...s.components, cells: [cell("c1", "Macchiato"), cell("c2", "Cold brew")] } }));
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    render(<StudioHeader />);
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Add variant" }));
    const name = () => screen.getByRole("textbox", { name: "Name of the new preview" }) as HTMLInputElement;
    const add = () => screen.getByRole("button", { name: "Add" }) as HTMLButtonElement;
    open();
    expect([name().value, document.activeElement]).toEqual(["Cold brew 2", name()]);
    expect(send).not.toHaveBeenCalled();
    for (const [bad, message] of [["  ", "Type a name."], ["Macchiato", "Another preview has this name."], ["x".repeat(201), /at most 200/], ["Only $5", /\$ or \\ in the name/], ["It's", /in the name/], ["a\\b", /\$ or \\ in the name/]] as const) {
      fireEvent.change(name(), { target: { value: bad } });
      expect(screen.getByText(message)).toBeTruthy();
      expect(add().disabled).toBe(true);
    }
    fireEvent.keyDown(name(), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Name of the new preview" })).toBeNull();
    open();
    fireEvent.change(name(), { target: { value: ` Say "5" ` } });
    fireEvent.click(add());
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "addPreviewVariant", widgetId: "t2", name: `Say "5"` } });
    // Until it is written the name stays, in case it is refused.
    expect(name().value).toBe(` Say "5" `);
    const { components } = useEditor.getState();
    act(() => useEditor.setState({ busy: false, components: { ...components, cells: [...components.cells, { ...components.cells[1], id: "c9", name: `Say "5"` }] } }));
    expect(screen.queryByRole("textbox", { name: "Name of the new preview" })).toBeNull();
    expect(suggestedVariantName("Card 2", ["Card", "Card 2", "Card 3"])).toBe("Card 4");
  });

  it("offers the project's objects for a parameter such as drink, and names the library when two are alike", () => {
    const drink: PreviewParameter = {
      name: "drink", type: "Drink", required: true, named: true, nullable: false, kind: "object", editable: true,
      argument: { text: "drinks[0]", kind: "object" } as never,
      samples: [
        { code: "drinks[0]", label: "Espresso", library: "package:brew/data/menu.dart" },
        { code: "drinks[1]", label: "Latte", library: "package:brew/data/menu.dart" },
        { code: "special", label: "special", library: "package:brew/a.dart" },
        { code: "special", label: "special", library: "package:brew/b.dart" },
      ],
    };
    selectInCell("t2");
    useEditor.setState({ busy: false, preview: undefined });
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info: { ...info, parameters: [drink] } });
    render(<Inspector />);
    const choice = screen.getByRole("combobox", { name: "Argument drink" }) as HTMLSelectElement;
    expect([...choice.options].map((o) => o.textContent)).toEqual(["Espresso · drinks[0]", "Latte · drinks[1]", "special (a.dart)", "special (b.dart)"]);
    fireEvent.change(choice, { target: { value: "special (b.dart)" } });
    fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
    expect(send).toHaveBeenLastCalledWith({
      kind: "applyOperation",
      operation: { type: "setPreviewArgument", widgetId: "t2", name: "drink", value: { kind: "object", value: "special", library: "package:brew/b.dart" } },
    });
  });

  it("edits cell properties and arguments as drafts applied from the pending bar", () => {
    selectInCell("t2");
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    render(<Inspector />);
    fireEvent.change(screen.getByRole("combobox", { name: "Cell brightness" }), { target: { value: "dark" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Argument label" }), { target: { value: "Cold" } });
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apply all" }));
    expect(send).toHaveBeenLastCalledWith({
      kind: "applyOperations",
      operations: [
        { type: "setPreviewOptions", widgetId: "t2", brightness: "dark" },
        { type: "setPreviewArgument", widgetId: "t2", name: "label", value: { kind: "string", value: "Cold" } },
      ],
    });
    // Parameters edited in code stay read-only.
    expect(screen.queryByRole("textbox", { name: "Argument onTap" })).toBeNull();
    expect(screen.getByText("() {}")).toBeTruthy();
  });

  it("explains what a cell can't take, holds a size with one side, and applies with Enter", () => {
    selectInCell("t2");
    useEditor.setState({ busy: false, preview: undefined });
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    render(<Inspector />);
    const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
    const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
    const enter = (name: string) => fireEvent.keyDown(field(name), { key: "Enter" });
    for (const [name, bad, message] of [
      ["Cell name", " ", /needs a name/],
      ["Cell name", "x".repeat(201), /at most 200 characters/],
      ["Cell width", "0", /number above 0\./],
      ["Text scale factor", "11", /above 0, up to 10/],
      ["Argument count", "1.5", /whole number/],
      ["Argument count", "2000000000", /from -1000000000 to 1000000000/],
      ["Argument label", "", /required/],
      ["Argument label", "null", /can't be null/],
    ] as const) {
      const before = field(name).value;
      type(name, bad);
      expect(document.getElementById(field(name).getAttribute("aria-describedby")!)?.textContent).toMatch(message);
      enter(name);
      fireEvent.keyDown(field(name), { key: "Escape" });
      expect(field(name).value).toBe(before);
    }
    type("Cell height", "");
    expect(screen.getByText(/needs both a width and a height/)).toBeTruthy();
    enter("Cell height");
    expect(send).not.toHaveBeenCalled();
    type("Cell width", "");
    enter("Cell width");
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setPreviewOptions", widgetId: "t2", size: null } });
  });

  it("applies preview operations directly even on a shared widget (the preview function is not shared)", () => {
    selectInCell("t2");
    const records = useEditor.getState().records;
    useEditor.setState({ records: { ...records, t2: { ...records.t2, editKind: "repeated", repeatCount: 2 } } });
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    render(<StudioHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Add variant" }));
    fireEvent.submit(screen.getByRole("form", { name: "Add variant" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "addPreviewVariant", widgetId: "t2", name: "Default 2" } });
  });

  it("the Component scope shows the component's own sections instead of preview values", () => {
    selectInCell("t2");
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    render(<Inspector />);
    fireEvent.click(screen.getByRole("radio", { name: "Component" }));
    expect(screen.queryByRole("combobox", { name: "Cell brightness" })).toBeNull();
    expect(screen.getByText(/component code/)).toBeTruthy();
    act(() => useStudioScope.getState().setScope("preview"));
    expect(screen.getByRole("combobox", { name: "Cell brightness" })).toBeTruthy();
  });

  it("is not shown on the main canvas", () => {
    selectInCell("t2");
    useEditor.getState().receive({ kind: "previewInfo", runtimeId: "t2", cellId: "c2", info });
    useEditor.setState({ components: { ...useEditor.getState().components, open: false } });
    render(<Inspector />);
    expect(screen.queryByRole("button", { name: "Add variant" })).toBeNull();
  });
});

describe("component canvas view", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  it("draws each cell's picture with its name, and group headings", () => {
    render(
      <CellsLayer
        scale={0.5}
        selectedCellId="c2"
        state={{
          open: true,
          status: "ready",
          groups: [{ name: "DrinkCard", top: 24 }],
          surface: { w: 900, h: 200 },
          cells: [
            { id: "c1", rootId: "r1", name: "Macchiato", group: "DrinkCard", rect: [24, 74, 380, 110], frameId: 1, pngBase64: "AAAA" },
            { id: "c2", rootId: "r2", name: "Cold brew", group: "DrinkCard", rect: [436, 74, 380, 110], frameId: 2, brightness: "Brightness.dark" },
          ],
        }}
      />,
    );
    expect(screen.getByText("DrinkCard")).toBeTruthy();
    const img = screen.getByAltText("Preview Macchiato") as HTMLImageElement;
    expect(img.style.left).toBe("12px");
    expect(img.style.width).toBe("190px");
    expect(screen.getByText("Cold brew")).toBeTruthy();
    expect(screen.getByText("dark")).toBeTruthy();
    expect(screen.getByText("No picture")).toBeTruthy();
  });

  it("shows progress, errors and the way back", () => {
    useEditor.setState({
      connection: { mode: "none" } as never,
      records: {},
      selection: undefined,
      frame: undefined,
      components: { open: true, status: "starting", detail: "Compiling the previewer…", cells: [], groups: [], surface: { w: 0, h: 0 } },
    });
    render(<Canvas />);
    expect(screen.getAllByText("Compiling the previewer…").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Back to main canvas" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "command", command: "closeComponentCanvas" });
    cleanup();
    useEditor.setState({ components: { open: true, status: "error", detail: "The widget previewer stopped (exit 1).", cells: [], groups: [], surface: { w: 0, h: 0 } } });
    render(<Canvas />);
    expect(screen.getByRole("alert").textContent).toContain("exit 1");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "command", command: "openComponentCanvas" });
  });

  it("status text counts the previews", () => {
    const base = { open: true as const, groups: [], surface: { w: 0, h: 0 } };
    expect(componentStatusText({ ...base, status: "ready", cells: [{} as never, {} as never] })).toBe("2 previews");
    expect(componentStatusText({ ...base, status: "ready", cells: [{} as never] })).toBe("1 preview");
    expect(componentStatusText({ ...base, status: "off", cells: [] })).toBe("");
  });
});
