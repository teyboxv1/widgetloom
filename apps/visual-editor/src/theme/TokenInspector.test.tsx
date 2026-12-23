import type { ProjectSymbols, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { Inspector } from "../inspector/Inspector";
import { impactedWidgets, useTokenFocus } from "./tokenFocus";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const rec = (runtimeId: string, line: number, column = 9, file = "C:\\w\\brew\\lib\\screens\\home.dart"): WidgetRecord => ({
  runtimeId,
  widgetType: "Container",
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file, line, column },
});

const caramel = {
  id: "color:lib/theme.dart#BrewColors.caramel",
  name: "BrewColors.caramel",
  owner: "BrewColors",
  field: "caramel",
  relPath: "lib/theme.dart",
  line: 8,
  column: 16,
  value: "#FFC67C4E",
  source: "Color(0xFFC67C4E)",
  uses: 3,
  sites: [
    { relPath: "lib/screens/home.dart", line: 22, column: 30 },
    { relPath: "lib/screens/home.dart", line: 41, column: 20 },
    { relPath: "lib/widgets/chip.dart", line: 5, column: 12 },
  ],
};
const symbols: ProjectSymbols = { packageName: "brew_app", components: [], screens: [], colors: [caramel], colorSchemeRoles: [], fileCount: 3, elapsedMs: 1 };

describe("theme workspace", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    useEditor.setState({
      busy: false,
      preview: undefined,
      previewBeforeApply: false,
      records: { a: rec("a", 20), b: rec("b", 40), c: rec("c", 60) },
      selection: undefined,
      projectSymbols: symbols,
    });
    act(() => useTokenFocus.getState().focus(caramel.id));
  });
  afterEach(() => {
    cleanup();
    act(() => useTokenFocus.getState().focus(undefined));
  });

  it("maps each use to the widget created just before it in that file", () => {
    const ids = impactedWidgets(useEditor.getState().records, caramel.sites);
    expect([...ids].sort()).toEqual(["a", "b"]);
  });

  it("shows the token, its uses and widgets on screen; a new value previews setTokenValue", () => {
    render(<Inspector />);
    expect(screen.getByText("caramel")).toBeTruthy();
    expect(screen.getByText("Used in 3 places · 2 on this screen")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Uses" }).textContent).toContain("screens/home.dart:22, :41");
    const apply = screen.getByRole("button", { name: "Review and apply" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "BrewColors.caramel hex" }), { target: { value: "#FFB06A3B" } });
    expect(screen.getByText("+ caramel = Color(0xFFB06A3B)")).toBeTruthy();
    fireEvent.change(screen.getByRole("slider", { name: "BrewColors.caramel opacity" }), { target: { value: "50" } });
    expect(useTokenFocus.getState().draft).toBe("#80B06A3B");
    fireEvent.click(apply);
    // The host marks a token edit as shared (every use changes), so it stops at the diff preview there.
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: { type: "setTokenValue", widgetId: "a", token: "BrewColors.caramel", value: "#80B06A3B" } });
  });

  const hex = () => screen.getByRole("textbox", { name: "BrewColors.caramel hex" }) as HTMLInputElement;
  const type = (value: string) => fireEvent.change(hex(), { target: { value } });

  it("takes six digits, with or without #, and writes all eight", () => {
    render(<Inspector />);
    expect(hex().value).toBe("#C67C4E");
    for (const text of ["#2E7D32", "2e7d32", "FF2E7D32"]) {
      vi.mocked(send).mockClear();
      act(() => useEditor.setState({ busy: false }));
      type(text);
      expect(screen.getByText("+ caramel = Color(0xFF2E7D32)")).toBeTruthy();
      fireEvent.keyDown(hex(), { key: "Enter" });
      expect(vi.mocked(send).mock.calls).toEqual([[{ kind: "applyOperation", operation: { type: "setTokenValue", widgetId: "a", token: "BrewColors.caramel", value: "#FF2E7D32" } }]]);
    }
    // The same colour written differently is no change.
    act(() => useEditor.setState({ busy: false }));
    type("ffc67c4e");
    expect((screen.getByRole("button", { name: "Review and apply" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.blur(hex());
    expect(hex().value).toBe("#C67C4E");
  });

  it("has the panel's rules for Enter, Esc and values that are no colour", () => {
    render(<Inspector />);
    act(() => hex().focus());
    type("#12345");
    expect(screen.getByText(/^Use a colour like #C67C4E/)).toBeTruthy();
    expect(hex().getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(hex(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(hex(), { key: "Escape" });
    expect(hex().value).toBe("#C67C4E");
    type("nope");
    act(() => hex().blur());
    expect(hex().value).toBe("#C67C4E");
    type("#2E7D32");
    act(() => hex().blur());
    expect(hex().value).toBe("#2E7D32");
    // Its code is on show: Enter applies that, and asks for nothing new.
    act(() => useEditor.setState({ preview: { previewId: 4, label: "", result: { ok: true, edits: [] } } as never }));
    fireEvent.keyDown(hex(), { key: "Enter" });
    expect(send).toHaveBeenLastCalledWith({ kind: "applyPreview", previewId: 4 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("lists the colours that are written out, opens one, links them all, and names its twins", () => {
    const copies = Array.from({ length: 8 }, (_, i) => ({ relPath: "lib/screens/home.dart", line: 30 + i, column: 7, text: "Color(0xFFC67C4E)" }));
    const twin = { ...caramel, id: "x", name: "BrewColors.toffee", field: "toffee" };
    act(() => useEditor.setState({ projectSymbols: { ...symbols, colors: [{ ...caramel, copies, copyCount: 8 }, twin] } }));
    render(<Inspector />);
    expect(screen.getByText("BrewColors.toffee").parentElement!.textContent).toContain("has the same value");
    const list = screen.getByRole("list", { name: "Same colour, not linked" });
    expect(list.children.length).toBe(6);
    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }));
    expect(list.children.length).toBe(8);
    fireEvent.click(screen.getByRole("button", { name: "home.dart:31" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "revealColorCopy", symbolId: caramel.id, index: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Link all 8" }));
    expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: { type: "linkColor", widgetId: "a", token: "BrewColors.caramel" } });
  });

  it("Discard drops the draft; picking a widget leaves the token", () => {
    render(<Inspector />);
    fireEvent.change(screen.getByRole("textbox", { name: "BrewColors.caramel hex" }), { target: { value: "#FF000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(useTokenFocus.getState().draft).toBeUndefined();
    act(() => useEditor.setState({ selection: { runtimeId: "b", properties: [], textDirection: "ltr" } }));
    expect(useTokenFocus.getState().tokenId).toBeUndefined();
  });
});
