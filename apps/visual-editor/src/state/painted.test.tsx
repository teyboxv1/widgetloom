import type { WidgetRecord } from "@widgetloom/protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { useContextMenu } from "../context-menu/ContextMenu";
import { usePalette } from "../insertion/state";
import { LayersPanel } from "../layers/LayersPanel";
import { useEditor } from "../store";
import { send } from "../vscode";
import { notShowingReason } from "./painted";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const record = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "/w/lib/cart_screen.dart", line: 1, column: 1 },
  ...r,
});
const message = "This is on CartScreen, which is not showing. Open it in the app to edit it here.";

function seed(painted: boolean) {
  const layout = painted ? { box: [0, 0, 100, 40], visible: [0, 0, 100, 40] } : { box: [0, 0, 100, 40], visible: [0, 0, 0, 0], painted: false };
  useEditor.setState({
    busy: false,
    status: undefined,
    rootIds: ["cart"],
    records: {
      cart: record({ runtimeId: "cart", widgetType: "CartScreen", children: ["col"] }),
      col: record({ runtimeId: "col", widgetType: "Column", parentRuntimeId: "cart", children: ["a", "b"], supportedOperations: ["reorderChild", "insertWidget"] }),
      a: record({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "col", supportedOperations: ["deleteWidget", "wrapWidget"] }),
      b: record({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "col" }),
    },
    projectSymbols: { screens: [{ name: "CartScreen", file: "/w/lib/cart_screen.dart", line: 1, reasons: [] }], components: [], colors: [] } as never,
    layout: { rects: { cart: layout, col: layout, a: layout, b: layout } as never, view: { devicePixelRatio: 1, physicalWidth: 100, physicalHeight: 100 } },
    selection: { runtimeId: "a" },
  });
}

// jsdom has no ResizeObserver; the canvas measures itself with one.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const applied = () => vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyOperation" || m.kind === "previewOperation");

describe("edits of a widget that is not showing", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(() => {
    cleanup();
    usePalette.getState().close();
    useContextMenu.setState({ open: undefined, returnFocus: undefined });
    useEditor.setState({ selection: undefined, records: {}, rootIds: [], layout: undefined, projectSymbols: undefined, status: undefined });
  });

  it("names the hidden screen, the screen itself, or neither when the widget is hidden inside the showing one", () => {
    seed(false);
    expect(notShowingReason(useEditor.getState(), "a")).toBe(message);
    expect(notShowingReason(useEditor.getState(), "cart")).toBe("CartScreen is not showing. Open it in the app to edit it here.");
    const s = useEditor.getState();
    const cartPainted = { ...s, layout: { ...s.layout!, rects: { ...s.layout!.rects, cart: { box: [0, 0, 1, 1], visible: [0, 0, 1, 1] } } } } as typeof s;
    expect(notShowingReason(cartPainted, "a")).toBe("This Text is not showing in the app right now. Show it in the app to edit it here.");
    seed(true);
    expect(notShowingReason(useEditor.getState(), "a")).toBeUndefined();
  });

  it("I (insert and wrap) and Shift+F10 say so instead of opening", () => {
    seed(false);
    render(<App />);
    fireEvent.keyDown(document.body, { key: "i" });
    expect(usePalette.getState().open).toBeUndefined();
    expect(useEditor.getState().status?.text).toBe(message);
    fireEvent.keyDown(document.body, { key: "F10", shiftKey: true });
    expect(useContextMenu.getState().open).toBeUndefined();
  });

  it("I opens the palette when the widget is showing", () => {
    seed(true);
    render(<App />);
    fireEvent.keyDown(document.body, { key: "i" });
    expect(usePalette.getState().open?.runtimeId).toBe("a");
  });

  it("Alt+Down in Layers moves only what is showing", () => {
    seed(false);
    const view = render(<LayersPanel />);
    const row = () => view.container.querySelector<HTMLElement>("[data-id=a]")!;
    fireEvent.keyDown(row(), { key: "ArrowDown", altKey: true });
    expect(applied()).toHaveLength(0);
    expect(screen.getByText(message)).toBeTruthy();
    view.unmount();
    seed(true);
    const again = render(<LayersPanel />);
    fireEvent.keyDown(again.container.querySelector<HTMLElement>("[data-id=a]")!, { key: "ArrowDown", altKey: true });
    expect(applied()).toHaveLength(1);
  });
});
