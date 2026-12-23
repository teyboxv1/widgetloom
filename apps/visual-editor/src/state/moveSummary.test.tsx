import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Inspector } from "../inspector/Inspector";
import { useEditor } from "../store";
import { useMoveSummary } from "./moveSummary";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const rec: WidgetRecord = {
  runtimeId: "t",
  widgetType: "Text",
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "C:/w/lib/a.dart", line: 3, column: 5 },
};

describe("move summary card", () => {
  afterEach(() => {
    cleanup();
    act(() => useMoveSummary.getState().set(undefined));
  });

  it("shows from, to and position only while a move is in progress", () => {
    useEditor.setState({ records: { t: rec }, selection: { runtimeId: "t", properties: [], textDirection: "ltr" }, busy: false });
    render(<Inspector />);
    expect(screen.queryByRole("region", { name: "Move widget" })).toBeNull();
    act(() => useMoveSummary.getState().set({ widget: "Text", from: "Row", to: "Column", position: "After Title" }));
    const card = screen.getByRole("region", { name: "Move widget" });
    expect(card.textContent).toContain("Move Text");
    expect(card.textContent).toContain("Row");
    expect(card.textContent).toContain("Column");
    expect(card.textContent).toContain("After Title");
    act(() => useMoveSummary.getState().set({ widget: "Text", from: "Row", note: "Stack can't take it" }));
    expect(screen.getByText("Stack can't take it")).toBeTruthy();
  });
});
