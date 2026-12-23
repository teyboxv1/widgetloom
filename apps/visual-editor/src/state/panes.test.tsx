import type { WidgetRecord } from "@widgetloom/protocol";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { useShortcuts } from "../components/Shortcuts";
import { useSidebar } from "../sidebar/model";
import { useEditor } from "../store";
import { useView } from "./view";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

// The full App lays out panels with ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const rec = (runtimeId: string, widgetType: string, children: string[] = [], parentRuntimeId?: string): WidgetRecord => ({
  runtimeId,
  widgetType,
  children,
  parentRuntimeId,
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: ["setText"],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
});

/** Where the keyboard focus is, in the words of the shortcut list. */
function at(): string {
  const el = document.activeElement;
  if (el?.hasAttribute("data-canvas-viewport")) return "canvas";
  const pane = el?.closest("[data-pane]")?.getAttribute("data-pane") ?? "nowhere";
  return el?.getAttribute("role") === "treeitem" ? `${pane}: ${el.getAttribute("aria-label")}` : pane;
}
const jump = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: "j", code: "KeyJ", altKey: true, shiftKey });

describe("Alt+J moves the keyboard focus between the panes", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1400, configurable: true });
    const { panels } = useView.getState();
    useView.setState({ narrow: false, drawer: undefined, panels: { left: { ...panels.left, collapsed: false }, right: { ...panels.right, collapsed: false } } });
    useSidebar.setState({ layersOpen: true });
    useShortcuts.setState({ open: false });
    useEditor.setState({ records: { col: rec("col", "Column", ["text"]), text: rec("text", "Text", [], "col") }, rootIds: ["col"], selection: { runtimeId: "text" }, preview: undefined });
  });
  afterEach(cleanup);

  it("Layers (on the selected row), canvas, Design, and around; Shift goes back", () => {
    render(<App />);
    const seen = [1, 2, 3, 4].map(() => (jump(), at()));
    expect(seen).toEqual(["layers: Text", "canvas", "design", "layers: Text"]);
    jump(true);
    expect(at()).toBe("design");
  });

  it("works from inside a field, and opens closed panels", () => {
    render(<App />);
    const { togglePanel } = useView.getState();
    togglePanel("left");
    togglePanel("right");
    useSidebar.setState({ layersOpen: false });
    jump();
    expect(at()).toBe("layers: Text");
    document.querySelector<HTMLInputElement>("[aria-label='Search widgets']")!.focus();
    jump();
    expect(at()).toBe("canvas");
    jump();
    expect(at()).toBe("design");
  });

  it("passes over the Design panel when nothing is selected", () => {
    useEditor.setState({ selection: undefined });
    render(<App />);
    jump();
    jump();
    expect(at()).toBe("canvas");
    jump();
    expect(at()).toBe("layers: Column");
  });

  it("uses the drawers in a small window", () => {
    Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
    render(<App />);
    jump();
    expect(at()).toBe("layers: Text");
    jump();
    expect([at(), useView.getState().drawer]).toEqual(["canvas", undefined]);
    jump();
    expect([at(), useView.getState().drawer]).toEqual(["design", "right"]);
  });

  it("leaves an open dialog alone", () => {
    useShortcuts.setState({ open: true });
    render(<App />);
    const before = document.activeElement;
    jump();
    expect(document.activeElement).toBe(before);
  });
});
