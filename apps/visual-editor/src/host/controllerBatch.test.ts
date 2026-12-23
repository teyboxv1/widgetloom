// @vitest-environment node
/**
 * Phase 2: batches through the extension host's real controller. VS Code is a
 * stand-in and so is the engine: it replaces one argument's text, and refuses
 * anything that isn't a literal, against exactly the text and place it is given.
 */
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { HostToWebview, ImplementedOperation, TransformRequest, WidgetRecord } from "@widgetloom/protocol";
import { offsetAt } from "@widgetloom/protocol";
import { beforeEach, expect, it } from "vitest";
import * as stub from "./vscodeStub";

interface Host {
  handleWebviewMessage(raw: unknown): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
}

const MAIN = "C:/w/lib/main.dart";
const THEME = "C:/w/lib/theme.dart";
const source = `Widget build() {
  return Column(
    spacing: 8,
    main: start,
    cross: gapVariable,
    children: [
      Text(size: 14),
    ],
  );
}
`;
const theme = "const caramel = 0xFF1;\n";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Replaces `name: literal` inside the constructor call at the request's position. */
function engine(r: TransformRequest) {
  const text = r.content!;
  expect(r.expectedSha256).toBe(sha(text));
  const op = r.operation as unknown as Record<string, unknown> & { type: string };
  const refuse = (message: string) => ({ ok: false, file: r.file, error: { code: "unsupported", message } });
  const done = (offset: number, length: number, replacement: string) => ({
    ok: true, file: r.file, sourceSha256: sha(text), newSha256: "", target: { widgetType: "", line: r.line, column: r.column },
    edits: [{ offset, length, replacement }], changedLines: 1, diff: "", elapsedMs: 1,
  });
  if (op.type === "setTokenValue") return done(text.indexOf("0xFF1"), 5, String(op.value));
  const start = offsetAt(text, { line: r.line!, column: r.column! })!;
  const [name, value] =
    op.type === "setSpacing" ? ["spacing", `${op.value}`]
    : op.type === "setTextStyle" ? ["size", `${op.fontSize}`]
    : [String(op.axis), `${op.value},\n    // two\n    // lines`];
  const m = new RegExp(`${name}: (\\w+)`).exec(text.slice(start));
  if (!/^(Column|Text)\(/.test(text.slice(start)) || !m) return refuse("no widget here");
  if (m[1] === "gapVariable") return refuse("cross is a variable.");
  return done(start + m.index + name.length + 2, m[1].length, value);
}

let host: Host;
let posted: HostToWebview[];
let main: stub.TextDocument;
let colours: stub.TextDocument;
let reloads: number;
const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], ...r,
});

beforeEach(async () => {
  stub.documents.clear();
  stub.writes.length = 0;
  main = stub.openDocument(MAIN, source);
  colours = stub.openDocument(THEME, theme);
  posted = [];
  reloads = 0;
  // Not a static path: the extension is typechecked by its own project.
  const file = fileURLToPath(new URL("../../../vscode-extension/src/controller.ts", import.meta.url));
  const { Controller } = (await import(/* @vite-ignore */ file)) as { Controller: new (...args: unknown[]) => Host };
  host = new Controller({ extensionPath: "C:/ext", subscriptions: [] }, { appendLine() {} });
  const records = [
    rec({ runtimeId: "col", widgetType: "Column", children: ["t"], source: { file: MAIN, line: 2, column: 10 }, supportedOperations: ["setSpacing", "setAlignment"] }),
    rec({ runtimeId: "t", widgetType: "Text", parentRuntimeId: "col", source: { file: MAIN, line: 7, column: 7 }, supportedOperations: ["setTextStyle", "setColor"] }),
  ];
  Object.assign(host, {
    companion: {
      isRunning: true,
      request: async (method: string, params: never) => {
        if (method === "engine.compute") return engine(params);
        if (method === "engine.tokens") return { ok: true, tokens: [{ name: "Brew.caramel", value: "#FF1", file: THEME, line: 1, uses: 2 }] };
        throw new Error(`unexpected ${method}`);
      },
    },
    panel: { post: (m: HostToWebview) => posted.push(m) },
    records: new Map(records.map((r) => [r.runtimeId, r])),
    reloadAfterEdit: async (action: string, label: string, result: never) => {
      reloads++;
      posted.push({ kind: "applied", action, label, result } as unknown as HostToWebview);
    },
  });
  // What reading the tree and the source leaves behind.
  const inner = host as unknown as { rememberPositions(r: WidgetRecord[]): void; sourceTexts: Map<string, string> };
  inner.rememberPositions(records);
  inner.sourceTexts.set(main.uri.fsPath.toLowerCase(), source);
});

const GAP: ImplementedOperation = { type: "setSpacing", widgetId: "col", value: 12 };
const ALIGN: ImplementedOperation = { type: "setAlignment", widgetId: "col", axis: "main", value: "end" };
const CROSS: ImplementedOperation = { type: "setAlignment", widgetId: "col", axis: "cross", value: "end" };
const SIZE: ImplementedOperation = { type: "setTextStyle", widgetId: "t", fontSize: 20 };
const last = (kind: HostToWebview["kind"]) => posted.filter((m) => m.kind === kind).at(-1) as never as Record<string, never>;

it.each([[[GAP, ALIGN]], [[ALIGN, GAP, SIZE]]])("a batch is one write, one reload and one undo step", async (operations) => {
  await host.handleWebviewMessage({ kind: "applyOperations", operations });
  const after = main.getText();
  expect(after).toContain("spacing: 12,");
  expect(after).toContain("main: end,\n    // two");
  // The Text moved two lines down after the alignment was written: computed against that text.
  if (operations.includes(SIZE)) expect(after).toContain("Text(size: 20)");
  expect([stub.writes.length, reloads]).toEqual([1, 1]);
  await host.undo();
  expect(main.getText()).toBe(source);
  expect([stub.writes.length, reloads]).toEqual([2, 2]);
  await expect(host.undo()).rejects.toThrow("Nothing to undo.");
  await host.redo();
  expect(main.getText()).toBe(after);
});

it("a refusal in the middle writes nothing and names the change", async () => {
  await host.handleWebviewMessage({ kind: "applyOperations", operations: [GAP, CROSS, SIZE] });
  expect(main.getText()).toBe(source);
  expect([stub.writes.length, reloads]).toEqual([0, 0]);
  expect(last("applied").refused).toEqual({ index: 1, message: "cross is a variable." });
  expect(last("applied").result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^Nothing was written, because “.*” was refused: cross is a variable\.$/) } });
});

it("a preview is the whole batch as one diff, and is written exactly as shown", async () => {
  await host.handleWebviewMessage({ kind: "previewOperations", operations: [GAP, ALIGN] });
  expect(stub.writes).toHaveLength(0);
  const { diff } = last("preview").result as { diff: string };
  expect(diff.match(/^--- /gm)).toHaveLength(1);
  expect(diff).toContain("+    spacing: 12,");
  expect(diff).toContain("+    main: end,");
  await host.handleWebviewMessage({ kind: "applyPreview", previewId: last("preview").previewId });
  expect(stub.writes).toHaveLength(1);
  expect(main.getText()).toContain("spacing: 12,");
});

it("a shared widget's batch stops at the preview even when asked to apply", async () => {
  const records = (host as unknown as { records: Map<string, WidgetRecord> }).records;
  records.set("col", { ...records.get("col")!, editKind: "repeated", repeatCount: 3 });
  await host.handleWebviewMessage({ kind: "applyOperations", operations: [GAP, ALIGN] });
  expect(stub.writes).toHaveLength(0);
  expect(last("preview").label).toMatch(/all 3$/);
});

it("an edit that is shown first says how many widgets it changes, and only then", async () => {
  await host.handleWebviewMessage({ kind: "previewOperations", operations: [GAP, ALIGN] });
  expect(last("preview")).not.toHaveProperty("shared");
  const records = (host as unknown as { records: Map<string, WidgetRecord> }).records;
  records.set("col", { ...records.get("col")!, editKind: "repeated", repeatCount: 3 });
  for (const message of [{ kind: "applyOperation", operation: GAP }, { kind: "applyOperations", operations: [GAP, ALIGN] }]) {
    await host.handleWebviewMessage(message);
    expect(last("preview").shared).toBe(3);
  }
  expect(stub.writes).toHaveLength(0);
});

it.each(["applyOperation", "previewOperation"])("%s with a value out of range is answered, so the panel doesn't wait for ever", async (kind) => {
  await host.handleWebviewMessage({ kind, operation: { ...GAP, value: 100_001 } });
  expect(posted).toEqual([{ kind: "error", message: "This value can't be written. Nothing was written. Try another value." }]);
  expect(main.getText()).toBe(source);
  // What is not an edit has nothing waiting for it.
  await host.handleWebviewMessage({ kind: "selectWidget" });
  expect(posted).toHaveLength(1);
});

it("reviewed code is applied once, and not over a file that changed since", async () => {
  await host.handleWebviewMessage({ kind: "previewOperation", operation: GAP });
  const { previewId } = last("preview");
  main.edit([{ rangeOffset: 0, rangeLength: 0, text: "// a comment\n" }]);
  await host.handleWebviewMessage({ kind: "applyPreview", previewId });
  expect(last("error").message).toMatch(/main\.dart changed after you reviewed the code\. Nothing was written\./);
  await host.handleWebviewMessage({ kind: "applyPreview", previewId });
  expect(last("error").message).toMatch(/out of date\. Nothing was written\./);
  expect(stub.writes).toHaveLength(0);
});

it("a colour token in another file is part of the same write and the same undo", async () => {
  await host.handleWebviewMessage({ kind: "previewOperations", operations: [SIZE, { type: "setTokenValue", widgetId: "t", token: "Brew.caramel", value: "#FF000000" }] });
  expect((last("preview").result as { diff: string }).diff.match(/^--- /gm)).toHaveLength(2);
  await host.handleWebviewMessage({ kind: "applyPreview", previewId: last("preview").previewId });
  expect(stub.writes).toHaveLength(1);
  expect(main.getText()).toContain("size: 20");
  expect(colours.getText()).not.toBe(theme);
  await host.undo();
  expect([main.getText(), colours.getText()]).toEqual([source, theme]);
});

it("typing in VS Code reports where the widgets went, and the next edit lands there", async () => {
  main.edit([{ rangeOffset: 0, rangeLength: 0, text: "// a comment\n" }]);
  expect(last("sourceMoved")).toMatchObject({
    file: MAIN, beforeSha256: sha(source), afterSha256: sha(main.getText()),
    moves: [{ from: { line: 2, column: 10 }, to: { line: 3, column: 10 } }, { from: { line: 7, column: 7 }, to: { line: 8, column: 7 } }],
  });
  await host.handleWebviewMessage({ kind: "applyOperations", operations: [GAP, SIZE] });
  expect(main.getText()).toContain("spacing: 12,");
  expect(main.getText()).toContain("size: 20");

  const text = main.getText();
  const start = text.indexOf("Text(size: 20),");
  main.edit([{ rangeOffset: start, rangeLength: 15, text: "" }]);
  expect(last("sourceMoved").moves).toEqual([{ from: { line: 8, column: 7 } }]);
});

it("a move in a batch names its neighbours by where they are after the earlier changes", async () => {
  const before = source.replace("      Text(size: 14),\n", "      Text(size: 14),\n      Text(size: 15),\n");
  main.edit([{ rangeOffset: 0, rangeLength: source.length, text: before }]);
  const inner = host as unknown as { records: Map<string, WidgetRecord>; companion: { request(m: string, p: TransformRequest): Promise<unknown> } };
  const { records } = inner;
  records.set("col", { ...records.get("col")!, source: { file: MAIN, line: 2, column: 10 }, children: ["t", "u"], supportedOperations: ["setAlignment", "reorderChild"] });
  records.set("t", { ...records.get("t")!, source: { file: MAIN, line: 7, column: 7 } });
  records.set("u", rec({ runtimeId: "u", widgetType: "Text", parentRuntimeId: "col", source: { file: MAIN, line: 8, column: 7 } }));
  const requests: TransformRequest[] = [];
  const { request } = inner.companion;
  inner.companion.request = async (method, params) => {
    if (method !== "engine.compute" || params.operation.type !== "reorderChild") return request(method, params);
    requests.push(params);
    return { ok: true, file: params.file, sourceSha256: "", newSha256: "", target: { widgetType: "", line: 1, column: 1 }, edits: [], changedLines: 0, diff: "", elapsedMs: 1 };
  };
  const move: ImplementedOperation = { type: "reorderChild", parentWidgetId: "col", widgetId: "t", targetIndex: 1, anchor: { side: "after", widgetId: "u" } };
  await host.handleWebviewMessage({ kind: "previewOperations", operations: [move, ALIGN] });
  // The alignment, written first, pushed both children two lines down.
  expect(requests).toHaveLength(1);
  expect(requests[0].operation).toMatchObject({ childLine: 9, placement: { side: "after", child: 1, children: [[9, 7], [10, 7]] } });
});
