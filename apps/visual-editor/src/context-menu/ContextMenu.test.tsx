import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { ContextMenu, useContextMenu } from "./ContextMenu";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
  ...r,
});

function open() {
  useEditor.setState({
    busy: false,
    history: { entries: [], cursor: 0 },
    records: {
      col: rec({ runtimeId: "col", widgetType: "Column", children: ["pad", "b"], supportedOperations: ["reorderChild", "insertWidget"] }),
      pad: rec({ runtimeId: "pad", widgetType: "Padding", parentRuntimeId: "col", supportedOperations: ["deleteWidget", "wrapWidget"] }),
      b: rec({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "col" }),
    },
  });
  act(() => useContextMenu.getState().show(10, 10, "pad"));
}

const menuItem = (name: RegExp) => screen.getByRole("menuitem", { name });

describe("context menu", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(() => {
    act(() => useContextMenu.getState().close());
    cleanup();
  });

  it("opens focused on the first item and runs an enabled one", () => {
    render(<ContextMenu />);
    open();
    expect(document.activeElement).toBe(menuItem(/Jump to Source/));
    fireEvent.click(menuItem(/^Delete/));
    expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "deleteWidget", widgetId: "pad" } });
    expect(useEditor.getState().busy).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("disabled items say why and do nothing", () => {
    render(<ContextMenu />);
    open();
    const unwrap = menuItem(/^Unwrap/);
    expect(unwrap.getAttribute("aria-disabled")).toBe("true");
    expect(unwrap.title).toBe("This can't be done with a Padding. Change it in the code.");
    fireEvent.click(unwrap);
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("keyboard: arrows move, ArrowRight opens a submenu, Escape steps back, Escape again closes", () => {
    render(<ContextMenu />);
    open();
    const menu = screen.getByRole("menu");
    const focusWrap = () => {
      for (let i = 0; i < 20 && document.activeElement?.textContent !== "Wrap With"; i++) fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    };
    focusWrap();
    expect(document.activeElement?.textContent).toBe("Wrap With");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(screen.getByRole("menu", { name: "Wrap With" })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Padding");
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(send).toHaveBeenCalledWith({ kind: "applyOperation", operation: { type: "wrapWidget", widgetId: "pad", wrapper: "Padding" } });

    open();
    focusWrap();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Wrap With" })).toBeNull();
    expect(document.activeElement?.textContent).toBe("Wrap With");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(menu.isConnected).toBe(false);
  });

  it("a pointer down outside closes it without running anything", () => {
    render(<ContextMenu />);
    open();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("closes when its widget leaves the tree", () => {
    render(<ContextMenu />);
    open();
    act(() => useEditor.setState({ records: {} }));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
