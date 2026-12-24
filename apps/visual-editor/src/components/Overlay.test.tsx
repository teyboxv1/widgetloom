import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useContextMenu } from "../context-menu/ContextMenu";
import { useDrafts, widgetOwner } from "../inspector/drafts";
import { useHover } from "../state/hover";
import { useEditor } from "../store";
import { send } from "../vscode";
import { NUDGE_IDLE_MS, Overlay } from "./Overlay";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const record = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  ...r,
});

/** A Column holding one editable Padding (12 on every side), selected, at 200×100. */
function seed() {
  useEditor.setState({
    busy: false,
    selecting: undefined,
    queue: [],
    records: {
      col: record({ runtimeId: "col", widgetType: "Column", children: ["pad"] }),
      pad: record({ runtimeId: "pad", widgetType: "Padding", parentRuntimeId: "col", supportedOperations: ["setPadding"] }),
    },
    rootIds: ["col"],
    layout: {
      rects: {
        col: { box: [0, 0, 200, 300], visible: [0, 0, 200, 300] },
        pad: { box: [0, 0, 200, 100], visible: [0, 0, 200, 100] },
      },
      view: { devicePixelRatio: 1, physicalWidth: 200, physicalHeight: 300 },
    },
    selection: { runtimeId: "pad", properties: [{ name: "padding", value: "EdgeInsets.all(12.0)" }], textDirection: "ltr" },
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
      properties: [{
        name: "padding",
        state: "literal",
        present: true,
        directional: false,
        edges: { left: 12, top: 12, right: 12, bottom: 12 },
        editableBy: "setPadding",
      }],
    },
  });
}

const operationsSent = () => vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation");

/** Starts a padding drag on the top handle (inner edge at y = 12) and moves it 8 px down. */
function dragTopPadding() {
  const overlay = screen.getByTestId("canvas-overlay");
  const handle = overlay.querySelector<HTMLElement>("[data-handle=padding-top]")!;
  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100, clientY: 12 });
  fireEvent.pointerMove(overlay, { pointerId: 1, clientX: 100, clientY: 20 });
  return overlay;
}

describe("Overlay gestures", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
  });
  afterEach(cleanup);

  it("a completed padding drag sends exactly one operation on release", () => {
    render(<Overlay scale={1} />);
    const overlay = dragTopPadding();
    expect(operationsSent()).toHaveLength(0);
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 100, clientY: 20 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "pad", value: { left: 12, top: 20, right: 12, bottom: 12 } } }],
    ]);
  });

  it.each([
    ["pointercancel", (el: HTMLElement) => fireEvent.pointerCancel(el, { pointerId: 1 })],
    ["lostpointercapture", (el: HTMLElement) => fireEvent.lostPointerCapture(el, { pointerId: 1 })],
  ])("%s during a drag sends nothing and returns to idle", (_name, cancel) => {
    render(<Overlay scale={1} />);
    const overlay = dragTopPadding();
    cancel(overlay);
    // A stray pointerup after the cancel must not complete the old gesture.
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 100, clientY: 20 });
    expect(operationsSent()).toHaveLength(0);
    expect(vi.mocked(send).mock.calls.filter(([m]) => m.kind === "selectWidget")).toHaveLength(0);
    // Idle again: the handles are back (they hide while a drag is in progress).
    expect(overlay.querySelector("[data-handle=padding-top]")).not.toBeNull();
    expect(useEditor.getState().busy).toBe(false);
  });

  it("a fast drag talks to the host only on release, with the latest pointer position", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    try {
      render(<Overlay scale={1} />);
      const overlay = dragTopPadding();
      for (let y = 21; y <= 30; y++) fireEvent.pointerMove(overlay, { pointerId: 1, clientX: 100, clientY: y });
      expect(send).not.toHaveBeenCalled();
      // No frame has run, yet release must use the last move, not the last painted one.
      fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 100, clientY: 30 });
      expect(operationsSent()).toEqual([
        [{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "pad", value: { left: 12, top: 30, right: 12, bottom: 12 } } }],
      ]);
      expect(raf).toHaveBeenCalledTimes(1);
    } finally {
      raf.mockRestore();
    }
  });

  it("Esc during a drag cancels only the drag; the app's deselect handler never sees it", () => {
    const onWindow = vi.fn();
    render(<Overlay scale={1} />);
    window.addEventListener("keydown", onWindow);
    const overlay = dragTopPadding();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onWindow).not.toHaveBeenCalled();
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 100, clientY: 20 });
    expect(operationsSent()).toHaveLength(0);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onWindow).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", onWindow);
  });

  it("Alt-click walks through the widgets under the point; double-click goes back in", () => {
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const altClick = () => {
      fireEvent.pointerDown(overlay, { button: 0, pointerId: 2, clientX: 50, clientY: 250, altKey: true });
      fireEvent.pointerUp(overlay, { pointerId: 2, clientX: 50, clientY: 250, altKey: true });
    };
    // Under (50, 250) there is only the Column; under (50, 50) the Padding, then the Column.
    fireEvent.pointerDown(overlay, { button: 0, pointerId: 2, clientX: 50, clientY: 50, altKey: true });
    fireEvent.pointerUp(overlay, { pointerId: 2, clientX: 50, clientY: 50, altKey: true });
    expect(send).toHaveBeenLastCalledWith({ kind: "selectWidget", runtimeId: "col" });
    act(() => useEditor.setState({ selection: { runtimeId: "col" } }));
    // Nothing else under this point: the selection stays, and nothing is sent.
    altClick();
    expect(send).toHaveBeenCalledTimes(1);

    fireEvent.doubleClick(overlay, { clientX: 50, clientY: 50 });
    expect(send).toHaveBeenLastCalledWith({ kind: "selectWidget", runtimeId: "pad" });
  });

  it("right-click opens the menu for the widget under the pointer", () => {
    useEditor.setState({ selection: undefined });
    render(<Overlay scale={1} />);
    fireEvent.contextMenu(screen.getByTestId("canvas-overlay"), { clientX: 50, clientY: 50 });
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "pad" });
    expect(useContextMenu.getState().open).toMatchObject({ runtimeId: "pad" });
  });

  it("hovering the canvas is shared with the layers panel", () => {
    useEditor.setState({ selection: undefined });
    render(<Overlay scale={1} />);
    fireEvent.pointerMove(screen.getByTestId("canvas-overlay"), { clientX: 50, clientY: 250 });
    expect(useHover.getState()).toMatchObject({ id: "col", source: "canvas" });
  });

  it("does not shade the padding while a colour or opacity is tried out", () => {
    render(<Overlay scale={1} />);
    const bands = () => screen.getByTestId("canvas-overlay").querySelectorAll("[data-padding-edge]").length;
    const { key, title } = widgetOwner(useEditor.getState().records.pad);
    const draft = (type: string) =>
      act(() => useDrafts.setState({ owners: { [key]: { key, title, fields: {}, items: { x: { id: "x", label: "", operation: { type, widgetId: "pad" } } } } } } as never));
    expect(bands()).toBe(4);
    draft("setOpacity");
    expect(bands()).toBe(0);
    draft("setColor");
    expect(bands()).toBe(0);
    draft("setSpacing");
    expect(bands()).toBe(4);
    act(() => useDrafts.setState({ owners: {} }));
    expect(bands()).toBe(4);
  });

  it("hides padding handles until inspection resolves", () => {
    useEditor.setState({ sourcePhase: "loading", sourceInfo: undefined });
    render(<Overlay scale={1} />);
    expect(screen.getByTestId("canvas-overlay").querySelector("[data-handle=padding-top]")).toBeNull();
  });

  it("a zoomed drag converts screen pixels to logical pixels", () => {
    render(<Overlay scale={2} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const handle = overlay.querySelector<HTMLElement>("[data-handle=padding-top]")!;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100, clientY: 12 });
    fireEvent.pointerMove(overlay, { pointerId: 1, clientX: 100, clientY: 28 });
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 100, clientY: 28 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "pad", value: { left: 12, top: 20, right: 12, bottom: 12 } } }],
    ]);
  });

  it("dragging the physical left edge of directional padding follows the widget direction", () => {
    const edges = { left: 8, top: 2, right: 4, bottom: 1 };
    const info = {
      kind: "sourceInfo" as const,
      seq: 1,
      runtimeId: "pad",
      ok: true as const,
      file: "a.dart",
      sourceSha256: "abc",
      elapsedMs: 1,
      status: "resolved" as const,
      target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 2, line: 1, column: 1, constContext: false },
      operations: ["setPadding"],
      unavailable: [],
      properties: [{ name: "padding", state: "literal" as const, present: true, directional: true, edges, editableBy: "setPadding" }],
    };
    useEditor.setState({ sourceInfo: info, selection: { runtimeId: "pad", textDirection: "ltr", properties: [] } });
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const left = () => overlay.querySelector<HTMLElement>("[data-handle=padding-left]")!;
    expect(left().getAttribute("aria-label")).toBe("Start padding");
    fireEvent.pointerDown(left(), { button: 0, pointerId: 1, clientX: 8, clientY: 40 });
    fireEvent.pointerMove(overlay, { pointerId: 1, clientX: 14, clientY: 40 });
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 14, clientY: 40 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "pad", value: { left: 14, top: 2, right: 4, bottom: 1 } } }],
    ]);

    cleanup();
    vi.mocked(send).mockClear();
    useEditor.setState({ busy: false, sourceInfo: info, selection: { runtimeId: "pad", textDirection: "rtl", properties: [] } });
    render(<Overlay scale={1} />);
    const overlayRtl = screen.getByTestId("canvas-overlay");
    const leftRtl = overlayRtl.querySelector<HTMLElement>("[data-handle=padding-left]")!;
    expect(leftRtl.getAttribute("aria-label")).toBe("End padding");
    fireEvent.pointerDown(leftRtl, { button: 0, pointerId: 1, clientX: 4, clientY: 40 });
    fireEvent.pointerMove(overlayRtl, { pointerId: 1, clientX: 10, clientY: 40 });
    fireEvent.pointerUp(overlayRtl, { pointerId: 1, clientX: 10, clientY: 40 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "pad", value: { left: 8, top: 2, right: 10, bottom: 1 } } }],
    ]);
  });

  it("keeps physical left as left when the app is RTL", () => {
    useEditor.setState({ selection: { runtimeId: "pad", textDirection: "rtl", properties: [{ name: "padding", value: "EdgeInsets.only(left: 12)" }] } });
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const handle = overlay.querySelector<HTMLElement>("[data-handle=padding-left]")!;
    expect(handle.getAttribute("aria-label")).toBe("Left padding");
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 12, clientY: 40 });
    fireEvent.pointerMove(overlay, { pointerId: 1, clientX: 18, clientY: 40 });
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 18, clientY: 40 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPadding", widgetId: "pad", value: { left: 18, top: 12, right: 12, bottom: 12 } } }],
    ]);
  });

  it("hides directional handles when the widget's text direction is unknown", () => {
    useEditor.setState({
      selection: { runtimeId: "pad", textDirection: "unavailable", properties: [] },
      sourceInfo: {
        kind: "sourceInfo",
        seq: 1,
        runtimeId: "pad",
        ok: true,
        file: "a.dart",
        sourceSha256: "abc",
        elapsedMs: 1,
        status: "resolved",
        target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 2, line: 1, column: 1, constContext: false },
        operations: ["setPadding"],
        unavailable: [],
        properties: [{ name: "padding", state: "literal", present: true, directional: true, edges: { left: 8, top: 0, right: 0, bottom: 0 }, editableBy: "setPadding" }],
      },
    });
    render(<Overlay scale={1} />);
    expect(screen.getByTestId("canvas-overlay").querySelector("[data-handle=padding-left]")).toBeNull();
  });

  it("a source change during a drag cancels it and writes nothing", () => {
    render(<Overlay scale={1} />);
    const overlay = dragTopPadding();
    act(() => useEditor.getState().receive({ kind: "sourcePhase", runtimeId: "pad", phase: "stale" }));
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 100, clientY: 20 });
    expect(operationsSent()).toHaveLength(0);
  });

  it("a plain click still selects the widget under the pointer", () => {
    useEditor.setState({ selection: undefined });
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    fireEvent.pointerDown(overlay, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: 50, clientY: 50 });
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "pad" });
  });
});

describe("Overlay coordinates and reorder direction", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** The surface's on-screen origin after a pan (it can be off-screen to the top). */
  const panTo = (left: number, top: number) =>
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left, top, x: left, y: top, right: left, bottom: top, width: 0, height: 0, toJSON: () => ({}),
    } as DOMRect);

  it.each([0.5, 2])("clicks map to the right widget at scale %s with a pan offset", (scale) => {
    panTo(37, -120);
    useEditor.setState({ selection: undefined });
    render(<Overlay scale={scale} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const click = (x: number, y: number) => {
      // App point (x, y) on screen, through the same mapping the canvas uses.
      const at = { clientX: 37 + x * scale, clientY: -120 + y * scale };
      fireEvent.pointerDown(overlay, { button: 0, pointerId: 3, ...at });
      fireEvent.pointerUp(overlay, { pointerId: 3, ...at });
    };
    click(50, 50);
    expect(send).toHaveBeenLastCalledWith({ kind: "selectWidget", runtimeId: "pad" });
    click(50, 250);
    expect(send).toHaveBeenLastCalledWith({ kind: "selectWidget", runtimeId: "col" });
  });

  it("dragging in a right-to-left Row writes the source index", () => {
    // Source order a, b, c; laid out c | b | a.
    useEditor.setState({
      records: {
        row: record({ runtimeId: "row", widgetType: "Row", children: ["a", "b", "c"], supportedOperations: ["reorderChild"] }),
        a: record({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "row" }),
        b: record({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "row" }),
        c: record({ runtimeId: "c", widgetType: "Text", parentRuntimeId: "row" }),
      },
      rootIds: ["row"],
      layout: {
        rects: {
          row: { box: [0, 0, 300, 40], visible: [0, 0, 300, 40] },
          a: { box: [200, 0, 100, 40], visible: [200, 0, 100, 40] },
          b: { box: [100, 0, 100, 40], visible: [100, 0, 100, 40] },
          c: { box: [0, 0, 100, 40], visible: [0, 0, 100, 40] },
        },
        view: { devicePixelRatio: 1, physicalWidth: 300, physicalHeight: 40 },
      },
      selection: { runtimeId: "a", properties: [], textDirection: "rtl" },
      sourceInfo: undefined,
    });
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    fireEvent.pointerDown(overlay, { button: 0, pointerId: 4, clientX: 250, clientY: 20 });
    fireEvent.pointerMove(overlay, { pointerId: 4, clientX: 10, clientY: 20 });
    fireEvent.pointerUp(overlay, { pointerId: 4, clientX: 10, clientY: 20 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "reorderChild", parentWidgetId: "row", widgetId: "a", targetIndex: 2, anchor: { side: "after", widgetId: "c" } } }],
    ]);
  });
});

describe("Overlay resize (setSize)", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
  });
  afterEach(cleanup);

  /** A 64×64 Container; [height] is its source height property. */
  function container(height: { state: "literal" | "variable"; number?: number; text?: string }) {
    useEditor.setState({
      records: {
        col: record({ runtimeId: "col", widgetType: "Column", children: ["box"] }),
        box: record({ runtimeId: "box", widgetType: "Container", parentRuntimeId: "col", supportedOperations: ["setDimension", "setSize"] }),
      },
      layout: {
        rects: {
          col: { box: [0, 0, 200, 300], visible: [0, 0, 200, 300] },
          box: { box: [0, 0, 64, 64], visible: [0, 0, 64, 64] },
        },
        view: { devicePixelRatio: 1, physicalWidth: 200, physicalHeight: 300 },
      },
      selection: { runtimeId: "box", properties: [], textDirection: "ltr" },
      sourceInfo: {
        kind: "sourceInfo", seq: 1, runtimeId: "box", ok: true, file: "a.dart", sourceSha256: "abc", elapsedMs: 3, status: "resolved",
        target: { widgetType: "Container", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setDimension", "setSize"],
        unavailable: [],
        properties: [
          { name: "width", state: "literal", present: true, number: 64, editableBy: "setDimension" },
          { name: "height", present: true, ...(height.state === "literal" ? { editableBy: "setDimension" as const } : {}), ...height },
        ],
      },
    });
  }
  const handle = (which: string) => screen.getByTestId("canvas-overlay").querySelector<HTMLElement>(`[data-handle=resize-${which}]`);

  it("a corner drag sends one setSize with both dimensions", () => {
    container({ state: "literal", number: 64 });
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    fireEvent.pointerDown(handle("both")!, { button: 0, pointerId: 5, clientX: 64, clientY: 64 });
    fireEvent.pointerMove(overlay, { pointerId: 5, clientX: 88, clientY: 88 });
    fireEvent.pointerUp(overlay, { pointerId: 5, clientX: 88, clientY: 88 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setSize", widgetId: "box", width: 88, height: 88 } }],
    ]);
  });

  it("a variable height hides the height and corner handles but keeps width", () => {
    container({ state: "variable", text: "side" });
    render(<Overlay scale={1} />);
    expect(handle("width")).not.toBeNull();
    expect(handle("height")).toBeNull();
    expect(handle("both")).toBeNull();
  });
});

describe("Overlay Positioned (5E.3)", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
    useEditor.setState({
      records: {
        stack: record({ runtimeId: "stack", widgetType: "Stack", children: ["pos"] }),
        pos: record({ runtimeId: "pos", widgetType: "Positioned", parentRuntimeId: "stack", supportedOperations: ["setPosition"] }),
      },
      rootIds: ["stack"],
      layout: {
        rects: {
          stack: { box: [0, 0, 300, 300], visible: [0, 0, 300, 300] },
          pos: { box: [16, 16, 48, 48], visible: [16, 16, 48, 48] },
        },
        view: { devicePixelRatio: 1, physicalWidth: 300, physicalHeight: 300 },
      },
      selection: { runtimeId: "pos", properties: [{ name: "left", value: "16.0" }, { name: "top", value: "16.0" }], textDirection: "ltr" },
      sourceInfo: {
        kind: "sourceInfo", seq: 1, runtimeId: "pos", ok: true, file: "a.dart", sourceSha256: "abc", elapsedMs: 3, status: "resolved",
        target: { widgetType: "Positioned", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setPosition"],
        unavailable: [],
        properties: [
          { name: "left", state: "literal", present: true, number: 16, editableBy: "setPosition" },
          { name: "top", state: "literal", present: true, number: 16, editableBy: "setPosition" },
        ],
      },
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  /** The overlay inside a focusable canvas viewport, as in the app. */
  function renderInViewport() {
    render(
      <div tabIndex={0} data-canvas-viewport="" data-testid="viewport">
        <Overlay scale={1} />
      </div>,
    );
    const viewport = screen.getByTestId("viewport");
    viewport.focus();
    return viewport;
  }

  it("an arrow-key burst becomes one setPosition after a pause", () => {
    vi.useFakeTimers();
    const viewport = renderInViewport();
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    fireEvent.keyDown(viewport, { key: "ArrowDown", shiftKey: true });
    expect(operationsSent()).toHaveLength(0);
    act(() => vi.advanceTimersByTime(NUDGE_IDLE_MS + 10));
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPosition", widgetId: "pos", left: 18, top: 26 } }],
    ]);
  });

  it("Esc drops a pending nudge without writing", () => {
    vi.useFakeTimers();
    const viewport = renderInViewport();
    fireEvent.keyDown(viewport, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "Escape" });
    act(() => vi.advanceTimersByTime(NUDGE_IDLE_MS + 10));
    expect(operationsSent()).toHaveLength(0);
  });

  it("arrows do nothing unless the canvas has focus", () => {
    vi.useFakeTimers();
    render(<Overlay scale={1} />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    act(() => vi.advanceTimersByTime(NUDGE_IDLE_MS + 10));
    expect(operationsSent()).toHaveLength(0);
  });

  it("a corner drag on a left/top Positioned inserts width and height via setPosition", () => {
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    const corner = overlay.querySelector<HTMLElement>("[data-handle=resize-both]")!;
    expect(corner).not.toBeNull();
    fireEvent.pointerDown(corner, { button: 0, pointerId: 6, clientX: 64, clientY: 64 });
    fireEvent.pointerMove(overlay, { pointerId: 6, clientX: 84, clientY: 74 });
    fireEvent.pointerUp(overlay, { pointerId: 6, clientX: 84, clientY: 74 });
    expect(operationsSent()).toEqual([
      [{ kind: "applyOperation", operation: { type: "setPosition", widgetId: "pos", width: 68, height: 58 } }],
    ]);
  });
});

describe("Overlay corner radius (setRadius)", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
  });
  afterEach(cleanup);

  function card(radius: Record<string, unknown>) {
    useEditor.setState({
      records: {
        col: record({ runtimeId: "col", widgetType: "Column", children: ["card"] }),
        card: record({ runtimeId: "card", widgetType: "Container", parentRuntimeId: "col", supportedOperations: ["setRadius"] }),
      },
      layout: {
        rects: {
          col: { box: [0, 0, 200, 300], visible: [0, 0, 200, 300] },
          card: { box: [0, 0, 100, 80], visible: [0, 0, 100, 80] },
        },
        view: { devicePixelRatio: 1, physicalWidth: 200, physicalHeight: 300 },
      },
      selection: { runtimeId: "card", properties: [], textDirection: "ltr" },
      sourceInfo: {
        kind: "sourceInfo", seq: 1, runtimeId: "card", ok: true, file: "a.dart", sourceSha256: "abc", elapsedMs: 3, status: "resolved",
        target: { widgetType: "Container", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 4, column: 3, constContext: false },
        operations: ["setRadius"],
        unavailable: [],
        properties: [{ name: "radius", ...radius } as never],
      },
    });
  }
  const handle = () => screen.getByTestId("canvas-overlay").querySelector<HTMLElement>("[data-handle=radius]");

  it("dragging the corner handle inward sends one setRadius, with a rounded preview while dragging", () => {
    // Paint drag frames at once.
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    card({ state: "literal", present: true, number: 14, editableBy: "setRadius" });
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    expect(handle()?.getAttribute("aria-valuenow")).toBe("14");
    fireEvent.pointerDown(handle()!, { button: 0, pointerId: 6, clientX: 8, clientY: 8 });
    fireEvent.pointerMove(overlay, { pointerId: 6, clientX: 14, clientY: 18 });
    expect(screen.getByTestId("radius-preview").style.borderRadius).toBe("22px");
    expect(operationsSent()).toHaveLength(0);
    fireEvent.pointerUp(overlay, { pointerId: 6, clientX: 14, clientY: 18 });
    expect(operationsSent()).toEqual([[{ kind: "applyOperation", operation: { type: "setRadius", widgetId: "card", value: 22 } }]]);
    raf.mockRestore();
  });

  it("per-corner radii hide the handle", () => {
    card({ state: "expression", present: true, text: "BorderRadius.vertical(top: Radius.circular(24))" });
    render(<Overlay scale={1} />);
    expect(handle()).toBeNull();
  });
});

describe("a selection on a screen that is not showing", () => {
  const src = (line: number) => ({ file: "/w/lib/cart_screen.dart", line, column: 1 });
  const rects = (cartShowing: boolean) => {
    const cart = (x: number, y: number, w: number, h: number) =>
      cartShowing ? { box: [x, y, w, h], visible: [x, y, w, h] } : { box: [x, y, w, h], visible: [x, y, 0, 0], painted: false };
    const home = { box: [0, 0, 200, 300], visible: cartShowing ? [0, 0, 0, 0] : [0, 0, 200, 300], ...(cartShowing ? { painted: false } : {}) };
    return { tabs: { box: [0, 0, 200, 300], visible: [0, 0, 200, 300] }, home, cart: cart(0, 0, 200, 300), a: cart(0, 0, 200, 40), b: cart(0, 40, 200, 40) };
  };
  const show = (cartShowing: boolean) =>
    useEditor.setState({ layout: { rects: rects(cartShowing) as never, view: { devicePixelRatio: 1, physicalWidth: 200, physicalHeight: 300 } } });
  const seedTabs = (cartShowing: boolean) => {
    seed();
    const shared = { editKind: "repeated" as const, repeatCount: 2, source: src(9), supportedOperations: ["deleteWidget", "setPosition"] };
    useEditor.setState({
      status: undefined,
      records: {
        tabs: record({ runtimeId: "tabs", widgetType: "IndexedStack", children: ["home", "cart"] }),
        home: record({ runtimeId: "home", widgetType: "HomeScreen", parentRuntimeId: "tabs" }),
        cart: record({ runtimeId: "cart", widgetType: "CartScreen", parentRuntimeId: "tabs", children: ["a", "b"] }),
        a: record({ runtimeId: "a", widgetType: "Row", parentRuntimeId: "cart", ...shared }),
        b: record({ runtimeId: "b", widgetType: "Row", parentRuntimeId: "cart", ...shared }),
      },
      projectSymbols: { screens: [{ name: "HomeScreen" }, { name: "CartScreen" }], colors: [] } as never,
      selection: { runtimeId: "a" },
    });
    show(cartShowing);
  };
  const outlines = (c: HTMLElement) => c.querySelectorAll(".border-focus, [data-testid$=outline], [data-testid=shared-copy], [data-handle]").length;

  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(() => {
    cleanup();
    useEditor.setState({ projectSymbols: undefined, status: undefined });
    act(() => useHover.getState().set(undefined, "canvas"));
  });

  it("draws the outline, label and shared copies while it shows, and nothing once another tab does", () => {
    seedTabs(true);
    const { container } = render(<Overlay scale={1} />);
    expect(outlines(container)).toBeGreaterThan(0);
    expect(screen.getAllByTestId("shared-copy")).toHaveLength(1);
    expect(screen.getByText(/^Row · 200 × 40/)).toBeTruthy();
    act(() => show(false));
    expect(outlines(container)).toBe(0);
    expect(screen.queryByText(/^Row ·/)).toBeNull();
    // The selection itself stays: Layers and the inspector still have it.
    expect(useEditor.getState().selection?.runtimeId).toBe("a");
  });

  it("hovering it in Layers draws nothing either", () => {
    seedTabs(false);
    render(<Overlay scale={1} />);
    act(() => useHover.getState().set("b", "layers"));
    expect(screen.queryByTestId("hover-outline")).toBeNull();
  });

  it("Delete and the arrow keys are refused with the screen's name", () => {
    seedTabs(false);
    render(<Overlay scale={1} />);
    fireEvent.keyDown(window, { key: "Delete" });
    expect(send).not.toHaveBeenCalled();
    expect(useEditor.getState().status).toEqual({ tone: "info", text: "This is on CartScreen, which is not showing. Open it in the app to edit it here." });
    act(() => useEditor.setState({ status: undefined }));
    const viewport = document.body.appendChild(document.createElement("div"));
    viewport.setAttribute("data-canvas-viewport", "");
    fireEvent.keyDown(viewport, { key: "ArrowDown" });
    viewport.remove();
    expect(useEditor.getState().status?.text).toContain("CartScreen");
    expect(send).not.toHaveBeenCalled();
  });

  it("Delete still runs when it is showing, and when it is only scrolled out of view", () => {
    seedTabs(true);
    const { container } = render(<Overlay scale={1} />);
    act(() =>
      useEditor.setState((s) => ({ layout: { ...s.layout!, rects: { ...s.layout!.rects, a: { box: [0, -80, 200, 40], visible: [0, -80, 0, 0] } } } })),
    );
    // Its label would otherwise stick to the top edge.
    expect(screen.queryByText(/^Row ·/)).toBeNull();
    expect(container.querySelector(".border-2.border-focus")).toBeNull();
    fireEvent.keyDown(window, { key: "Delete" });
    expect(vi.mocked(send).mock.calls.at(-1)?.[0]).toMatchObject({ operation: { type: "deleteWidget", widgetId: "a" } });
  });

  it("a gesture in progress is dropped when the app goes to another screen", () => {
    seed();
    render(<Overlay scale={1} />);
    dragTopPadding();
    act(() =>
      useEditor.setState((s) => ({ layout: { ...s.layout!, rects: { ...s.layout!.rects, pad: { box: [0, 0, 200, 100], visible: [0, 0, 0, 0], painted: false } } } })),
    );
    fireEvent.pointerUp(screen.getByTestId("canvas-overlay"), { button: 0, pointerId: 1, clientX: 100, clientY: 20 });
    expect(operationsSent()).toHaveLength(0);
  });
});

describe("a click on a card's background (UX-011)", () => {
  /** A card as in Brew: InkWell and Container of the same size, a Row with a gap between its two texts. */
  beforeEach(() => {
    vi.mocked(send).mockClear();
    const l = (x: number, y: number, w: number, h: number, more: object = {}) => ({ box: [x, y, w, h] as [number, number, number, number], visible: [x, y, w, h] as [number, number, number, number], ...more });
    useEditor.setState({
      busy: false, selecting: undefined, selection: undefined, sourceInfo: undefined, sourcePhase: "idle", queue: [],
      records: Object.fromEntries([
        record({ runtimeId: "ink", widgetType: "InkWell", children: ["box"], editable: false, editKind: "unsupported" }),
        record({ runtimeId: "box", widgetType: "Container", parentRuntimeId: "ink", children: ["row"] }),
        record({ runtimeId: "row", widgetType: "Row", parentRuntimeId: "box", children: ["a", "b"], supportedOperations: ["insertWidget"] }),
        record({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "row" }),
        record({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "row" }),
      ].map((r) => [r.runtimeId, r])),
      rootIds: ["ink"],
      layout: {
        rects: { ink: l(0, 0, 200, 100), box: l(0, 0, 200, 100, { fills: true }), row: l(10, 10, 180, 80), a: l(10, 40, 40, 20, { solid: true }), b: l(150, 40, 40, 20, { solid: true }) },
        view: { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800 },
      },
    });
  });
  afterEach(cleanup);

  const click = (x: number, y: number) => {
    const overlay = screen.getByTestId("canvas-overlay");
    fireEvent.pointerDown(overlay, { button: 0, pointerId: 1, clientX: x, clientY: y });
    fireEvent.pointerUp(overlay, { pointerId: 1, clientX: x, clientY: y });
  };
  const aimed = () => useEditor.getState().selecting?.runtimeId;

  it("one click selects the Container, wherever the background shows; a text is still itself", () => {
    render(<Overlay scale={1} />);
    click(100, 50);
    expect(aimed()).toBe("box");
    click(20, 50);
    expect(aimed()).toBe("a");
    click(5, 5);
    expect(aimed()).toBe("box");
  });

  it("the hover outline shows what the click selects; the insert buttons stay with the Row", () => {
    render(<Overlay scale={1} />);
    const overlay = screen.getByTestId("canvas-overlay");
    fireEvent.pointerMove(overlay, { clientX: 100, clientY: 50 });
    expect(useHover.getState()).toMatchObject({ id: "box", source: "canvas" });
    expect(screen.getAllByLabelText(/^Insert (before|after|into) Text$/).length).toBeGreaterThan(0);
    click(100, 50);
    fireEvent.pointerMove(overlay, { clientX: 101, clientY: 50 });
    expect(useHover.getState().id).toBe("row");
  });

  it("clicking again and Alt-click reach every widget there", () => {
    render(<Overlay scale={1} />);
    const seen = new Set<string | undefined>();
    for (let i = 0; i < 3; i++) {
      click(100, 50);
      seen.add(aimed());
    }
    expect(seen).toEqual(new Set(["box", "row", "ink"]));
  });

  it.each([
    ["between the texts goes on to the Row", 100, 50, "row"],
    ["in the padding stays on the Container", 5, 5, "box"],
    ["on a text stays on the text", 20, 50, "a"],
  ])("a double-click %s", (_, x, y, expected) => {
    render(<Overlay scale={1} />);
    click(x, y);
    click(x, y);
    fireEvent.doubleClick(screen.getByTestId("canvas-overlay"), { clientX: x, clientY: y });
    expect(aimed()).toBe(expected);
  });

  it("nothing of a hidden screen is clicked", () => {
    const { layout } = useEditor.getState();
    useEditor.setState({ layout: { ...layout!, rects: Object.fromEntries(Object.entries(layout!.rects).map(([id, l]) => [id, { ...l, painted: false as const }])) } });
    render(<Overlay scale={1} />);
    click(100, 50);
    expect(aimed()).toBeUndefined();
  });
});
