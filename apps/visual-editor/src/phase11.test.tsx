/** Phase 11: strips that float, reasons to read, properties one click away, and the small flaws (UX-034, 035, 037, 040). */
import type { SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import { parseWebviewToHost } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { keepVisible } from "./canvas/transform";
import { useView } from "./state/view";
import { useEditor } from "./store";
import { send } from "./vscode";

vi.mock("./vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

/** jsdom has no layout: the canvas is 800 x 600 and the strips as high as [strip]. */
let strip = 0;
const observers: { cb: () => void; el?: Element }[] = [];
globalThis.ResizeObserver = class {
  entry: { cb: () => void; el?: Element };
  constructor(cb: ResizeObserverCallback) {
    this.entry = { cb: () => cb([{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry], this as never) };
    observers.push(this.entry);
  }
  observe(el: Element) {
    this.entry.el = el;
    this.entry.cb();
  }
  unobserve() {}
  disconnect() {
    observers.splice(observers.indexOf(this.entry), 1);
  }
} as never;
Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return (this as HTMLElement).dataset.testid === "canvas-strips" ? strip : 0; } });
const grow = (height: number) => act(() => { strip = height; for (const o of observers) if ((o.el as HTMLElement)?.dataset.testid === "canvas-strips") o.cb(); });

const rec = (runtimeId: string, widgetType: string, more: Partial<WidgetRecord> = {}): WidgetRecord => ({
  runtimeId, widgetType, children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: "/w/lib/main.dart", line: 1, column: 1 }, ...more,
});
const box = (x: number, y: number, w: number, h: number) => ({ box: [x, y, w, h], visible: [x, y, w, h] });

function seed(properties: SourceProperty[] = [], widget = rec("t", "Text", { supportedOperations: ["setText", "setSize"] }), rect = box(100, 200, 200, 40)) {
  const { panels } = useView.getState();
  Object.defineProperty(window, "innerWidth", { value: 1366, configurable: true });
  useView.setState({ tool: "select", narrow: false, drawer: undefined, canvas: { fit: true }, panels: { left: { ...panels.left, collapsed: false }, right: { ...panels.right, collapsed: false } } });
  useEditor.setState({
    busy: false, connection: { mode: "launched" }, stream: { status: "off" }, status: undefined, preview: undefined, projectSymbols: undefined, selecting: undefined,
    components: { ...useEditor.getState().components, open: false },
    frame: { frameId: 1, pngBase64: "", logicalWidth: 400, logicalHeight: 800 },
    records: { col: rec("col", "Column", { children: ["t"] }), t: { ...widget, parentRuntimeId: "col" } }, rootIds: ["col"],
    layout: { rects: { col: box(0, 0, 400, 800), t: rect }, view: { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800 } },
    selection: { runtimeId: "t", properties: [], textDirection: "ltr" }, sourcePhase: "resolved", sourceSeq: 1, sourceFloor: 0,
    sourceInfo: {
      kind: "sourceInfo", seq: 1, runtimeId: "t", ok: true, file: "/w/lib/main.dart", sourceSha256: "a", elapsedMs: 1, status: "resolved",
      target: { widgetType: "Text", libraryUri: "", offset: 1, end: 2, line: 1, column: 1, constContext: false }, operations: [], unavailable: [], properties,
      component: { className: "DrinkCard", kind: "stateless", parameters: [] },
    },
  } as never);
}
const bound = (more: Partial<SourceProperty> = {}): SourceProperty => ({ name: "text", state: "variable", present: true, text: "drink.name", reason: "The text comes from there.", origin: { name: "name", file: "C:\\w\\lib\\data\\menu.dart", line: 5, column: 16 }, ...more });
const receive = (m: object) => act(() => useEditor.getState().receive(m as never));
const close = (...sides: ("left" | "right")[]) => act(() => sides.forEach((s) => useView.getState().togglePanel(s)));
const properties = () => screen.queryByRole("button", { name: "Edit properties" });

beforeEach(() => {
  vi.mocked(send).mockClear();
  strip = 0;
  seed();
});
afterEach(cleanup);

describe("strips float over the canvas (UX-034)", () => {
  const placed = () => {
    const overlay = screen.getByTestId("canvas-overlay");
    return [overlay.dataset.scale, overlay.parentElement!.getAttribute("style")];
  };

  it("a refusal is outside the bar and the canvas column, and changes neither zoom nor position", () => {
    render(<App />);
    const before = placed();
    receive({ kind: "error", message: "It is worked out in the code." });
    grow(90);
    const strips = screen.getByTestId("canvas-strips");
    expect(within(strips).getByText("It is worked out in the code.")).toBeTruthy();
    expect(strips.className).toContain("absolute");
    expect(document.querySelector("footer")!.textContent).not.toContain("worked out");
    expect(placed()).toEqual(before);
    fireEvent.click(within(strips).getByRole("button", { name: "Dismiss" }));
    grow(0);
    expect(placed()).toEqual(before);
  });

  it("the zoom controls and a drawer end above it", () => {
    render(<App />);
    grow(90);
    expect(screen.getByRole("group", { name: "Zoom" }).parentElement!.style.bottom).toBe("106px");
    act(() => useView.setState({ narrow: true, drawer: "right" }));
    expect(screen.getByRole("complementary", { name: "Properties" }).style.bottom).toBe("90px");
  });

  it("the last widget can be panned above it, and Zoom to selection puts it there", () => {
    render(<App />);
    grow(300);
    fireEvent.wheel(screen.getByLabelText("Canvas", { selector: "[data-canvas-viewport]" }), { deltaY: 5000 });
    const view = useView.getState().canvas as { view: { ty: number; scale: number } };
    expect(view.view.ty + 800 * view.view.scale).toBeLessThanOrEqual(300);
    fireEvent.click(screen.getByRole("button", { name: "Zoom to selection" }));
    const z = (useView.getState().canvas as typeof view).view;
    expect(z.ty + 200 * z.scale).toBeGreaterThanOrEqual(0);
    expect(z.ty + 240 * z.scale).toBeLessThanOrEqual(300);
  });

  it("the app can't be panned behind it", () => {
    expect(keepVisible({ scale: 1, tx: 0, ty: 900 }, { w: 800, h: 600 }, { w: 400, h: 800 }, 48, 300).ty).toBe(252);
  });
});

it("a widget too small for handles shows none and says how to get them (UX-034)", () => {
  const size = ["width", "height"].map((name) => ({ name, state: "literal", present: true, number: 32, text: "32", editableBy: "setDimension" }) as SourceProperty);
  seed(size, rec("t", "Container", { supportedOperations: ["setSize"] }), box(100, 200, 32, 32));
  render(<App />);
  expect(document.querySelector("[data-handle^=resize]")).toBeNull();
  expect(screen.getByRole("note").textContent).toBe("This Container is too small here for drag handles · Shift+2 zooms to it");
  fireEvent.click(screen.getByRole("button", { name: "Zoom to selection" }));
  expect(document.querySelectorAll("[data-handle^=resize]")).toHaveLength(3);
  expect(screen.queryByRole("note")).toBeNull();
});

describe("text from the code says so (UX-035)", () => {
  it("in a sentence to read, with a link to the declaration", () => {
    seed([bound()]);
    render(<App />);
    expect(screen.getByText(/^Comes from/).textContent).toBe("Comes from drink.name, so it can't be typed over here. Change it there.");
    fireEvent.click(screen.getByRole("button", { name: "Open name in menu.dart" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "revealOrigin", runtimeId: "t" });
  });

  it("the sentence alone when the place is not known, and the engine's own words for an expression", () => {
    seed([bound({ origin: undefined, state: "expression", text: "'$a $b'", reason: "The text mixes in values." })]);
    render(<App />);
    expect(screen.getByText("The text mixes in values.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Open .* in/ })).toBeNull();
  });

  it("the host takes the message with a widget and nothing else", () => {
    expect(parseWebviewToHost({ kind: "revealOrigin", runtimeId: "t" })).toMatchObject({ ok: true });
    expect(parseWebviewToHost({ kind: "revealOrigin", runtimeId: "t", file: "/etc/passwd" })).toMatchObject({ ok: false });
    expect(parseWebviewToHost({ kind: "revealOrigin" })).toMatchObject({ ok: false });
  });
});

describe("Edit properties (UX-037)", () => {
  it("is on the selection while the Design panel is closed; one click opens it with the focus in it", () => {
    render(<App />);
    expect(properties()).toBeNull();
    close("left", "right");
    expect(properties()!.tabIndex).toBe(0);
    fireEvent.click(properties()!);
    expect(useView.getState().panels).toMatchObject({ left: { collapsed: true }, right: { collapsed: false } });
    expect(document.activeElement?.closest("[data-pane=design]")).toBeTruthy();
    expect(properties()).toBeNull();
  });

  it("opens the drawer in a small window", () => {
    render(<App />);
    act(() => useView.setState({ narrow: true, drawer: undefined }));
    fireEvent.click(properties()!);
    expect(useView.getState().drawer).toBe("right");
  });

  it("is not there without a selection or while using the app, and the panel stays closed by itself", () => {
    render(<App />);
    close("left", "right");
    act(() => useView.getState().setTool("interact"));
    expect(properties()).toBeNull();
    act(() => { useView.getState().setTool("select"); useEditor.setState({ selection: undefined }); });
    expect(properties()).toBeNull();
    expect(useView.getState().panels.right.collapsed).toBe(true);
  });
});

describe("small flaws (UX-040)", () => {
  it("the component's name opens its code, and is plain text when it is not in the list", () => {
    render(<App />);
    expect(screen.queryByRole("button", { name: "DrinkCard" })).toBeNull();
    act(() => useEditor.setState({ projectSymbols: { packageName: "w", components: [{ id: "component:lib/a.dart#DrinkCard", name: "DrinkCard" }], screens: [], colors: [] } as never }));
    fireEvent.click(within(screen.getByRole("complementary", { name: "Properties" })).getByRole("button", { name: "DrinkCard" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "revealSymbol", symbolId: "component:lib/a.dart#DrinkCard" });
  });

  it("the canvas shows the start with its step and a running clock, also over an old picture", () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      receive({ kind: "connection", state: { mode: "none", busy: "Starting app on Chrome…", starting: { step: "Building your app…", elapsedMs: 12_000 } } });
      const canvas = document.querySelector<HTMLElement>("[data-canvas-viewport]")!;
      expect(canvas.textContent).toContain("Starting app on Chrome…");
      expect(canvas.textContent).not.toContain("Start your app");
      expect(within(canvas).getByRole("status").textContent).toBe("Building your app…");
      expect(within(canvas).getByText("12 s")).toBeTruthy();
      act(() => void vi.advanceTimersByTime(3000));
      expect(within(canvas).getByText("15 s")).toBeTruthy();
      expect(within(canvas).queryByAltText("Running app")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the picture's kind is plain words, the hint is not cut off, and the collapse button has its own room", () => {
    seed([], rec("t", "Card", { editKind: "repeated", repeatCount: 4 }));
    render(<App />);
    expect(document.querySelector("footer .codicon-device-camera")).toBeNull();
    expect(screen.getByText("Still picture").closest("button")).toBeNull();
    expect(screen.getByRole("note").className).not.toMatch(/truncate/);
    const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapse.closest(".opacity-0")).toBeNull();
    for (const tip of screen.getByRole("group", { name: "Zoom" }).querySelectorAll("[role=tooltip]")) expect(tip.className).toContain("bottom-full");
  });
});
