import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Canvas } from "../components/Canvas";
import { useView } from "../state/view";
import { useEditor } from "../store";
import { send } from "../vscode";
import { selectionPadding } from "./CanvasViewport";
import { fitView, toLogical, type View } from "./transform";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const VIEWPORT = { w: 800, h: 600 };
const SURFACE = { w: 400, h: 800 };

beforeAll(() => {
  // jsdom has no layout: report a fixed viewport size, and keep every element at the origin.
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() {
      this.cb([{ contentRect: { width: VIEWPORT.w, height: VIEWPORT.h } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  };
});

const record = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  ...r,
});

function seed() {
  useView.setState({ tool: "select", canvas: { fit: true }, scale: 1 });
  useEditor.setState({
    busy: false,
    connection: { mode: "launched" },
    stream: { status: "off" },
    frame: { frameId: 1, pngBase64: "", logicalWidth: SURFACE.w, logicalHeight: SURFACE.h },
    records: { box: record({ runtimeId: "box", widgetType: "Container" }) },
    rootIds: ["box"],
    layout: { rects: { box: { box: [100, 200, 50, 40], visible: [100, 200, 50, 40] } }, view: { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800 } },
    selection: undefined,
  });
}

const viewNow = (): View => {
  const c = useView.getState().canvas;
  return c.fit ? fitView(VIEWPORT, SURFACE) : c.view;
};

it("a banner says that the picture is old until a new one arrives (UX-006)", () => {
  seed();
  render(<Canvas />);
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => useEditor.getState().receive({ kind: "picture", stale: { reason: "hidden", text: "The app's window is minimised" } }));
  expect(screen.getByRole("alert").textContent).toBe("The app's window is minimised");
  act(() => useEditor.getState().receive({ kind: "picture" }));
  expect(screen.queryByRole("alert")).toBeNull();
  cleanup();
});

describe("canvas viewport", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    seed();
  });
  afterEach(cleanup);

  it("starts fitted and reports the scale", () => {
    render(<Canvas />);
    expect(useView.getState().scale).toBeCloseTo((600 - 112) / 800);
    expect(screen.getByTestId("canvas-overlay").dataset.scale).toBe(String(useView.getState().scale));
  });

  it("Ctrl+wheel zooms around the pointer; plain wheel pans; neither talks to the host", () => {
    render(<Canvas />);
    const viewport = screen.getByLabelText("Canvas");
    const anchor = { x: 400, y: 300 };
    const before = toLogical(viewNow(), anchor);
    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -100, clientX: anchor.x, clientY: anchor.y });
    const zoomed = viewNow();
    expect(zoomed.scale).toBeGreaterThan(fitView(VIEWPORT, SURFACE).scale);
    expect(toLogical(zoomed, anchor).x).toBeCloseTo(before.x);
    expect(toLogical(zoomed, anchor).y).toBeCloseTo(before.y);

    fireEvent.wheel(viewport, { deltaX: 30, deltaY: 50 });
    expect(viewNow()).toEqual({ ...zoomed, tx: zoomed.tx - 30, ty: zoomed.ty - 50 });
    expect(send).not.toHaveBeenCalled();
  });

  it("two wheel events before a re-render both count", () => {
    render(<Canvas />);
    const viewport = screen.getByLabelText("Canvas");
    const start = viewNow();
    act(() => {
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: 20, bubbles: true, cancelable: true }));
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: 20, bubbles: true, cancelable: true }));
    });
    expect(viewNow().ty).toBeCloseTo(start.ty - 40);
  });

  it.each([
    ["the Pan tool", () => useView.setState({ tool: "pan" }), 0],
    ["a middle-button drag", () => {}, 1],
  ])("%s pans and never selects", (_name, setup, button) => {
    act(setup);
    render(<Canvas />);
    const overlay = screen.getByTestId("canvas-overlay");
    const start = viewNow();
    fireEvent.pointerDown(overlay, { button, pointerId: 3, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(overlay, { pointerId: 3, clientX: 230, clientY: 180 });
    fireEvent.pointerUp(overlay, { pointerId: 3, clientX: 230, clientY: 180 });
    expect(viewNow()).toEqual({ ...start, tx: start.tx + 30, ty: start.ty - 20 });
    expect(send).not.toHaveBeenCalled();
  });

  it("Shift+0 is 100%, Shift+2 zooms to the selection, Shift+1 fits again", () => {
    useEditor.setState({ selection: { runtimeId: "box" } });
    render(<Canvas />);
    fireEvent.keyDown(window, { code: "Digit0", key: ")", shiftKey: true });
    expect(viewNow().scale).toBe(1);
    fireEvent.keyDown(window, { code: "Digit2", key: "@", shiftKey: true });
    const v = viewNow();
    expect(v.scale).toBe(4);
    expect(v.tx + (100 + 25) * 4).toBeCloseTo(400);
    fireEvent.keyDown(window, { code: "Digit1", key: "!", shiftKey: true });
    expect(useView.getState().canvas).toEqual({ fit: true });
  });

  it("zoom to selection keeps a small margin in a narrow panel", () => {
    expect(selectionPadding({ w: 1200, h: 900 })).toBe(48);
    expect(selectionPadding({ w: 226, h: 380 })).toBeCloseTo(18.08);
    expect(selectionPadding({ w: 60, h: 60 })).toBe(8);
  });

  it("zoom keys are ignored while typing in a field", () => {
    render(<Canvas />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { code: "Equal", key: "=" });
    expect(useView.getState().canvas).toEqual({ fit: true });
    input.remove();
  });
});

describe("canvas title and hint", () => {
  const full = { box: [0, 0, 400, 700], visible: [0, 0, 400, 700] };
  const gone = { box: [0, 0, 400, 700], visible: [0, 0, 0, 0], painted: false };
  const layout = (rects: Record<string, unknown>) => ({ layout: { rects: rects as never, view: { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800 } } });
  beforeEach(() => {
    seed();
    useEditor.setState({
      records: {
        home: record({ runtimeId: "home", widgetType: "HomeScreen" }),
        cart: record({ runtimeId: "cart", widgetType: "CartScreen", children: ["row"] }),
        row: record({ runtimeId: "row", widgetType: "Row", parentRuntimeId: "cart" }),
      },
      projectSymbols: { screens: [{ name: "HomeScreen" }, { name: "CartScreen" }], colors: [] } as never,
      ...layout({ home: full, cart: gone, row: gone }),
    });
  });
  afterEach(() => {
    cleanup();
    useEditor.setState({ projectSymbols: undefined, selection: undefined });
  });

  it("names the painted screen, not the one holding the selection, and says where the selection is", () => {
    useEditor.setState({ selection: { runtimeId: "row" } });
    render(<Canvas />);
    expect(screen.getByText("HomeScreen")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toBe("This is on CartScreen, which is not showing. Open it in the app to edit it here.");
    act(() => useEditor.setState(layout({ home: gone, cart: full, row: full })));
    expect(screen.getByText("CartScreen")).toBeTruthy();
    expect(screen.queryByText("HomeScreen")).toBeNull();
    expect(screen.queryByText(/not showing/)).toBeNull();
  });

  it("keeps the title between a new tree and its rects", () => {
    render(<Canvas />);
    act(() => useEditor.setState({ records: { home2: record({ runtimeId: "home2", widgetType: "HomeScreen" }) } }));
    expect(screen.getByText("HomeScreen")).toBeTruthy();
    act(() => useEditor.setState(layout({ home2: gone })));
    expect(screen.queryByText("HomeScreen")).toBeNull();
  });
});
