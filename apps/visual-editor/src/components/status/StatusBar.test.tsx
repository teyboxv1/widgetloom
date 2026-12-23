import type { TransformResult } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { send } from "../../vscode";
import { useEditor } from "../../store";
import { CanvasStrips } from "./CanvasStrips";
import { StatusBar } from "./StatusBar";

vi.mock("../../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ok: TransformResult = {
  ok: true,
  file: "/w/lib/a.dart",
  sourceSha256: "a",
  newSha256: "b",
  target: { widgetType: "Padding", line: 3, column: 5, source: "Padding(" },
  edits: [{ offset: 1, length: 1, replacement: "2" }],
  changedLines: 1,
  diff: "",
  elapsedMs: 1,
};

describe("status notice", () => {
  afterEach(cleanup);

  it("keeps a failed reload distinct from a saved edit, with the compiler output behind a disclosure", () => {
    const detail = `${"x".repeat(160)} UNIQUE_COMPILER_TOKEN`;
    useEditor.setState({ busy: false, connection: { mode: "launched" }, status: undefined, selection: undefined });
    useEditor.getState().receive({ kind: "applied", action: "apply", label: "Padding → 20", result: ok, reloadError: detail });
    render(<><CanvasStrips /><StatusBar /></>);
    expect(screen.getByText("The app didn't update")).toBeTruthy();
    expect(screen.queryByText(/UNIQUE_COMPILER_TOKEN/)).toBeNull();
    expect(screen.getByRole("button", { name: "Retry reload" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hot restart" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo it" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByText(/UNIQUE_COMPILER_TOKEN/)).toBeTruthy();
    expect(screen.getByText(/saved the file, but hot reload failed/)).toBeTruthy();
  });
});

describe("Flutter errors after a change (UX-003)", () => {
  afterEach(cleanup);
  const appError = { fresh: true, summary: "BoxConstraints forces an infinite width.", where: "Container, home.dart:42", more: 2 };
  const start = () => useEditor.setState({ busy: true, connection: { mode: "launched" }, status: undefined, selection: undefined, stalePicture: undefined });

  it("is an error with Undo, never a success", () => {
    start();
    useEditor.getState().receive({ kind: "applied", action: "apply", label: "Container width → fill", result: ok, reloadMs: 20, appError });
    render(<><CanvasStrips /><StatusBar /></>);
    expect(useEditor.getState().status?.tone).toBe("error");
    expect(screen.getByText("This change caused an error in the app")).toBeTruthy();
    expect(screen.getByText(/The app now reports: BoxConstraints forces an infinite width\. \(Container, home\.dart:42\) — and 2 more errors/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo it" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry reload" })).toBeNull();
  });

  it("an older error is mentioned without blaming the change", () => {
    start();
    useEditor.getState().receive({ kind: "applied", action: "apply", label: "X", result: ok, appError: { ...appError, fresh: false } });
    expect(useEditor.getState().status).toMatchObject({ tone: "info", text: expect.stringContaining("had before this change") });
    expect(useEditor.getState().status?.offerUndo).toBeUndefined();
  });

  it("a late one replaces the success, but not while the next change runs", () => {
    start();
    useEditor.getState().receive({ kind: "applied", action: "redo", label: "X", result: ok, reloadMs: 1 });
    expect(useEditor.getState().status?.tone).toBe("success");
    useEditor.getState().receive({ kind: "appError", action: "redo", label: "X", error: appError });
    expect(useEditor.getState().status).toMatchObject({ tone: "error", offerUndo: true });
    useEditor.setState({ busy: true, status: undefined });
    useEditor.getState().receive({ kind: "appError", action: "redo", label: "X", error: appError });
    expect(useEditor.getState().status).toBeUndefined();
  });

  it("a queued change is not sent after a new error", () => {
    start();
    vi.mocked(send).mockClear();
    useEditor.setState({ queue: [(id) => ({ type: "deleteWidget", widgetId: id })] });
    useEditor.getState().receive({ kind: "applied", action: "apply", runtimeId: "a", label: "X", result: ok, appError });
    expect(send).not.toHaveBeenCalled();
    expect(useEditor.getState().queue).toEqual([]);
  });

  it("the bar says when the picture is out of date", () => {
    useEditor.setState({ busy: false, connection: { mode: "launched" }, status: undefined, frame: { frameId: 1, pngBase64: "", logicalWidth: 1, logicalHeight: 1 } });
    useEditor.getState().receive({ kind: "picture", stale: { reason: "hidden", text: "old" } });
    render(<><CanvasStrips /><StatusBar /></>);
    expect(screen.getByText("Picture out of date").getAttribute("title")).toBe("old");
    expect(screen.queryByText("Still picture")).toBeNull();
    act(() => useEditor.getState().receive({ kind: "picture" }));
    expect(screen.queryByText("Picture out of date")).toBeNull();
    expect(screen.getByText("Still picture")).toBeTruthy();
  });
});

describe("5G status bar", () => {
  afterEach(cleanup);

  it("names the phase while the host works, in a live region", () => {
    useEditor.setState({ busy: true, status: undefined, preview: undefined, transaction: undefined, connection: { mode: "launched" } });
    render(<><CanvasStrips /><StatusBar /></>);
    expect(screen.getByText("Working…")).toBeTruthy();
    act(() => useEditor.getState().receive({ kind: "transaction", phase: "validating" }));
    expect(screen.getByText("Validating…")).toBeTruthy();
    act(() => useEditor.getState().receive({ kind: "transaction", phase: "applying", label: "Padding → 20" }));
    expect(screen.getByText("Saving…").getAttribute("title")).toBe("Padding → 20");
    act(() => useEditor.getState().receive({ kind: "transaction", phase: "reloading", label: "Padding → 20" }));
    expect(screen.getByText("Reloading the app…").closest("[aria-live]")).toBeTruthy();
    act(() => useEditor.getState().receive({ kind: "applied", action: "apply", label: "Padding → 20", result: ok, reloadMs: 200 }));
    expect(screen.queryByText(/Reloading/)).toBeNull();
    expect(screen.getByText(/hot reload 200 ms/)).toBeTruthy();
  });

  it("code under review says it is not applied, and Apply / Discard act on it", () => {
    vi.mocked(send).mockClear();
    useEditor.setState({ busy: false, status: undefined, transaction: undefined, previewBeforeApply: true });
    act(() => useEditor.getState().receive({ kind: "preview", previewId: 3, runtimeId: "p", label: "Padding → 20", result: ok }));
    render(<><CanvasStrips /><StatusBar /></>);
    expect(screen.getByRole("region", { name: "Code to review" }).textContent).toMatch(/Code to review · Padding → 20 · 1 line · not applied yet/);
    expect(screen.getByText("Code first")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Apply/ }));
    expect(send).toHaveBeenCalledWith({ kind: "applyPreview", previewId: 3 });
    act(() => useEditor.setState({ busy: false }));
    fireEvent.click(screen.getByRole("button", { name: /Discard/ }));
    expect(screen.queryByRole("region", { name: "Code to review" })).toBeNull();
  });
});

