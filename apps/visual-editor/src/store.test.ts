import type { TransformResult } from "@widgetloom/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "./store";
import { send } from "./vscode";

vi.mock("./vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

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

describe("reload recovery", () => {
  beforeEach(() => {
    vi.mocked(send).mockClear();
    useEditor.setState({ busy: false, status: undefined, queue: [] });
  });

  it("a saved edit whose reload failed offers Retry and Undo", () => {
    useEditor.getState().receive({ kind: "applied", action: "apply", label: "Padding → 20", result: ok, reloadError: "compile error" });
    const status = useEditor.getState().status!;
    expect(status.tone).toBe("error");
    expect(status.offerRetry).toBe(true);
    expect(status.offerUndo).toBe(true);
  });

  it("an undo whose reload failed offers Retry but not Undo", () => {
    useEditor.getState().receive({ kind: "applied", action: "undo", label: "Padding → 20", result: ok, reloadError: "x" });
    expect(useEditor.getState().status).toMatchObject({ offerRetry: true, offerUndo: false });
  });

  it("retry and restart mark the editor busy until the host answers", () => {
    useEditor.getState().runCommand("retryReload");
    expect(useEditor.getState().busy).toBe(true);
    expect(send).toHaveBeenCalledWith({ kind: "command", command: "retryReload" });

    useEditor.getState().receive({ kind: "reloaded", action: "reload", ms: 412 });
    expect(useEditor.getState().busy).toBe(false);
    expect(useEditor.getState().status).toMatchObject({ tone: "success", text: "Hot reload done · 412 ms" });

    useEditor.getState().runCommand("hotRestart");
    useEditor.getState().receive({ kind: "reloaded", action: "restart", error: "boom" });
    expect(useEditor.getState().status).toMatchObject({ tone: "error", text: "Hot restart failed: boom", offerRetry: true });
    expect(useEditor.getState().busy).toBe(false);
  });

  it("runtime commands don't block editing", () => {
    useEditor.getState().runCommand("refresh");
    expect(useEditor.getState().busy).toBe(false);
  });
});

describe("selection", () => {
  const column = {
    runtimeId: "c",
    widgetType: "Column",
    children: [],
    createdByLocalProject: true,
    editable: true,
    editKind: "editable" as const,
    supportedOperations: [],
  };
  beforeEach(() => {
    vi.mocked(send).mockClear();
    useEditor.setState({ busy: false, status: undefined, selection: { runtimeId: "p" }, records: { c: column } });
  });

  it("clearing tells the host, so it stops re-selecting after refreshes", () => {
    useEditor.getState().clearSelection();
    expect(useEditor.getState().selection).toBeUndefined();
    expect(send).toHaveBeenCalledWith({ kind: "clearSelection" });
    useEditor.getState().clearSelection();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("selecting the current widget again sends nothing", () => {
    useEditor.getState().select("p");
    expect(send).not.toHaveBeenCalled();
    useEditor.getState().select("c");
    expect(send).toHaveBeenCalledWith({ kind: "selectWidget", runtimeId: "c" });
  });

  it("a lost selection says what happened and names the ancestor that is selected instead", () => {
    useEditor.getState().receive({ kind: "selectionLost", widgetType: "Padding", ancestorRuntimeId: "c" });
    expect(useEditor.getState().selection).toBeUndefined();
    expect(useEditor.getState().status?.text).toBe(
      "The Padding is gone after the change; selected Column, the closest widget around it that is still there.",
    );
  });

  it("doesn't hide an edit's own outcome", () => {
    useEditor.setState({ busy: true });
    useEditor.getState().receive({ kind: "selectionLost", widgetType: "Padding" });
    expect(useEditor.getState().status).toBeUndefined();
  });
});

describe("source inspection", () => {
  const fresh = {
    kind: "sourceInfo" as const,
    seq: 2,
    runtimeId: "pad",
    ok: true as const,
    file: "a.dart",
    sourceSha256: "abc",
    elapsedMs: 4,
    status: "resolved" as const,
    target: { widgetType: "Padding", libraryUri: "package:flutter/widgets.dart", offset: 1, end: 2, line: 1, column: 1, constContext: false },
    operations: ["setPadding"],
    unavailable: [],
    properties: [],
  };

  beforeEach(() => {
    useEditor.setState({ selection: { runtimeId: "pad" }, sourceInfo: undefined, sourceSeq: 0, sourceFloor: 0, sourcePhase: "idle" });
  });

  it("keeps the newest inspection for the current widget and drops the rest", () => {
    useEditor.getState().receive(fresh);
    expect(useEditor.getState().sourceInfo?.seq).toBe(2);
    useEditor.getState().receive({ ...fresh, seq: 1 });
    expect(useEditor.getState().sourceInfo?.seq).toBe(2);
    useEditor.getState().receive({ ...fresh, seq: 3, runtimeId: "other" });
    expect(useEditor.getState().sourceInfo?.runtimeId).toBe("pad");
    useEditor.getState().receive({ kind: "selection", runtimeId: "pad" });
    expect(useEditor.getState().sourceInfo).toBeUndefined();
    expect(useEditor.getState().sourcePhase).toBe("loading");
  });

  it("a stale notice drops the current classification and ignores that same response", () => {
    useEditor.getState().receive(fresh);
    useEditor.getState().receive({ kind: "sourcePhase", runtimeId: "pad", phase: "stale" });
    expect(useEditor.getState().sourceInfo).toBeUndefined();
    expect(useEditor.getState().sourcePhase).toBe("stale");
    useEditor.getState().receive(fresh);
    expect(useEditor.getState().sourceInfo).toBeUndefined();
    useEditor.getState().receive({ ...fresh, seq: 3 });
    expect(useEditor.getState().sourceInfo?.seq).toBe(3);
    expect(useEditor.getState().sourcePhase).toBe("resolved");
  });

  it("a failed inspection stays failed and does not look resolved", () => {
    useEditor.getState().receive({
      kind: "sourceInfo",
      seq: 1,
      runtimeId: "pad",
      ok: false,
      file: "a.dart",
      status: "unresolved",
      elapsedMs: 0,
      error: { code: "unresolvedWidget", message: "could not resolve" },
    });
    expect(useEditor.getState().sourcePhase).toBe("unresolved");
    useEditor.getState().receive({
      kind: "sourceInfo",
      seq: 2,
      runtimeId: "pad",
      ok: false,
      file: "a.dart",
      status: "notFound",
      elapsedMs: 0,
      error: { code: "fileNotFound", message: "missing" },
    });
    expect(useEditor.getState().sourcePhase).toBe("failed");
  });
});

describe("5G transactions and preview-before-applying", () => {
  const op = { type: "setPadding", widgetId: "p", value: { left: 1, top: 1, right: 1, bottom: 1 } } as const;
  beforeEach(() => {
    vi.mocked(send).mockClear();
    useEditor.setState({ selecting: undefined, busy: false, status: undefined, queue: [], preview: undefined, transaction: undefined, previewBeforeApply: false, connection: { mode: "launched" } });
  });

  it("requestApply applies directly, or previews when the setting is on", () => {
    useEditor.getState().requestApply(op);
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: op });
    expect(useEditor.getState().busy).toBe(true);
    useEditor.getState().receive({ kind: "settings", previewBeforeApply: true });
    useEditor.setState({ busy: false });
    useEditor.getState().requestApply(op);
    expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: op });
  });

  it("a one-step canvas gesture previews too; a longer sequence still applies step by step", () => {
    useEditor.setState({ previewBeforeApply: true });
    useEditor.getState().applySequence("p", [(id) => ({ ...op, widgetId: id })]);
    expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: op });
    useEditor.setState({ busy: false });
    useEditor.getState().applySequence("p", [(id) => ({ ...op, widgetId: id }), (id) => ({ ...op, widgetId: id })]);
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: op });
  });

  it("applyPreview sends the previewed id once, and only for a diff that can apply", () => {
    useEditor.getState().receive({ kind: "preview", previewId: 7, runtimeId: "p", label: "Padding", result: ok });
    useEditor.getState().applyPreview();
    useEditor.getState().applyPreview();
    expect(vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyPreview")).toEqual([[{ kind: "applyPreview", previewId: 7 }]]);
    useEditor.getState().receive({ kind: "preview", previewId: 8, runtimeId: "p", label: "x", result: { ok: false, file: "a", elapsedMs: 1, error: { code: "nonLiteralValue", message: "no" } } });
    expect(useEditor.getState()).toMatchObject({ busy: false, preview: undefined, status: { tone: "error" } });
    useEditor.getState().applyPreview();
    expect(vi.mocked(send).mock.calls.filter(([m]) => m.kind === "applyPreview")).toHaveLength(1);
  });

  it("phases are shown while busy and cleared by every outcome", () => {
    const outcomes = [
      { kind: "applied", action: "apply", label: "x", result: ok, reloadMs: 300 },
      { kind: "reloaded", action: "reload", ms: 1 },
      { kind: "preview", previewId: 1, runtimeId: "p", label: "x", result: ok },
      { kind: "error", message: "boom" },
    ] as const;
    for (const outcome of outcomes) {
      useEditor.getState().receive({ kind: "transaction", phase: "reloading", label: "x" });
      expect(useEditor.getState().transaction).toEqual({ phase: "reloading", label: "x" });
      useEditor.getState().receive(outcome);
      expect(useEditor.getState().transaction).toBeUndefined();
    }
  });

  it("only a finished reload is reported as the app updating", () => {
    useEditor.getState().receive({ kind: "applied", action: "apply", label: "Padding → 20", result: ok, reloadMs: 210 });
    expect(useEditor.getState().status?.text).toBe("Applied: Padding → 20 · 1 line · hot reload 210 ms");
    useEditor.setState({ connection: { mode: "none" } });
    useEditor.getState().receive({ kind: "applied", action: "apply", label: "Padding → 20", result: ok });
    expect(useEditor.getState().status?.text).toMatch(/saved \(no app connected, so nothing reloaded\)/);
  });
});

describe("6A shared edits", () => {
  const op = { type: "setPadding", widgetId: "p", value: { left: 1, top: 1, right: 1, bottom: 1 } } as const;
  const record = (editKind: "editable" | "repeated", repeatCount?: number) => ({
    runtimeId: "p", widgetType: "Padding", children: [], createdByLocalProject: true, editable: true, editKind, supportedOperations: ["setPadding"], repeatCount,
  });
  beforeEach(() => {
    vi.mocked(send).mockClear();
    useEditor.setState({ busy: false, status: undefined, queue: [], preview: undefined, previewBeforeApply: false, connection: { mode: "launched" } });
  });

  it("an edit of a widget built several times is previewed even with the setting off", () => {
    useEditor.setState({ records: { p: record("repeated", 4) } });
    useEditor.getState().requestApply(op);
    expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: op });
    useEditor.setState({ busy: false });
    useEditor.getState().applySequence("p", [(id) => ({ ...op, widgetId: id })]);
    expect(send).toHaveBeenLastCalledWith({ kind: "previewOperation", operation: op });
  });

  it("a single widget is applied directly", () => {
    useEditor.setState({ records: { p: record("editable") } });
    useEditor.getState().requestApply(op);
    expect(send).toHaveBeenLastCalledWith({ kind: "applyOperation", operation: op });
  });

  it("a preview the host chose instead of applying stops the rest of a sequence", () => {
    useEditor.setState({ busy: true, queue: [(id) => ({ ...op, widgetId: id })] });
    useEditor.getState().receive({ kind: "preview", previewId: 1, runtimeId: "p", label: "Padding · all 4", result: ok });
    expect(useEditor.getState().queue).toEqual([]);
    expect(useEditor.getState().busy).toBe(false);
  });
});
