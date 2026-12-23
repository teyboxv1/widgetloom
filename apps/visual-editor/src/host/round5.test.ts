// @vitest-environment node
/** Phase 10 through the real controller: linking colours, theme values, component values, starting the previews and overflow. */
import { fileURLToPath } from "node:url";
import type { TransformRequest, WidgetRecord } from "@widgetloom/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { MAIN, rec, setArgument, sha, startHost } from "./hostHarness";
import * as stub from "./vscodeStub";

const THEME = "C:/w/lib/theme.dart";
const source = `Widget build() {
  return Column(
    spacing: 8,
    children: [
      SectionHeader(title: old),
    ],
  );
}
final tint = Color(0xFFC67C4E);
`;
const records = [
  rec({ runtimeId: "col", widgetType: "Column", children: ["h"], source: { file: MAIN, line: 2, column: 10 }, supportedOperations: ["setSpacing"] }),
  rec({ runtimeId: "h", widgetType: "SectionHeader", parentRuntimeId: "col", editable: false, editKind: "custom", source: { file: MAIN, line: 5, column: 7 } }),
];
const copies = [{ relPath: "lib/main.dart", line: 9, column: 14, text: "Color(0xFFC67C4E)" }];
const symbols = {
  ok: true, packageName: "w", packageRoot: "C:/w", components: [], screens: [], colorSchemeRoles: [], fileCount: 2, elapsedMs: 1,
  colors: [{ id: "color:lib/theme.dart#Brew.caramel", name: "Brew.caramel", owner: "Brew", field: "caramel", file: THEME, relPath: "lib/theme.dart", line: 1, column: 7, value: "#FFC67C4E", source: "Color(0xFFC67C4E)", uses: 3, copies, copyCount: 1 }],
};

let started: Awaited<ReturnType<typeof startHost>>;
async function start(engine: (r: TransformRequest) => unknown, extra: Record<string, never | ((p: never) => unknown)> = {}, list: WidgetRecord[] = records) {
  started = await startHost(source, list, {
    "engine.projectSymbols": () => symbols,
    "engine.tokens": () => ({ ok: true, tokens: [{ name: "Brew.caramel", value: "#FFC67C4E", file: THEME, line: 1 }] }),
    "engine.compute": engine as never,
    ...extra,
  });
  stub.openDocument(THEME, "const caramel = 0xFFC67C4E;\n");
  // The files only exist in memory.
  Object.assign(started.host, { symbolsRoot: async () => "C:/w" });
  await (started.host as unknown as { refreshSymbols(): Promise<void> }).refreshSymbols();
  return started;
}
afterEach(() => started?.host.dispose());

const send = (operation: object) => started.host.handleWebviewMessage({ kind: "applyOperation", operation });
const run = (command: string) => started.host.handleWebviewMessage({ kind: "command", command });
const text = () => started.document.getText();

/** Links the colour and adds the import above, which moves everything down a line. */
const linkAll = (r: TransformRequest) => ({
  ok: true, file: r.file, sourceSha256: sha(r.content!), newSha256: "", target: { widgetType: "Color", line: r.line, column: r.column }, callSites: 1,
  edits: [{ offset: 0, length: 0, replacement: "import 'theme.dart';\n" }, { offset: source.indexOf("Color("), length: "Color(0xFFC67C4E)".length, replacement: "Brew.caramel" }],
  changedLines: 3, diff: "", elapsedMs: 1,
});

it("Link all is reviewed, is one step that undo takes back to the byte, and keeps the selection", async () => {
  await start(linkAll);
  await started.host.handleWebviewMessage({ kind: "selectWidget", runtimeId: "h" });
  await send({ type: "linkColor", widgetId: "h", token: "Brew.caramel" });
  const preview = started.last("preview")!;
  expect(preview).toMatchObject({ label: "Link 1 copy to Brew.caramel" });
  expect(text()).toBe(source);
  // The app's answer after the reload: the header is one line lower.
  records[1] = { ...records[1], runtimeId: "h2", source: { file: MAIN, line: 6, column: 7 } };
  try {
    started.replies["inspector.tree"] = () => ({ rootIds: ["col"], records: [{ ...records[0], children: ["h2"] }, records[1]], elapsedMs: 1 });
    await started.host.handleWebviewMessage({ kind: "applyPreview", previewId: preview.previewId });
  } finally {
    records[1] = { ...records[1], runtimeId: "h", source: { file: MAIN, line: 5, column: 7 } };
  }
  expect(text()).toBe(`import 'theme.dart';\n${source.replace("Color(0xFFC67C4E)", "Brew.caramel")}`);
  expect(started.host.selectedRuntimeId).toBe("h2");
  expect(started.last("history")).toMatchObject({ cursor: 1 });
  await run("undo");
  expect(text()).toBe(source);
});

it("opens a copy where it is, and says when it is gone", async () => {
  await start(linkAll);
  stub.shown.length = 0;
  await started.host.handleWebviewMessage({ kind: "revealColorCopy", symbolId: symbols.colors[0].id, index: 0 });
  expect(stub.shown).toHaveLength(1);
  await started.host.handleWebviewMessage({ kind: "revealColorCopy", symbolId: symbols.colors[0].id, index: 5 });
  expect(started.last("error")).toMatchObject({ message: expect.stringContaining("not in your code any more") });
});

it("a theme colour is reviewed first and says the panels' count", async () => {
  await start((r) => ({ ok: true, file: r.file, sourceSha256: sha(r.content!), newSha256: "", target: {}, edits: [{ offset: 16, length: 10, replacement: "0xFF2E7D32" }], changedLines: 2, diff: "", elapsedMs: 1 }));
  await send({ type: "setTokenValue", widgetId: "col", token: "Brew.caramel", value: "#FF2E7D32" });
  expect(started.last("preview")!.label).toMatch(/ · used in 3 places$/);
  expect(started.last("applied")).toBeUndefined();
});

it("a value of a component is written at once, and shows its code first when one place builds several", async () => {
  const set = (r: TransformRequest) => setArgument(r, "title", "'Popular'");
  const op = { type: "setComponentValue", widgetId: "h", name: "title", value: { kind: "string", value: "Popular" } };
  await start(set);
  await send(op);
  expect(text()).toContain("SectionHeader(title: 'Popular')");
  expect(started.last("applied")).toMatchObject({ label: 'SectionHeader title → "Popular"' });
  started.host.dispose();
  await start(set, {}, [records[0], { ...records[1], repeatCount: 4 }]);
  await send(op);
  expect(started.last("preview")).toMatchObject({ label: 'SectionHeader title → "Popular" · all 4' });
  expect(text()).toBe(source);
});

const load = (name: string) => import(/* @vite-ignore */ fileURLToPath(new URL(`../../../vscode-extension/src/${name}.ts`, import.meta.url)));
const states = () => started.posted.flatMap((m) => (m.kind === "componentCanvas" ? [m.state] : []));

/** The previewer without Flutter: [start] says what the tool does. */
async function previews(startTool: (progress: (text: string) => void, log: (line: string) => void) => Promise<unknown>, extra = {}) {
  await start(linkAll, { "session.attach": () => ({}), ...extra });
  Object.assign(started.host, { openEditor() {}, previewProjectDir: async () => "C:/w" });
  const { Previewer } = await load("previewer");
  vi.spyOn(Previewer.prototype, "start").mockImplementation(async function (this: { log: { appendLine(l: string): void } }, progress: never) {
    return startTool(progress, (l) => this.log.appendLine(l));
  } as never);
}
afterEach(() => vi.restoreAllMocks());

it("says at once that the previews are being prepared; paths are only in the log", async () => {
  await previews(async (progress, log) => {
    log("[previewer] Creating widget preview scaffolding at: C:/Users/x/Temp/y");
    progress("Setting up the previews…");
    throw new ((await load("previewer")).PreviewerError)("The tool stopped.");
  });
  const opening = run("openComponentCanvas");
  await Promise.resolve();
  expect(states().at(-1)).toMatchObject({ open: true, status: "starting", elapsedMs: expect.any(Number) });
  await opening;
  expect(states().map((s) => s.detail ?? "").join()).not.toContain("C:/");
  expect(states().some((s) => s.detail === "Setting up the previews…")).toBe(true);
  expect(states().at(-1)).toMatchObject({ status: "error", detail: "The tool stopped.", log: [expect.stringContaining("C:/Users/x")] });
});

it("Cancel goes back to the app, and what the old start still says is ignored", async () => {
  let fail!: (e: Error) => void;
  await previews(() => new Promise((_, reject) => (fail = reject)));
  const opening = run("openComponentCanvas");
  await vi.waitFor(() => expect(fail).toBeTypeOf("function"));
  await run("cancelComponentCanvas");
  expect(states().at(-1)).toMatchObject({ open: false, status: "off" });
  const count = started.posted.length;
  fail(new Error("killed"));
  await opening;
  expect(states().at(-1)).toMatchObject({ open: false, status: "off" });
  expect(started.posted.slice(count).filter((m) => m.kind === "error")).toEqual([]);
});

it("each cell gets its own overflow, and a companion that can't say gives none", async () => {
  const at = (line: number) => ({ file: MAIN, line, column: 3 });
  const tree = [
    rec({ runtimeId: "s", widgetType: "Scaffold", children: ["c1", "c2"] }),
    rec({ runtimeId: "c1", widgetType: "PreviewWidget", parentRuntimeId: "s", children: ["r1"], description: '@Preview(name: "Short")' }),
    rec({ runtimeId: "r1", widgetType: "Card", parentRuntimeId: "c1", source: at(3) }),
    rec({ runtimeId: "c2", widgetType: "PreviewWidget", parentRuntimeId: "s", children: ["r2"], description: '@Preview(name: "Long")' }),
    rec({ runtimeId: "r2", widgetType: "Card", parentRuntimeId: "c2", source: at(4) }),
  ];
  const box = { box: [0, 0, 100, 40], visible: [0, 0, 100, 40] };
  let answer: () => unknown = () => ({ pixels: [null, "12"] });
  await previews(async () => ({ wsUri: "ws://x", url: "http://x" }), {
    "inspector.rects": () => ({ rects: { r1: box, r2: box }, devicePixelRatio: 1, physicalWidth: 1, physicalHeight: 1, elapsedMs: 1 }),
    "inspector.overflows": () => answer(),
    "inspector.properties": ((p: { runtimeId: string }) => ({ properties: p.runtimeId === "c1" ? [{ name: "name", value: "Short" }] : p.runtimeId === "c2" ? [{ name: "name", value: "Long" }] : [], textDirection: "ltr" })) as never,
  });
  started.replies["inspector.tree"] = () => ({ rootIds: ["s"], records: tree, elapsedMs: 1 });
  await run("openComponentCanvas");
  const cells = () => states().at(-1)!.cells.map((c) => [c.name, c.overflow]);
  await vi.waitFor(() => expect(cells()).toEqual([["Short", undefined], ["Long", "12"]]));
  expect(started.requests.find((r) => r.method === "inspector.overflows")!.params).toEqual({ runtimeIds: ["r1", "r2"] });
  answer = () => { throw new Error("no"); };
  await started.host.refresh();
  expect(cells()).toEqual([["Short", undefined], ["Long", undefined]]);
});
