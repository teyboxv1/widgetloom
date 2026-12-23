import type { SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { useDrafts } from "./drafts";
import { Inspector } from "./Inspector";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

beforeEach(() => useDrafts.setState({ owners: {}, request: undefined, refused: undefined }, true));

/** The host's answer to the last Apply: written, so its draft is done. */
const answer = () =>
  act(() => useEditor.getState().receive({ kind: "applied", action: "apply", label: "", result: { ok: true, edits: [] } as never }));

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "C:/w/lib/main.dart", line: 3, column: 5 },
  ...r,
});

/** Selects [record] with a resolved source inspection holding [properties]. */
function show(record: WidgetRecord, properties: SourceProperty[]) {
  const parent = rec({ runtimeId: "parent", widgetType: "Column", children: [record.runtimeId] });
  useEditor.setState({
    busy: false,
    preview: undefined,
    history: { entries: [], cursor: 0 },
    records: { parent, [record.runtimeId]: { ...record, parentRuntimeId: "parent" } },
    selection: { runtimeId: record.runtimeId, properties: [], size: { width: 100, height: 40 }, textDirection: "ltr" },
    sourcePhase: "resolved",
    sourceSeq: 1,
    sourceFloor: 0,
    sourceInfo: {
      kind: "sourceInfo", seq: 1, runtimeId: record.runtimeId, ok: true, file: "a.dart", sourceSha256: "abc", elapsedMs: 2, status: "resolved",
      target: { widgetType: record.widgetType, libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 3, column: 5, constContext: false },
      operations: record.supportedOperations,
      unavailable: [],
      properties,
    },
  });
  render(<Inspector />);
}

const applied = () => vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation").map(([m]) => m);

describe("5E.4 inspector sections", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  it("Flexible: flex and fit go out as one setFlex", () => {
    show(rec({ runtimeId: "f", widgetType: "Flexible", supportedOperations: ["setFlex"] }), [
      { name: "flex", state: "absent", present: false, editableBy: "setFlex" },
      { name: "fit", state: "absent", present: false, editableBy: "setFlex" },
    ]);
    fireEvent.change(screen.getByRole("textbox", { name: "Flex" }), { target: { value: "3" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Fit" }), { target: { value: "tight" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply flex 3, fit tight" }));
    expect(applied()).toEqual([{ kind: "applyOperation", operation: { type: "setFlex", widgetId: "f", flex: 3, fit: "tight" } }]);
  });

  it("Expanded: no fit control, and a non-integer flex is not offered", () => {
    show(rec({ runtimeId: "e", widgetType: "Expanded", supportedOperations: ["setFlex"] }), [
      { name: "flex", state: "literal", present: true, number: 2, text: "2", editableBy: "setFlex" },
    ]);
    expect(screen.queryByRole("combobox", { name: "Fit" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Flex" }), { target: { value: "1.5" } });
    expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
    expect(screen.getByText(/whole number/)).toBeTruthy();
  });

  it("a variable flex stays read-only", () => {
    show(rec({ runtimeId: "e", widgetType: "Expanded", supportedOperations: ["setFlex"] }), [
      { name: "flex", state: "variable", present: true, text: "weight" },
    ]);
    expect(screen.queryByRole("textbox", { name: "Flex" })).toBeNull();
    expect(screen.getByText("weight")).toBeTruthy();
  });

  it("Row gap writes setSpacing", () => {
    show(rec({ runtimeId: "r", widgetType: "Row", supportedOperations: ["setSpacing"] }), [
      { name: "spacing", state: "literal", present: true, number: 8, text: "8", editableBy: "setSpacing" },
    ]);
    fireEvent.change(screen.getByRole("textbox", { name: "Between (horizontal)" }), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply gap 12" }));
    expect(applied()).toEqual([{ kind: "applyOperation", operation: { type: "setSpacing", widgetId: "r", value: 12 } }]);
  });

  it("an SDK without Row.spacing shows why, with no control", () => {
    show(rec({ runtimeId: "r", widgetType: "Row", supportedOperations: ["setSpacing"] }), [
      { name: "spacing", state: "unsupported", present: false, reason: "This Flutter SDK's Row has no spacing parameter (added in Flutter 3.27)." },
    ]);
    expect(screen.queryByRole("textbox", { name: /Between/ })).toBeNull();
  });

  it("the alignment grid writes one of the nine constants", () => {
    show(rec({ runtimeId: "a", widgetType: "Align", supportedOperations: ["setAlignment2D"] }), [
      { name: "alignment", state: "absent", present: false, editableBy: "setAlignment2D", reason: "Not written. Align defaults to Alignment.center." },
    ]);
    expect(screen.getByRole("radio", { name: "center" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "bottomRight" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply alignment bottomRight" }));
    expect(applied()).toEqual([{ kind: "applyOperation", operation: { type: "setAlignment2D", widgetId: "a", value: "bottomRight" } }]);
  });

  it("a directional alignment is labelled start/end and still sends the grid value", () => {
    show(rec({ runtimeId: "a", widgetType: "Align", supportedOperations: ["setAlignment2D"] }), [
      { name: "alignment", state: "literal", present: true, enumValue: "topStart", directional: true, text: "AlignmentDirectional.topStart", editableBy: "setAlignment2D" },
    ]);
    expect(screen.getByRole("radio", { name: "topStart" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "topEnd" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply alignment topRight" }));
    expect(applied()).toEqual([{ kind: "applyOperation", operation: { type: "setAlignment2D", widgetId: "a", value: "topRight" } }]);
  });

  it("Alignment(x, y) is shown, not editable", () => {
    show(rec({ runtimeId: "a", widgetType: "Align", supportedOperations: ["setAlignment2D"] }), [
      { name: "alignment", state: "expression", present: true, text: "Alignment(0.2, 0)" },
    ]);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByText("Alignment(0.2, 0)")).toBeTruthy();
  });

  it("Container margin is a ring of the spacing box model and writes setMargin", () => {
    show(rec({ runtimeId: "c", widgetType: "Container", supportedOperations: ["setMargin"] }), [
      { name: "margin", state: "absent", present: false, editableBy: "setMargin" },
    ]);
    fireEvent.change(screen.getByRole("textbox", { name: "Margin all sides" }), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Margin" }));
    expect(applied()).toEqual([{ kind: "applyOperation", operation: { type: "setMargin", widgetId: "c", value: { left: 8, top: 8, right: 8, bottom: 8 } } }]);
  });
});

describe("5E.5 spacing box model", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  const container = rec({ runtimeId: "c", widgetType: "Container", supportedOperations: ["setPadding", "setMargin"] });
  const edges = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const literal = (name: string, e: ReturnType<typeof edges>, op: string): SourceProperty => ({
    name, state: "literal", present: true, edges: e, directional: false, text: "…", editableBy: op,
  });

  it("padding and margin are their own sections, each with its own operation", () => {
    show(container, [literal("margin", edges(4, 4, 4, 4), "setMargin"), literal("padding", edges(8, 8, 8, 8), "setPadding")]);
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings.indexOf("Padding")).toBeGreaterThan(-1);
    expect(headings.indexOf("Margin")).toBe(headings.indexOf("Padding") + 1);
    fireEvent.change(screen.getByRole("textbox", { name: "Margin all sides" }), { target: { value: "6" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Padding all sides" }), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply all" }));
    const sent = vi.mocked(send).mock.calls.at(-1)?.[0];
    expect(sent?.kind === "applyOperations" && sent.operations).toHaveLength(2);
    expect(sent?.kind === "applyOperations" && sent.operations).toEqual(
      expect.arrayContaining([
        { type: "setPadding", widgetId: "c", value: edges(10, 10, 10, 10) },
        { type: "setMargin", widgetId: "c", value: edges(6, 6, 6, 6) },
      ]),
    );
  });

  it("a non-uniform source opens unlinked with four side fields; linking copies the start side", () => {
    show(container, [literal("padding", edges(16, 8, 16, 8), "setPadding")]);
    const link = screen.getByRole("button", { name: "Link padding sides" });
    expect(link.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("textbox", { name: "Padding all sides" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Padding top" }) as HTMLInputElement).value).toBe("8");
    fireEvent.change(screen.getByRole("textbox", { name: "Padding right" }), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Padding" }));
    expect(applied().at(-1)).toEqual({ kind: "applyOperation", operation: { type: "setPadding", widgetId: "c", value: edges(16, 8, 20, 8) } });
    answer();

    fireEvent.click(link);
    expect(link.getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("textbox", { name: "Padding all sides" }) as HTMLInputElement).value).toBe("16");
    fireEvent.change(screen.getByRole("textbox", { name: "Padding all sides" }), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Padding" }));
    expect(applied()).toHaveLength(2);
    expect(applied().at(-1)).toEqual({ kind: "applyOperation", operation: { type: "setPadding", widgetId: "c", value: edges(12, 12, 12, 12) } });
  });

  it("unlinking a uniform value keeps it on every side", () => {
    show(container, [literal("padding", edges(8, 8, 8, 8), "setPadding")]);
    fireEvent.click(screen.getByRole("button", { name: "Link padding sides" }));
    for (const side of ["top", "left", "right", "bottom"]) {
      expect((screen.getByRole("textbox", { name: `Padding ${side}` }) as HTMLInputElement).value).toBe("8");
    }
    expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
  });

  it("a read-only margin ring still frames an editable padding ring", () => {
    show(container, [
      { name: "margin", state: "variable", present: true, text: "cardMargin" },
      literal("padding", edges(8, 8, 8, 8), "setPadding"),
    ]);
    expect(screen.getByText("cardMargin")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Margin/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Link margin sides" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Padding all sides" })).toBeTruthy();
  });

  it("a ring the engine marked unavailable is left out", () => {
    show(container, [literal("margin", edges(4, 4, 4, 4), "setMargin"), literal("padding", edges(8, 8, 8, 8), "setPadding")]);
    cleanup();
    const info = useEditor.getState().sourceInfo;
    if (!info?.ok) throw new Error("expected sourceInfo");
    useEditor.setState({ sourceInfo: { ...info, unavailable: [{ operation: "setMargin", reason: "const context" }] } });
    render(<Inspector />);
    expect(screen.queryByRole("heading", { name: "Margin" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Padding all sides" })).toBeTruthy();
  });
});
