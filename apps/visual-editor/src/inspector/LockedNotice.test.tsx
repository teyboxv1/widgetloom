import type { WidgetRecord } from "@widgetloom/protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { Inspector } from "./Inspector";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const why = "Widgetloom can't change an InkWell here. Select a widget inside or around it, or change it in the code.";
const rec = (runtimeId: string, widgetType: string, children: string[] = [], parentRuntimeId?: string, editable = true): WidgetRecord => ({
  runtimeId, widgetType, children, parentRuntimeId, createdByLocalProject: true, editable, editKind: editable ? "editable" : "unsupported",
  supportedOperations: [], source: { file: "/w/lib/a.dart", line: 1, column: 1 }, ...(editable ? {} : { unsupportedReason: why }),
});
const show = (...list: WidgetRecord[]) =>
  useEditor.setState({
    busy: false, selecting: undefined, records: Object.fromEntries(list.map((r) => [r.runtimeId, r])), rootIds: [list[0].runtimeId],
    selection: { runtimeId: "ink", properties: [] }, sourcePhase: "unresolved",
    // The code reader says nearly the same: that is the second sentence people saw.
    sourceInfo: { kind: "sourceInfo", seq: 1, runtimeId: "ink", ok: false, file: "a.dart", elapsedMs: 1, status: "unresolved", error: { code: "unsupportedWidget", message: "Widgetloom can't change an InkWell." } } as never,
  });

describe("the panel for a widget that can't be changed", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  it("says why once and selects the editable widget inside", () => {
    show(rec("pad", "Padding", ["ink"]), rec("ink", "InkWell", ["tap"], "pad", false), rec("tap", "GestureDetector", ["box"], "ink", false), rec("box", "Container", [], "tap"));
    render(<Inspector />);
    expect(screen.getAllByText(/InkWell here|an InkWell\.|could not be read/)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Select Container inside" }));
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "box" });
  });

  it("with more than one widget inside, or none, it offers the editable one around it", () => {
    show(rec("pad", "Padding", ["tap"]), rec("tap", "GestureDetector", ["ink"], "pad", false), rec("ink", "InkWell", ["a", "b"], "tap", false), rec("a", "Text", [], "ink"), rec("b", "Text", [], "ink"));
    render(<Inspector />);
    fireEvent.click(screen.getByRole("button", { name: "Select Padding around it" }));
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "pad" });
  });

  it("offers nothing when there is no such widget", () => {
    show(rec("ink", "InkWell", [], undefined, false));
    render(<Inspector />);
    expect(screen.queryByRole("button", { name: /^Select / })).toBeNull();
  });
});
