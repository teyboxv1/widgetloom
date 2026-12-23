import type { WidgetProperty, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { useDrafts } from "./drafts";
import { canvasResize } from "./eligibility";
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
  source: { file: "C:/w/lib/screens/login_screen.dart", line: 30, column: 9 },
  ...r,
});

const column = rec({ runtimeId: "col", widgetType: "Column", children: ["pad"], supportedOperations: ["reorderChild", "insertWidget", "setAlignment"] });
const padding = rec({ runtimeId: "pad", widgetType: "Padding", parentRuntimeId: "col", children: ["btn"], supportedOperations: ["setPadding", "deleteWidget", "wrapWidget", "unwrapWidget"] });

function show(record: WidgetRecord, properties: WidgetProperty[], parent = column, extra: Record<string, unknown> = {}) {
  useEditor.setState({
    busy: false,
    preview: undefined,
    history: { entries: [], cursor: 0 },
    records: { [parent.runtimeId]: parent, [record.runtimeId]: record },
    selection: { runtimeId: record.runtimeId, properties, size: { width: 388, height: 68 }, textDirection: "ltr" },
    sourceInfo: undefined,
    sourceSeq: 0,
    sourceFloor: 0,
    sourcePhase: "loading",
    ...extra,
  });
  render(<Inspector />);
}

function resolvedPadding(runtimeId: string, edges = { left: 12, top: 12, right: 12, bottom: 12 }, directional = false) {
  return {
    sourcePhase: "resolved" as const,
    sourceSeq: 1,
    sourceFloor: 0,
    sourceInfo: {
      kind: "sourceInfo" as const,
      seq: 1,
      runtimeId,
      ok: true as const,
      file: "a.dart",
      sourceSha256: "abc",
      elapsedMs: 4,
      status: "resolved" as const,
      target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
      operations: ["setPadding"],
      unavailable: [],
      properties: [{
        name: "padding",
        state: "literal" as const,
        present: true,
        directional,
        edges,
        editableBy: "setPadding",
        reason: "EdgeInsets literal.",
      }],
    },
  };
}

const field = (name: string) => screen.getByRole("textbox", { name });
/** Uniform padding opens linked: one "All sides" field. */
const ALL = "Padding all sides";

describe("inspector", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  it("shows the runtime value while source editability is still being checked", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }]);
    expect(screen.getByText("Runtime 388 × 68")).toBeTruthy();
    expect(screen.getByText("EdgeInsets.all(12.0)")).toBeTruthy();
    expect(screen.getByText("checking")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Padding/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("does not offer editors when inspection fails or cannot be resolved", () => {
    const failed = {
      kind: "sourceInfo" as const,
      seq: 1,
      runtimeId: "pad",
      ok: false as const,
      file: "a.dart",
      status: "notFound" as const,
      elapsedMs: 1,
      error: { code: "fileNotFound", message: "no such file" },
    };
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, {
      sourcePhase: "failed",
      sourceSeq: 1,
      sourceInfo: failed,
    });
    expect(screen.getByText("The code could not be read, so the values can't be changed. Press Refresh to try again.")).toBeTruthy();
    expect(screen.getByText("EdgeInsets.all(12.0)")).toBeTruthy();
    expect(screen.queryByText("checking")).toBeNull();
    expect(screen.getByText("not known")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Padding/ })).toBeNull();

    cleanup();
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, {
      sourcePhase: "unresolved",
      sourceSeq: 2,
      sourceInfo: { ...failed, seq: 2, status: "noWidget", error: { code: "noWidgetAtLocation", message: "no widget here" } },
    });
    expect(screen.getByText("The code could not be read, so the values can't be changed. Press Refresh to try again.")).toBeTruthy();
    expect(screen.queryByText("checking")).toBeNull();
    expect(screen.queryByRole("textbox", { name: /^Padding/ })).toBeNull();
  });

  it("applies one padding change and sends nothing while the value is incomplete or being scrubbed", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, resolvedPadding("pad"));
    fireEvent.change(field(ALL), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Padding" }));
    expect(send).toHaveBeenCalledWith({
      kind: "applyOperation",
      operation: { type: "setPadding", widgetId: "pad", value: { left: 20, top: 20, right: 20, bottom: 20 } },
    });

    answer();
    cleanup();
    vi.mocked(send).mockClear();
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, resolvedPadding("pad"));
    const handle = screen.getByTitle("Drag to change padding all sides");
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 20 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 20 });
    expect((field(ALL) as HTMLInputElement).value).toBe("22");
    expect(send).not.toHaveBeenCalled();

    fireEvent.change(field(ALL), { target: { value: "" } });
    expect(screen.queryByRole("button", { name: "Apply Padding" })).toBeNull();
  });

  it("steps a number from the keyboard without writing source", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, resolvedPadding("pad"));
    fireEvent.keyDown(field(ALL), { key: "ArrowUp" });
    expect((field(ALL) as HTMLInputElement).value).toBe("13");
    expect(send).not.toHaveBeenCalled();
  });

  it("labels directional spacing as start and end", () => {
    show(padding, [{ name: "padding", value: "EdgeInsetsDirectional.all(8.0)" }], column, resolvedPadding("pad", { left: 8, top: 8, right: 8, bottom: 8 }, true));
    fireEvent.click(screen.getByRole("button", { name: "Link padding sides" }));
    expect(field("Padding start")).toBeTruthy();
    expect(field("Padding end")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Padding left" })).toBeNull();
    expect(screen.getByText("start/end")).toBeTruthy();
  });

  it("keeps an expression read-only", () => {
    show(padding, [{ name: "padding", value: "AppSpacing.page" }], column, {
      sourcePhase: "resolved",
      sourceSeq: 1,
      sourceFloor: 0,
      sourceInfo: {
        kind: "sourceInfo",
        seq: 1,
        runtimeId: "pad",
        ok: true,
        file: "a.dart",
        sourceSha256: "abc",
        elapsedMs: 4,
        status: "resolved",
        target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setPadding"],
        unavailable: [],
        properties: [{ name: "padding", state: "expression", present: true, text: "AppSpacing.page" }],
      },
    });
    expect(screen.queryByRole("textbox", { name: /^Padding/ })).toBeNull();
    expect(screen.getByText("AppSpacing.page")).toBeTruthy();
    expect(screen.getByText("from code").title).toMatch(/Worked out in the code/);
    expect(screen.queryByRole("button", { name: /Apply/ })).toBeNull();
  });

  it("a draft stays with its widget when the selection changes", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, resolvedPadding("pad"));
    fireEvent.change(field(ALL), { target: { value: "20" } });
    const other = rec({ source: { file: "C:/w/lib/screens/login_screen.dart", line: 40, column: 9 }, runtimeId: "pad2", widgetType: "Padding", parentRuntimeId: "col", supportedOperations: ["setPadding"] });
    act(() =>
      useEditor.setState({
        records: { col: { ...column, children: ["pad2"] }, pad2: other },
        selection: { runtimeId: "pad2", properties: [{ name: "padding", value: "EdgeInsets.all(4.0)" }], size: { width: 10, height: 10 }, textDirection: "ltr" as const },
        ...resolvedPadding("pad2", { left: 4, top: 4, right: 4, bottom: 4 }),
      }),
    );
    expect((field(ALL) as HTMLInputElement).value).toBe("4");
    expect(screen.queryByRole("button", { name: "Apply Padding" })).toBeNull();
  });

  it("preview asks for a diff and does not apply it", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }], column, resolvedPadding("pad"));
    fireEvent.change(field(ALL), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Review code" }));
    expect(send).toHaveBeenCalledWith({ kind: "previewOperation", operation: expect.objectContaining({ type: "setPadding" }) });
    expect(vi.mocked(send).mock.calls.some(([m]) => m.kind === "applyOperation")).toBe(false);
  });

  it("6A: a shared widget is editable, says so, and every edit of it is previewed first", () => {
    const card = rec({
      runtimeId: "card",
      widgetType: "Padding",
      parentRuntimeId: "col",
      editKind: "repeated",
      repeatCount: 3,
      supportedOperations: ["setPadding", "deleteWidget"],
    });
    const parent = { ...column, children: ["card", "pad"] };
    show(card, [{ name: "padding", value: "EdgeInsets.all(8.0)" }], parent, resolvedPadding("card"));
    expect(screen.getByText("3 copies").getAttribute("title")).toMatch(/changes all of them/);
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    fireEvent.change(field(ALL), { target: { value: "20" } });
    const apply = screen.getByRole("button", { name: /^Review code Padding/ });
    expect(apply.getAttribute("title")).toMatch(/Changes all 3 widgets/);
    fireEvent.click(apply);
    expect(send).toHaveBeenCalledWith({ kind: "previewOperation", operation: expect.objectContaining({ type: "setPadding", widgetId: "card" }) });
    expect(vi.mocked(send).mock.calls.some(([m]) => m.kind === "applyOperation")).toBe(false);
    // Reordering edits the parent's source, which is not shared: applied directly.
    vi.mocked(send).mockClear();
    act(() => useEditor.setState({ busy: false }));
    fireEvent.click(screen.getByRole("button", { name: "Discard 1 change" }));
    fireEvent.click(screen.getByRole("button", { name: "Move down" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply Move to 2" }));
    expect(send).toHaveBeenCalledWith({
      kind: "applyOperation",
      operation: { type: "reorderChild", parentWidgetId: "col", widgetId: "card", targetIndex: 1, anchor: { side: "after", widgetId: "pad" } },
    });
  });

  it("text gets typography, not spacing", () => {
    const text = rec({ runtimeId: "t", widgetType: "Text", supportedOperations: ["setTextStyle", "setColor", "deleteWidget"] });
    const parent = rec({ runtimeId: "col", widgetType: "Column", children: ["t"] });
    show(text, [{ name: "size", value: "16.0" }, { name: "weight", value: "FontWeight.w400" }], parent, {
      sourcePhase: "resolved",
      sourceSeq: 1,
      sourceFloor: 0,
      sourceInfo: {
        kind: "sourceInfo",
        seq: 1,
        runtimeId: "t",
        ok: true,
        file: "a.dart",
        sourceSha256: "abc",
        elapsedMs: 4,
        status: "resolved",
        target: { widgetType: "Text", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setTextStyle", "setColor"],
        unavailable: [],
        properties: [
          { name: "fontSize", state: "literal", present: true, number: 16, editableBy: "setTextStyle" },
          { name: "fontWeight", state: "literal", present: true, enumValue: "w400", text: "FontWeight.w400", editableBy: "setTextStyle" },
        ],
      },
    });
    expect(field("Size")).toHaveProperty("value", "16");
    expect(screen.queryByRole("textbox", { name: /^Padding/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("6B: a Text literal is edited in a text box at the top, and a variable stays read-only with the reason", () => {
    const text = rec({ runtimeId: "t", widgetType: "Text", supportedOperations: ["setText", "setTextStyle", "setColor", "deleteWidget"] });
    const parent = rec({ runtimeId: "col", widgetType: "Column", children: ["t"] });
    const info = (textProp: Record<string, unknown>) => ({
      kind: "sourceInfo" as const,
      seq: 1,
      runtimeId: "t",
      ok: true as const,
      file: "a.dart",
      sourceSha256: "abc",
      elapsedMs: 4,
      status: "resolved" as const,
      target: { widgetType: "Text", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
      operations: ["setText", "setTextStyle", "setColor"],
      unavailable: [],
      properties: [textProp as never],
    });
    show(text, [], parent);
    act(() => {
      useEditor.getState().receive(info({ name: "text", state: "literal", present: true, text: "Hello", editableBy: "setText" }));
    });
    const box = field("Text") as HTMLTextAreaElement;
    expect(box.value).toBe("Hello");
    expect(screen.getAllByRole("heading")[0]?.textContent).toBe("Content");
    expect(screen.queryByRole("button", { name: "Apply Text" })).toBeNull();
    fireEvent.change(box, { target: { value: "It's \"new\"" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Text" }));
    expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setText", widgetId: "t", value: "It's \"new\"" } });

    cleanup();
    vi.mocked(send).mockClear();
    show(text, [], parent);
    act(() => {
      useEditor.getState().receive(info({ name: "text", state: "variable", present: true, text: "l10n.title", reason: "The text comes from `l10n.title`, not a literal." }));
    });
    expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
    expect(screen.getByText(/^Comes from/).textContent).toContain("Comes from l10n.title");
    expect(send).not.toHaveBeenCalled();
  });

  it("6C: an Icon glyph is picked from the SDK list, and its size is one number", () => {
    const icon = rec({ runtimeId: "i", widgetType: "Icon", supportedOperations: ["setIcon", "setDimension", "setColor", "deleteWidget"] });
    const parent = rec({ runtimeId: "col", widgetType: "Column", children: ["i"] });
    show(icon, [], parent, { iconNames: ["coffee", "coffee_maker", "home", "local_cafe"] });
    act(() => {
      useEditor.getState().receive({
        kind: "sourceInfo",
        seq: 1,
        runtimeId: "i",
        ok: true,
        file: "a.dart",
        sourceSha256: "abc",
        elapsedMs: 4,
        status: "resolved",
        target: { widgetType: "Icon", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setIcon", "setDimension", "setColor"],
        unavailable: [],
        properties: [
          { name: "icon", state: "literal", present: true, text: "Icons.home", enumValue: "home", editableBy: "setIcon" },
          { name: "size", state: "absent", present: false, editableBy: "setDimension" },
        ],
      });
    });
    expect(screen.getByTestId("icon-glyph").textContent).toBe("Icons.home");
    expect(screen.queryByRole("textbox", { name: "Width" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Search icons" }), { target: { value: "cafe" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["local_cafe"]);
    fireEvent.click(screen.getByRole("option", { name: "local_cafe" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply Icon" }));
    expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setIcon", widgetId: "i", value: "local_cafe" } });
  });

  it("6D: a corner radius is one number; per-corner radii stay read-only", () => {
    const clip = rec({ runtimeId: "c", widgetType: "ClipRRect", supportedOperations: ["setRadius", "deleteWidget"] });
    const parent = rec({ runtimeId: "col", widgetType: "Column", children: ["c"] });
    const info = (radius: Record<string, unknown>) => ({
      kind: "sourceInfo" as const, seq: 1, runtimeId: "c", ok: true as const, file: "a.dart", sourceSha256: "abc", elapsedMs: 4, status: "resolved" as const,
      target: { widgetType: "ClipRRect", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
      operations: ["setRadius"], unavailable: [], properties: [{ name: "radius", ...radius } as never],
    });
    show(clip, [], parent);
    act(() => useEditor.getState().receive(info({ state: "literal", present: true, number: 18, text: "BorderRadius.circular(18)", editableBy: "setRadius" })));
    expect(field("Radius")).toHaveProperty("value", "18");
    fireEvent.change(field("Radius"), { target: { value: "24" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Corner radius" }));
    expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setRadius", widgetId: "c", value: 24 } });

    cleanup();
    vi.mocked(send).mockClear();
    show(clip, [], parent);
    act(() => useEditor.getState().receive(info({ state: "expression", present: true, text: "BorderRadius.vertical(top: Radius.circular(24))", reason: "sets corners separately" })));
    expect(screen.queryByRole("textbox", { name: "Radius" })).toBeNull();
    expect(screen.getByText("BorderRadius.vertical(top: Radius.circular(24))")).toBeTruthy();
  });

  describe("6E", () => {
    const resolved = (runtimeId: string, widgetType: string, operations: string[], properties: unknown[]) => ({
      kind: "sourceInfo" as const, seq: 1, runtimeId, ok: true as const, file: "a.dart", sourceSha256: "abc", elapsedMs: 4, status: "resolved" as const,
      target: { widgetType, libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
      operations, unavailable: [], properties: properties as never[],
    });
    const parentOf = (id: string) => rec({ runtimeId: "col", widgetType: "Column", children: [id] });

    it("Fill writes double.infinity, and a Fill width can become a number again", () => {
      const box = rec({ runtimeId: "s", widgetType: "SizedBox", supportedOperations: ["setDimension", "setSize"] });
      show(box, [], parentOf("s"));
      act(() => useEditor.getState().receive(resolved("s", "SizedBox", ["setDimension", "setSize"], [
        { name: "width", state: "literal", present: true, number: 120, text: "120", editableBy: "setDimension" },
        { name: "height", state: "absent", present: false, editableBy: "setDimension" },
      ])));
      fireEvent.click(within(screen.getByRole("radiogroup", { name: "Width mode" })).getByRole("radio", { name: "fill" }));
      fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "s", dimension: "width", value: "infinity" } });

      cleanup();
      vi.mocked(send).mockClear();
      show(box, [], parentOf("s"));
      act(() => useEditor.getState().receive(resolved("s", "SizedBox", ["setDimension", "setSize"], [
        { name: "width", state: "literal", present: true, enumValue: "infinity", text: "double.infinity", editableBy: "setDimension" },
        { name: "height", state: "absent", present: false, editableBy: "setDimension" },
      ])));
      const widthMode = screen.getByRole("radiogroup", { name: "Width mode" });
      expect(within(widthMode).getByRole("radio", { name: "fill" }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(within(widthMode).getByRole("radio", { name: "fixed" }));
      fireEvent.change(field("Width"), { target: { value: "200" } });
      fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "s", dimension: "width", value: 200 } });
    });

    describe("Fill in a Row (UX-003)", () => {
      const box = rec({ runtimeId: "s", widgetType: "Container", supportedOperations: ["setDimension", "setSize"] });
      const mode = (name: string) => within(screen.getByRole("radiogroup", { name: "Width mode" })).getByRole("radio", { name });
      const open = (extra: Record<string, unknown>, width: Record<string, unknown> = { state: "absent", present: false }) => {
        show(box, [], parentOf("s"));
        act(() => useEditor.getState().receive({
          ...resolved("s", "Container", ["setDimension", "setSize"], [
            { name: "width", editableBy: "setDimension", ...width },
            { name: "height", state: "absent", present: false, editableBy: "setDimension" },
          ]),
          ...extra,
        } as never));
      };

      it("is disabled beforehand with the reason where it can't work", () => {
        open({ fill: { width: { how: "none", reason: "The Row has no width limit." }, height: { how: "size" } } });
        expect(mode("fill").getAttribute("aria-disabled")).toBe("true");
        expect(screen.getByText("Fill is not available: The Row has no width limit.")).toBeTruthy();
        fireEvent.click(mode("fill"));
        expect(mode("hug").getAttribute("aria-checked")).toBe("true");
        expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
      });

      it("inside a plain Expanded it reads as Fill, and a number or Hug can replace it", () => {
        open({ flex: { parent: "Row", axis: "width", inside: "Expanded", plain: true }, fill: { width: { how: "size" }, height: { how: "size" } } });
        expect(mode("fill").getAttribute("aria-checked")).toBe("true");
        fireEvent.click(mode("hug"));
        fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
        expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "s", dimension: "width", value: "hug" } });
      });

      it("an Expanded with a flex keeps the width: panel and canvas handles agree", () => {
        open({ flex: { parent: "Row", axis: "width", inside: "Expanded", plain: false } }, { state: "literal", present: true, number: 44, text: "44" });
        expect(mode("fill").getAttribute("aria-checked")).toBe("true");
        expect(mode("fixed").getAttribute("aria-disabled")).toBe("true");
        const s = useEditor.getState();
        expect(canvasResize(s.sourcePhase, s.sourceInfo as never, "s")).toEqual({ width: false, height: true });
      });
    });

    it("a Divider has only a height, and an IconButton one icon size", () => {
      const divider = rec({ runtimeId: "d", widgetType: "Divider", supportedOperations: ["setDimension", "setColor"] });
      show(divider, [], parentOf("d"));
      act(() => useEditor.getState().receive(resolved("d", "Divider", ["setDimension", "setColor"], [
        { name: "height", state: "literal", present: true, number: 1, editableBy: "setDimension" },
      ])));
      expect(screen.queryByRole("textbox", { name: "Width" })).toBeNull();
      expect(field("Height")).toHaveProperty("value", "1");
      expect(screen.queryByRole("checkbox", { name: "Height fill" })).toBeNull();

      cleanup();
      const button = rec({ runtimeId: "b", widgetType: "IconButton", supportedOperations: ["setDimension", "setColor"] });
      show(button, [], parentOf("b"));
      act(() => useEditor.getState().receive(resolved("b", "IconButton", ["setDimension", "setColor"], [
        { name: "size", state: "absent", present: false, editableBy: "setDimension" },
      ])));
      fireEvent.change(field("Icon size"), { target: { value: "28" } });
      fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "b", dimension: "width", value: 28 } });
    });

    it("text layout and line height", () => {
      const text = rec({ runtimeId: "t", widgetType: "Text", supportedOperations: ["setTextStyle", "setTextLayout"] });
      show(text, [], parentOf("t"));
      act(() => useEditor.getState().receive(resolved("t", "Text", ["setTextStyle", "setTextLayout"], [
        { name: "height", state: "absent", present: false, editableBy: "setTextStyle" },
        { name: "textAlign", state: "literal", present: true, enumValue: "center", text: "TextAlign.center", editableBy: "setTextLayout" },
        { name: "maxLines", state: "absent", present: false, editableBy: "setTextLayout" },
        { name: "overflow", state: "absent", present: false, editableBy: "setTextLayout" },
      ])));
      fireEvent.change(screen.getByRole("combobox", { name: "Align" }), { target: { value: "start" } });
      fireEvent.change(field("Max lines"), { target: { value: "2" } });
      fireEvent.change(screen.getByRole("combobox", { name: "Overflow" }), { target: { value: "ellipsis" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply Text layout" }));
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setTextLayout", widgetId: "t", textAlign: "start", maxLines: 2, overflow: "ellipsis" } });

      vi.mocked(send).mockClear();
      answer();
      fireEvent.change(field("Line height"), { target: { value: "1.4" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply Text style" }));
      expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "setTextStyle", widgetId: "t", lineHeight: 1.4 } });
    });
  });

  it("a source variable is not edited, even when the running value looks like a literal", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(12.0)" }]);
    act(() => {
      useEditor.getState().receive({
        kind: "sourceInfo",
        seq: 1,
        runtimeId: "pad",
        ok: true,
        file: "a.dart",
        sourceSha256: "abc",
        elapsedMs: 4,
        status: "resolved",
        target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setPadding"],
        unavailable: [],
        properties: [{ name: "padding", state: "variable", present: true, text: "pagePadding", reason: "Refers to pagePadding." }],
      });
    });
    expect(screen.queryByRole("textbox", { name: /^Padding/ })).toBeNull();
    expect(screen.getByText("pagePadding")).toBeTruthy();
    expect(screen.getByText("from code")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it("a source literal is labeled literal and uses the source edges", () => {
    show(padding, [{ name: "padding", value: "EdgeInsets.all(99.0)" }]);
    act(() => {
      useEditor.getState().receive({
        kind: "sourceInfo",
        seq: 1,
        runtimeId: "pad",
        ok: true,
        file: "a.dart",
        sourceSha256: "abc",
        elapsedMs: 4,
        status: "resolved",
        target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setPadding"],
        unavailable: [],
        properties: [{
          name: "padding",
          state: "literal",
          present: true,
          text: "const EdgeInsets.all(12)",
          directional: false,
          edges: { left: 12, top: 12, right: 12, bottom: 12 },
          editableBy: "setPadding",
          reason: "EdgeInsets literal.",
        }],
      });
    });
    // A literal is simply an editable field: provenance badges are for values that are not.
    expect(screen.queryByText("literal")).toBeNull();
    expect(field(ALL)).toHaveProperty("value", "12");
  });

  describe("S2", () => {
    const resolved = (runtimeId: string, widgetType: string, operations: string[], properties: unknown[]) => ({
      kind: "sourceInfo" as const, seq: 1, runtimeId, ok: true as const, file: "a.dart", sourceSha256: "abc", elapsedMs: 4, status: "resolved" as const,
      target: { widgetType, libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
      operations, unavailable: [], properties: properties as never[],
    });
    const parentOf = (id: string, type = "Column") => rec({ runtimeId: "col", widgetType: type, children: [id], supportedOperations: ["unwrapWidget"] });
    const apply = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name: typeof name === "string" ? `Apply ${name}` : name }));

    it("Hug removes the width; per-corner radii write four values", () => {
      const box = rec({ runtimeId: "b", widgetType: "Container", supportedOperations: ["setDimension", "setRadius"] });
      show(box, [], parentOf("b"));
      act(() => useEditor.getState().receive(resolved("b", "Container", ["setDimension", "setRadius"], [
        { name: "width", state: "literal", present: true, number: 120, text: "120", editableBy: "setDimension" },
        { name: "height", state: "absent", present: false, editableBy: "setDimension" },
        { name: "radius", state: "literal", present: true, text: "BorderRadius.only(topLeft: Radius.circular(16))", editableBy: "setRadius", values: { topLeft: 16, topRight: 0, bottomRight: 0, bottomLeft: 0 } },
      ])));
      expect(within(screen.getByRole("radiogroup", { name: "Height mode" })).getByRole("radio", { name: "hug" }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(within(screen.getByRole("radiogroup", { name: "Width mode" })).getByRole("radio", { name: "hug" }));
      apply(/^Apply width hug/);
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "b", dimension: "width", value: "hug" } });

      // Corners that differ open separately.
      expect(field("Top left")).toHaveProperty("value", "16");
      answer();
      fireEvent.change(field("Bottom right"), { target: { value: "8" } });
      apply("Corner radii");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setRadius", widgetId: "b", value: { topLeft: 16, topRight: 0, bottomRight: 8, bottomLeft: 0 } } });
      // Linking them sends one radius.
      answer();
      fireEvent.click(screen.getByRole("button", { name: "Use one value for all corners" }));
      fireEvent.change(field("Radius"), { target: { value: "12" } });
      apply("Corner radius");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setRadius", widgetId: "b", value: 12 } });
    });

    it("Options: hide, opacity slider, clip and scroll", () => {
      const box = rec({ runtimeId: "b", parentRuntimeId: "col", widgetType: "Container", supportedOperations: ["setVisible", "setOpacity", "setClip", "wrapWidget"] });
      show(box, [], parentOf("b"));
      act(() => useEditor.getState().receive(resolved("b", "Container", ["setVisible", "setOpacity", "setClip", "wrapWidget"], [
        { name: "visible", state: "default", present: false, enumValue: "true", text: "true", editableBy: "setVisible" },
        { name: "opacity", state: "default", present: false, number: 1, text: "1", editableBy: "setOpacity" },
        { name: "clip", state: "default", present: false, enumValue: "none", text: "Clip.none", editableBy: "setClip" },
      ])));
      fireEvent.click(screen.getByRole("checkbox", { name: "Visible" }));
      apply("Hide");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setVisible", widgetId: "b", visible: false } });
      answer();
      fireEvent.change(screen.getByRole("slider", { name: "Opacity" }), { target: { value: "0.5" } });
      apply("Opacity 50%");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setOpacity", widgetId: "b", value: 0.5 } });
      answer();
      fireEvent.change(screen.getByRole("combobox", { name: "Clip" }), { target: { value: "antiAlias" } });
      apply("Clip antiAlias");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setClip", widgetId: "b", value: "antiAlias" } });
      answer();
      fireEvent.click(screen.getByRole("checkbox", { name: "Scrollable" }));
      apply("Make scrollable");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "wrapWidget", widgetId: "b", wrapper: "SingleChildScrollView" } });

      // Inside a scroll view, unchecking unwraps the parent.
      answer();
      cleanup();
      show(box, [], parentOf("b", "SingleChildScrollView"));
      expect(screen.getByRole("checkbox", { name: "Scrollable" })).toHaveProperty("checked", true);
      fireEvent.click(screen.getByRole("checkbox", { name: "Scrollable" }));
      answer();
      apply("Remove scroll view");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "unwrapWidget", widgetId: "col" } });
    });

    it("Border and shadow", () => {
      const box = rec({ runtimeId: "b", widgetType: "Container", supportedOperations: ["setBorder", "setShadow"] });
      show(box, [], parentOf("b"));
      act(() => useEditor.getState().receive(resolved("b", "Container", ["setBorder", "setShadow"], [
        { name: "border", state: "literal", present: true, text: "Border.all(width: 2)", editableBy: "setBorder", values: { width: 2, color: "#FF3E2723" } },
        { name: "shadow", state: "absent", present: false, editableBy: "setShadow" },
      ])));
      expect(field("Width")).toHaveProperty("value", "2");
      fireEvent.change(field("Width"), { target: { value: "0" } });
      apply("Remove border");
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setBorder", widgetId: "b", width: 0 } });
      answer();
      fireEvent.click(screen.getByRole("button", { name: "Add shadow" }));
      fireEvent.change(field("Blur"), { target: { value: "12" } });
      apply(/^Apply Shadow blur 12/);
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setShadow", widgetId: "b", value: { color: "#33000000", blur: 12, x: 0, y: 2, spread: 0 } } });
    });

    it("sections fold, and stay folded for the next widget", () => {
      const box = rec({ runtimeId: "b", widgetType: "Container", supportedOperations: ["setBorder"] });
      show(box, [], parentOf("b"));
      const toggle = () => screen.getByRole("button", { name: "Border" });
      expect(toggle().getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(toggle());
      expect(toggle().getAttribute("aria-expanded")).toBe("false");
      cleanup();
      show(box, [], parentOf("b"));
      expect(toggle().getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(toggle());
      expect(toggle().getAttribute("aria-expanded")).toBe("true");
    });

    it("the alignment grid sets main and cross together", () => {
      const row = rec({ runtimeId: "r", widgetType: "Row", supportedOperations: ["setAlignment"] });
      show(row, [], parentOf("r"));
      act(() => useEditor.getState().receive(resolved("r", "Row", ["setAlignment"], [
        { name: "mainAxisAlignment", state: "default", present: false, enumValue: "start", text: "MainAxisAlignment.start", editableBy: "setAlignment" },
        { name: "crossAxisAlignment", state: "default", present: false, enumValue: "center", text: "CrossAxisAlignment.center", editableBy: "setAlignment" },
      ])));
      expect(screen.getByRole("gridcell", { name: "main start, cross center" }).getAttribute("aria-selected")).toBe("true");
      fireEvent.click(screen.getByRole("gridcell", { name: "main end, cross start" }));
      // Two arguments, one Apply.
      apply(/^Apply all$/);
      expect(send).toHaveBeenLastCalledWith({
        kind: "applyOperations",
        operations: [
          { type: "setAlignment", widgetId: "r", axis: "main", value: "end" },
          { type: "setAlignment", widgetId: "r", axis: "cross", value: "start" },
        ],
      });
    });
  });

  describe("S3 tokens", () => {
    const resolved = (runtimeId: string, widgetType: string, operations: string[], properties: unknown[]) => ({
      kind: "sourceInfo" as const, seq: 1, runtimeId, ok: true as const, file: "a.dart", sourceSha256: "abc", elapsedMs: 4, status: "resolved" as const,
      target: { widgetType, libraryUri: "package:flutter/material.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
      operations, unavailable: [], properties: properties as never[],
    });
    const tokens = [
      { name: "BrewColors.caramel", value: "#FFC67C4E", file: "C:/p/lib/theme.dart", line: 7, uses: 4 },
      { name: "BrewColors.espresso", value: "#FF3E2723", file: "C:/p/lib/theme.dart", line: 5, uses: 2 },
    ];
    const apply = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name: typeof name === "string" ? `Apply ${name}` : name }));
    const cta = () => {
      const button = rec({ runtimeId: "b", widgetType: "FilledButton", supportedOperations: ["setColor"] });
      show(button, [], rec({ runtimeId: "col", widgetType: "Column", children: ["b"] }));
      act(() => {
        useEditor.setState({ tokens });
        useEditor.getState().receive(resolved("b", "FilledButton", ["setColor"], [
          { name: "backgroundColor", state: "token", present: true, text: "BrewColors.caramel", editableBy: "setColor", token: tokens[0] },
        ]));
      });
    };

    it("a token shows by name; picking another token writes it by name", () => {
      cta();
      // The token is the field's value, by name (no separate badge), and its definition can be edited below.
      expect(screen.getAllByText("caramel").length).toBeGreaterThan(0);
      expect(screen.getByRole("button", { name: "Use a fixed background" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Background tokens" }));
      fireEvent.click(screen.getByRole("button", { name: "Use BrewColors.espresso" }));
      apply(/^Apply Background BrewColors\.espresso/);
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setColor", widgetId: "b", property: "backgroundColor", token: "BrewColors.espresso" } });
    });

    it("editing the token's value sends setTokenValue; a literal replaces the token", () => {
      cta();
      fireEvent.change(screen.getByRole("textbox", { name: "BrewColors.caramel value" }), { target: { value: "#FFB06A3B" } });
      apply(/^Apply BrewColors\.caramel value/);
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setTokenValue", widgetId: "b", token: "BrewColors.caramel", value: "#FFB06A3B" } });
      answer();
      fireEvent.click(screen.getByRole("button", { name: "Use a fixed background" }));
      fireEvent.change(field("Background"), { target: { value: "#FF000000" } });
      apply(/^Apply Background #FF000000/);
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setColor", widgetId: "b", property: "backgroundColor", value: "#FF000000" } });
    });

    it("a theme colour shows its name and stays read-only", () => {
      const text = rec({ runtimeId: "t", widgetType: "Text", supportedOperations: ["setColor"] });
      show(text, [], rec({ runtimeId: "col", widgetType: "Column", children: ["t"] }));
      act(() => useEditor.getState().receive(resolved("t", "Text", ["setColor"], [
        { name: "color", state: "theme", present: true, text: "Theme.of(context).colorScheme.primary", token: { name: "colorScheme.primary", theme: true } },
      ])));
      expect(screen.getByText("colorScheme.primary")).toBeTruthy();
      expect(screen.queryByRole("textbox", { name: "Color" })).toBeNull();
    });

    it("a border colour can be a token", () => {
      const box = rec({ runtimeId: "c", widgetType: "Container", supportedOperations: ["setBorder"] });
      show(box, [], rec({ runtimeId: "col", widgetType: "Column", children: ["c"] }));
      act(() => {
        useEditor.setState({ tokens });
        useEditor.getState().receive(resolved("c", "Container", ["setBorder"], [
          { name: "border", state: "literal", present: true, text: "Border.all(width: 1)", editableBy: "setBorder", values: { width: 1, color: "#FF000000" } },
        ]));
      });
      fireEvent.click(screen.getByRole("button", { name: "Color tokens" }));
      fireEvent.click(screen.getByRole("button", { name: "Use BrewColors.caramel" }));
      apply(/^Apply Border 1 BrewColors\.caramel/);
      expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setBorder", widgetId: "c", width: 1, colorToken: "BrewColors.caramel" } });
    });
  });
});
