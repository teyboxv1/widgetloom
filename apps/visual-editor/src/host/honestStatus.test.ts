// @vitest-environment node
/** UX-003 and UX-006 through the extension host's real controller: what it says after an edit, and about the picture. */
import type { TransformRequest } from "@widgetloom/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN, never, rec, setArgument, startHost } from "./hostHarness";

const source = `Widget build() {
  return Row(
    children: [
      Container(width: 44),
    ],
  );
}
`;
const records = [
  rec({ runtimeId: "row", widgetType: "Row", children: ["box"], source: { file: MAIN, line: 2, column: 10 } }),
  rec({ runtimeId: "box", widgetType: "Container", parentRuntimeId: "row", source: { file: MAIN, line: 4, column: 7 }, supportedOperations: ["setDimension"] }),
];
const compute = (r: TransformRequest) => {
  const op = r.operation as { value: number | string };
  return setArgument(r, "width", op.value === "infinity" ? "infinity" : String(op.value));
};
const width = (value: number | string) => ({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "box", dimension: "width", value } });
const FORCES = { summary: "BoxConstraints forces an infinite width.", library: "rendering library", widget: "Container", file: MAIN, line: 4, repeated: false };
const OVERFLOW = { summary: "A RenderFlex overflowed by 14 pixels on the right.", library: "rendering library", repeated: false };

let h: Awaited<ReturnType<typeof startHost>>;
/** What the app reports while it reloads. */
let onReload: () => void;

/** Sends a message and lets time pass until it is dealt with. */
async function run(message: unknown, limit = 60_000): Promise<number> {
  const from = Date.now();
  let done = false;
  void h.host.handleWebviewMessage(message).then(() => (done = true));
  while (!done && Date.now() - from < limit) await vi.advanceTimersByTimeAsync(20);
  expect(done).toBe(true);
  return Date.now() - from;
}

beforeEach(async () => {
  vi.useFakeTimers();
  onReload = () => {};
  h = await startHost(source, records, {
    "engine.compute": compute,
    "session.hotReload": () => {
      onReload();
      return { message: "Reloaded", ms: 5 };
    },
  });
});
afterEach(() => {
  h.host.dispose();
  vi.useRealTimers();
});

describe("Flutter errors after a change", () => {
  it("a new error is reported with the change, and the write can still be undone", async () => {
    onReload = () => {
      h.notify("app.error", FORCES);
      h.notify("app.error", { summary: "RenderBox was not laid out: RenderFlex#a1b2c", repeated: true });
    };
    await run(width(50));
    expect(h.last("applied")).toMatchObject({
      result: { ok: true },
      appError: { fresh: true, summary: FORCES.summary, where: "Container, main.dart:4", more: 1 },
    });
    expect(h.document.getText()).toContain("width: 50");

    // Undo takes the cause away: nothing is reported, although it was there before the undo.
    onReload = () => {};
    await run({ kind: "command", command: "undo" });
    expect(h.last("applied")).toMatchObject({ action: "undo" });
    expect(h.last("applied")!.appError).toBeUndefined();
    expect(h.document.getText()).toBe(source);

    onReload = () => h.notify("app.error", FORCES);
    await run({ kind: "command", command: "redo" });
    expect(h.last("applied")).toMatchObject({ action: "redo", appError: { fresh: true } });
  });

  it("an error from a reload that saving started is the change's too", async () => {
    h.document.save = async () => {
      h.notify("app.error", FORCES);
      h.notify("app.reloaded");
      return true;
    };
    await run(width(50));
    expect(h.last("applied")!.appError).toMatchObject({ fresh: true });
  });

  it("a write that fails leaves the known errors known", async () => {
    h.notify("app.error", FORCES);
    const save = h.document.save;
    h.document.save = async () => false;
    await run(width(50));
    h.document.save = save;
    onReload = () => h.notify("app.error", FORCES);
    await run(width(51));
    expect(h.last("applied")!.appError).toMatchObject({ fresh: false });
  });

  it("a batch and an applied preview are held to the same", async () => {
    onReload = () => h.notify("app.error", FORCES);
    await run({ kind: "applyOperations", operations: [width(50).operation, width(60).operation] });
    expect(h.last("applied")).toMatchObject({ appError: { fresh: true } });
    onReload = () => {};
    await run({ kind: "command", command: "undo" });

    onReload = () => h.notify("app.error", FORCES);
    await run({ kind: "previewOperation", operation: width(70).operation });
    await run({ kind: "applyPreview", previewId: h.last("preview")!.previewId });
    expect(h.last("applied")).toMatchObject({ appError: { fresh: true } });
  });

  it("an error the app already had is not blamed on the change", async () => {
    h.notify("app.error", OVERFLOW);
    onReload = () => h.notify("app.error", { ...OVERFLOW, summary: "A RenderFlex overflowed by 20 pixels on the right." });
    await run(width(50));
    expect(h.last("applied")!.appError).toMatchObject({ fresh: false });
    // And still not on the next one.
    await run(width(51));
    expect(h.last("applied")!.appError).toMatchObject({ fresh: false });
    // A second, new one is, even though Flutter shortens it.
    onReload = () => {
      h.notify("app.error", OVERFLOW);
      h.notify("app.error", { summary: FORCES.summary, repeated: true });
    };
    await run(width(52));
    expect(h.last("applied")!.appError).toMatchObject({ fresh: true, summary: FORCES.summary });
  });

  it("an error right after the reload turns the outcome around, once", async () => {
    await run(width(50));
    expect(h.last("applied")!.appError).toBeUndefined();
    await vi.advanceTimersByTimeAsync(800);
    h.notify("app.error", FORCES);
    h.notify("app.error", { ...FORCES, repeated: true });
    expect(h.posted.filter((m) => m.kind === "appError")).toEqual([
      { kind: "appError", action: "apply", label: expect.stringContaining("Container width"), error: expect.objectContaining({ fresh: true, summary: FORCES.summary }) },
    ]);
  });

  it("not when a tap may have caused it, when it comes from a tap handler, or much later", async () => {
    await run(width(50));
    h.notify("app.error", { ...FORCES, library: "gesture" });
    await run({ kind: "tapApp", x: 1, y: 1 });
    h.notify("app.error", FORCES);
    expect(h.last("appError")).toBeUndefined();
    await run(width(51));
    await vi.advanceTimersByTimeAsync(5000);
    h.notify("app.error", { ...FORCES, summary: "Something else" });
    expect(h.last("appError")).toBeUndefined();
  });

  it("a failed reload stays a failed reload, and the old errors stay known", async () => {
    h.notify("app.error", FORCES);
    h.replies["session.hotReload"] = () => { throw new Error("compile error"); };
    await run(width(50));
    expect(h.last("applied")).toMatchObject({ reloadError: "compile error" });
    expect(h.last("applied")!.appError).toBeUndefined();
    h.replies["session.hotReload"] = () => {
      h.notify("app.error", FORCES);
      return { message: "", ms: 1 };
    };
    await run({ kind: "command", command: "retryReload" });
    expect(h.last("reloaded")).toMatchObject({ appError: { fresh: false } });
  });

  it("an app that stops answering after the reload doesn't lose the outcome", async () => {
    h.replies["inspector.tree"] = () => { throw new Error("gone"); };
    await run(width(50));
    expect(h.last("applied")).toMatchObject({ result: { ok: true }, reloadMs: 5 });
    expect(h.host.stalePicture).toMatchObject({ reason: "failed" });
  });
});

describe("Fill", () => {
  const FILL = width("infinity");
  const facts = (f: unknown) => (h.replies["inspector.fill"] = () => ({ facts: [f] }));

  it("asks the engine for an Expanded only where the running Row has a limit, and says so", async () => {
    facts({ width: false, height: true, flexAxis: "width", flexBounded: true });
    const seen: unknown[] = [];
    h.replies["engine.compute"] = (r: TransformRequest) => {
      seen.push(r.operation);
      return { ...compute(r), expanded: "added", selectAfter: { line: 4, column: 7 } };
    };
    await run(FILL);
    expect(seen).toEqual([{ type: "setDimension", dimension: "width", value: "infinity", expand: true }]);
    expect(h.last("applied")!.label).toBe("Container width → fill (wrapped in Expanded)");
    expect(h.host.selectedRuntimeId).toBe("box");
  });

  it.each([
    [{ width: false, height: true, flexAxis: "width", flexBounded: false }, /^The Row or Column around this Container has no width limit/],
    [{ width: false, height: true }, /^The place this Container is in has no width limit/],
  ])("writes nothing where nothing limits the width", async (f, reason) => {
    facts(f);
    await run(FILL);
    expect(h.last("applied")).toMatchObject({ result: { ok: false, error: { message: expect.stringMatching(reason) } } });
    expect(h.document.getText()).toBe(source);
    // As part of a batch it stops the batch.
    await run({ kind: "applyOperations", operations: [{ ...FILL.operation, dimension: "height", value: 5 }, FILL.operation] });
    expect(h.last("applied")!.refused).toMatchObject({ index: 1, message: expect.stringMatching(reason) });
  });

  it("outside a flex, across it, or without an answer it goes to the engine unchanged", async () => {
    const seen: unknown[] = [];
    h.replies["engine.compute"] = (r: TransformRequest) => (seen.push(r.operation), compute(r));
    facts({ width: true, height: false, flexAxis: "height", flexBounded: true });
    await run(FILL);
    h.replies["inspector.fill"] = () => never;
    await run(FILL);
    expect(seen).toEqual(Array(2).fill({ type: "setDimension", dimension: "width", value: "infinity" }));
  });

  it("the panel is told beforehand", async () => {
    facts({ width: false, height: true, flexAxis: "width", flexBounded: false });
    await run({ kind: "selectWidget", runtimeId: "box" });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.last("sourceInfo")!.fill).toEqual({ width: { how: "none", reason: expect.stringContaining("no width limit") }, height: { how: "size" } });
  });
});

describe("an old picture", () => {
  const HIDDEN = { lifecycle: "hidden", frames: false, platform: "web" };

  it("a tap in a hidden app is warned about at once, and cleared by the next picture", async () => {
    h.app.state = HIDDEN;
    h.replies["inspector.screenshot"] = () => never;
    void h.host.handleWebviewMessage({ kind: "tapApp", x: 1, y: 1 });
    await vi.advanceTimersByTimeAsync(50);
    expect(h.last("picture")!.stale).toMatchObject({ reason: "hidden", text: expect.stringContaining("minimised, covered by another window or behind another tab") });
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.host.stalePicture?.reason).toBe("hidden");

    h.app.state = { ...HIDDEN, lifecycle: "resumed", frames: true };
    h.replies["inspector.screenshot"] = () => ({ pngBase64: "new", logicalWidth: 1, logicalHeight: 1, elapsedMs: 1 });
    h.notify("app.frame");
    await vi.advanceTimersByTimeAsync(50);
    expect(h.last("frame")).toMatchObject({ frame: { pngBase64: "new" } });
    expect(h.last("picture")).toEqual({ kind: "picture" });
  });

  it("the app coming back is noticed even when it draws nothing by itself", async () => {
    h.app.state = HIDDEN;
    await run({ kind: "tapApp", x: 1, y: 1 });
    expect(h.host.stalePicture).toBeDefined();
    h.app.state = { ...HIDDEN, lifecycle: "resumed", frames: true };
    await vi.advanceTimersByTimeAsync(4000);
    expect(h.host.stalePicture).toBeUndefined();
  });

  it("a screenshot that never comes doesn't hold up an edit, and is said on the canvas", async () => {
    h.replies["inspector.screenshot"] = () => never;
    expect(await run(width(50))).toBeLessThan(6000);
    expect(h.last("applied")).toMatchObject({ result: { ok: true } });
    expect(h.host.stalePicture).toMatchObject({ reason: "noAnswer" });
    expect(h.host.stalePicture!.text).not.toMatch(/minimised/);
  });

  it("an edit in a hidden app warns while it is being applied", async () => {
    h.app.state = HIDDEN;
    let release = (_: unknown) => {};
    h.replies["session.hotReload"] = () => new Promise((r) => (release = r));
    void h.host.handleWebviewMessage(width(50));
    await vi.advanceTimersByTimeAsync(1900);
    expect(h.host.stalePicture?.reason).toBe("hidden");
    release({ message: "", ms: 1 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.last("applied")).toMatchObject({ result: { ok: true } });
  });

  it("a failed screenshot says why, and a late one still counts", async () => {
    h.replies["inspector.screenshot"] = () => { throw new Error("screenshot unavailable"); };
    await h.host.refresh();
    expect(h.host.stalePicture).toMatchObject({ reason: "failed", text: expect.stringContaining("screenshot unavailable") });

    let send = (_: unknown) => {};
    h.replies["inspector.screenshot"] = () => new Promise((r) => (send = r));
    void h.host.refresh();
    await vi.advanceTimersByTimeAsync(3500);
    expect(h.host.stalePicture?.reason).toBe("noAnswer");
    send({ pngBase64: "late", logicalWidth: 1, logicalHeight: 1, elapsedMs: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(h.last("frame")).toMatchObject({ frame: { pngBase64: "late" } });
    expect(h.host.stalePicture).toBeUndefined();
  });

  it("an app that doesn't answer a tap at all is reported within 2 s", async () => {
    for (const m of ["inspector.tap", "inspector.appState"]) h.replies[m] = () => never;
    void h.host.handleWebviewMessage({ kind: "tapApp", x: 1, y: 1 });
    await vi.advanceTimersByTimeAsync(1900);
    expect(h.host.stalePicture?.reason).toBe("noAnswer");
  });

  it("a tap that changes nothing is no reason for a warning, nor is an app that is only slow", async () => {
    await run({ kind: "tapApp", x: 1, y: 1 });
    h.replies["inspector.screenshot"] = () => new Promise((r) => setTimeout(() => r({ pngBase64: "x", logicalWidth: 1, logicalHeight: 1, elapsedMs: 1 }), 2500));
    await run({ kind: "tapApp", x: 1, y: 1 });
    expect(h.last("picture")).toBeUndefined();
  });

  it("widget positions that didn't come are not passed off as current", async () => {
    h.replies["inspector.rects"] = () => { throw new Error("evaluation failed"); };
    await h.host.refresh();
    expect(h.host.stalePicture).toMatchObject({ reason: "layout" });
  });
});
