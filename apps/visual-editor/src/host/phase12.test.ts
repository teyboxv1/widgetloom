// @vitest-environment node
/** Phase 12 through the real controller: a gap that moves more than was asked, and several widgets as one edit. */
import { afterEach, expect, it } from "vitest";
import { MAIN, rec, setArgument, startHost } from "./hostHarness";

let started: Awaited<ReturnType<typeof startHost>>;
afterEach(() => started?.host.dispose());
const send = (m: object) => started.host.handleWebviewMessage(m);

it("a gap that changes other distances is shown first, also when several changes go together (UX-021)", async () => {
  const records = [rec({ runtimeId: "c", widgetType: "Column", supportedOperations: ["setSpacing", "setAlignment"], source: { file: MAIN, line: 1, column: 1 } })];
  let notes: string[] = ["The space at the start changes from 4 to 8."];
  started = await startHost("Column(spacing: 0, main: start)\n", records, {
    "engine.compute": (r: never) => ((r as { operation: { type: string } }).operation.type === "setSpacing" ? setArgument(r, "spacing", "8", { notes }) : setArgument(r, "main", "end")),
  });
  const gap = { type: "setSpacing", widgetId: "c", value: 8 };
  await send({ kind: "applyOperation", operation: gap });
  expect(started.last("preview")).toMatchObject({ result: { ok: true, notes } });
  await send({ kind: "applyOperations", operations: [{ type: "setAlignment", widgetId: "c", axis: "main", value: "end" }, gap] });
  expect(started.last("preview")).toMatchObject({ result: { ok: true, notes } });
  expect(started.document.getText()).toContain("spacing: 0");
  expect(started.last("applied")).toBeUndefined();

  notes = [];
  await send({ kind: "applyOperation", operation: gap });
  expect(started.last("applied")).toMatchObject({ result: { ok: true } });
  expect(started.document.getText()).toContain("spacing: 8");
});

it("several widgets are one write and one undo step, which gives the file back (UX-027)", async () => {
  const source = "Column(\n  a,\n  b,\n  c,\n)\n";
  const at = (line: number, column: number) => ({ file: MAIN, line, column });
  const child = (runtimeId: string, line: number) => rec({ runtimeId, widgetType: "Text", parentRuntimeId: "col", supportedOperations: ["deleteWidget", "wrapWidget"], source: at(line, 3) });
  const records = [rec({ runtimeId: "col", widgetType: "Column", children: ["a", "b", "c"], source: at(1, 1) }), child("a", 2), child("b", 3), child("c", 4)];
  started = await startHost(source, records, {
    "engine.compute": () => ({
      ok: true, file: MAIN, sourceSha256: "", newSha256: "", target: { widgetType: "Text", libraryUri: "", offset: 0, end: 1, line: 3, column: 3 },
      edits: [{ offset: source.indexOf("  b"), length: 10, replacement: "" }], changedLines: 2, removedLines: 2, addedLines: 0, diff: "", elapsedMs: 1, selectAfter: { line: 1, column: 1 },
    }),
  });
  await send({ kind: "applyOperation", operation: { type: "deleteWidgets", widgetIds: ["c", "b"] } });
  const asked = started.requests.filter((r) => r.method === "engine.compute");
  expect(asked).toHaveLength(1);
  expect(asked[0].params).toMatchObject({ line: 4, column: 3, operation: { type: "deleteWidgets", siblings: [[3, 3]] } });
  expect(started.document.getText()).toBe("Column(\n  a,\n)\n");
  expect(started.last("history")).toMatchObject({ cursor: 1, entries: [{ label: "Delete 2 widgets" }] });
  await send({ kind: "command", command: "undo" });
  expect(started.document.getText()).toBe(source);
  expect(started.last("history")).toMatchObject({ cursor: 0 });
});

it("several widgets that don't belong together are refused before the engine is asked (UX-027)", async () => {
  const records = [
    rec({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "x", supportedOperations: ["deleteWidget"], source: { file: MAIN, line: 1, column: 1 } }),
    rec({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "y", supportedOperations: ["deleteWidget"], source: { file: MAIN, line: 1, column: 2 } }),
    rec({ runtimeId: "c", widgetType: "Icon", parentRuntimeId: "x", supportedOperations: [], source: { file: MAIN, line: 1, column: 3 } }),
  ];
  started = await startHost("Text()\n", records, {});
  for (const [ids, why] of [[["a", "b"], /not next to each other/], [["a", "c"], /\(the Icon\)/]] as const) {
    await send({ kind: "applyOperation", operation: { type: "deleteWidgets", widgetIds: ids } });
    expect(started.last("error")).toMatchObject({ message: expect.stringMatching(why) });
  }
  // One is not several, and the same one twice isn't either.
  for (const ids of [["a"], ["a", "a"]]) await send({ kind: "applyOperation", operation: { type: "wrapWidgets", widgetIds: ids, wrapper: "Row" } });
  await send({ kind: "applyOperation", operation: { type: "wrapWidgets", widgetIds: ["a", "b"], wrapper: "Center" } });
  expect((started.host as unknown as { rejectedMessages: string[] }).rejectedMessages).toHaveLength(3);
  expect(started.requests.some((r) => r.method === "engine.compute")).toBe(false);
});
