import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { send } from "../vscode";
import { classNameProblem, ComponentSection, parameterNameProblem, suggestedParameterName } from "./ComponentSection";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const text: WidgetRecord = {
  runtimeId: "t1",
  widgetType: "Text",
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: ["setText"],
  source: { file: "C:/w/lib/screens/home_screen.dart", line: 80, column: 15 },
};

const component = {
  className: "PromoBanner",
  kind: "stateless" as const,
  parameters: [{ argument: "text", text: "'Buy one, get one free'", type: "String" }],
};

function show(withComponent: boolean) {
  useEditor.setState({
    busy: false,
    preview: undefined,
    previewBeforeApply: false,
    records: { t1: text },
    selection: { runtimeId: "t1", properties: [], size: { width: 200, height: 20 }, textDirection: "ltr" },
    sourcePhase: "resolved",
    sourceSeq: 1,
    sourceFloor: 0,
    sourceInfo: {
      kind: "sourceInfo",
      seq: 1,
      runtimeId: "t1",
      ok: true,
      file: "a.dart",
      sourceSha256: "abc",
      elapsedMs: 3,
      status: "resolved",
      target: { widgetType: "Text", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 8, line: 80, column: 15, constContext: false },
      operations: ["setText"],
      unavailable: [],
      properties: [],
      ...(withComponent ? { component } : {}),
    },
  });
  render(<ComponentSection record={text} />);
}

describe("ComponentSection (S7)", () => {
  beforeEach(() => vi.mocked(send).mockClear());
  afterEach(cleanup);

  it("validates names before sending", () => {
    expect(classNameProblem("")).toBe("Type a name");
    expect(classNameProblem("promo")).toMatch(/starting with a capital letter/);
    expect(classNameProblem("PromoBanner")).toBeUndefined();
    expect(parameterNameProblem("Title")).toMatch(/starting with a small letter/);
    expect(parameterNameProblem("child")).toMatch(/already uses child/);
    expect(parameterNameProblem("title", component)).toBeUndefined();
    expect(suggestedParameterName("text")).toBe("label");
    expect(suggestedParameterName("color")).toBe("color");
  });

  it("creates a component from the selection", () => {
    show(false);
    expect(screen.queryByText(/Inside/)).toBeNull();
    const button = screen.getByRole("button", { name: "Create component" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("New component name"), { target: { value: "PromoBanner" } });
    fireEvent.click(button);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "previewOperation", operation: { type: "extractWidget", widgetId: "t1", name: "PromoBanner" } }),
    );
  });

  it("makes a literal a parameter of the component around the widget", () => {
    show(true);
    expect(screen.getByText("PromoBanner")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make text a parameter…" }));
    expect(screen.getByRole("form", { name: "Add parameter to PromoBanner" })).toBeTruthy();
    const name = screen.getByLabelText("Parameter name for text");
    expect(name).toHaveProperty("value", "label");
    fireEvent.change(name, { target: { value: "title" } });
    fireEvent.click(screen.getByRole("button", { name: "Make text a parameter" }));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "previewOperation",
        operation: { type: "addComponentParameter", widgetId: "t1", argument: "text", name: "title" },
      }),
    );
    expect(screen.getByText("+ required this.title,")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Add parameter to PromoBanner" })).toBeNull();
  });

  it("says under the name why it can't be used", () => {
    show(false);
    const name = screen.getByLabelText("New component name");
    expect(name.getAttribute("aria-describedby")).toBeNull();
    fireEvent.change(name, { target: { value: "promo" } });
    expect(document.getElementById(name.getAttribute("aria-describedby")!)?.textContent).toMatch(/starting with a capital letter/);
  });

  it("Enter applies the code on show; another name closes it first", () => {
    show(false);
    const name = screen.getByLabelText("New component name") as HTMLInputElement;
    const review = (previewId: number) =>
      act(() => useEditor.getState().receive({ kind: "preview", previewId, runtimeId: "t1", label: "x", result: { ok: true, edits: [{ offset: 0, length: 0, replacement: "x" }], diff: "" } as never }));
    fireEvent.change(name, { target: { value: "Promo" } });
    fireEvent.submit(name.form!);
    expect(name.readOnly).toBe(true);
    review(1);
    fireEvent.change(name, { target: { value: "Banner" } });
    expect(useEditor.getState().preview).toBeUndefined();
    // The form asks for the code of the new name.
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(true);
    fireEvent.submit(name.form!);
    expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: { type: "extractWidget", widgetId: "t1", name: "Banner" } });
    review(2);
    expect(fireEvent.keyDown(name, { key: "Enter", repeat: true })).toBe(false);
    expect(useEditor.getState().busy).toBe(false);
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(false);
    expect(send).toHaveBeenLastCalledWith({ kind: "applyPreview", previewId: 2 });
  });

  it("hides on widgets outside the project", () => {
    useEditor.setState({ records: {} });
    const { container } = render(<ComponentSection record={{ ...text, createdByLocalProject: false }} />);
    expect(container.textContent).toBe("");
  });
});
