import * as assert from "node:assert";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { parseWebviewToHost, type WidgetRecord } from "@widgetloom/protocol";
import { survivingAncestor } from "../../controller";
import type { WidgetloomApi } from "../../extension";
import { AnnexBParser, avcCodecString } from "../../deviceStream";
import { applySourceEdits, StaleDocumentError } from "../../workspaceEdit";
import { adb, adbScreenSize, log, padding, samePath, setPadding20, until } from "./util";

const workspace = process.env.FC_SMOKE_WORKSPACE!;
const loginScreen = path.join(workspace, "lib", "screens", "login_screen.dart");

const read = () => fs.readFileSync(loginScreen, "utf8");

/** 1-based line of the first occurrence of `snippet` in login_screen.dart. */
function lineOf(snippet: string): number {
  const text = read();
  const at = text.indexOf(snippet);
  assert.ok(at >= 0, `${snippet} not found`);
  return text.slice(0, at).split("\n").length;
}

function findAt(c: WidgetloomApi["controller"], type: string, line: number): WidgetRecord | undefined {
  return c.widgetRecords.find((r) => r.widgetType === type && r.source?.line === line && samePath(r.source.file, loginScreen));
}


suite("Widgetloom smoke", () => {
  let api: WidgetloomApi;

  suiteSetup(async () => {
    const ext = vscode.extensions.getExtension<WidgetloomApi>("widgetloom.widgetloom");
    assert.ok(ext, "extension is installed");
    api = await ext.activate();
  });

  test("registers the commands", async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ["startApp", "openEditor", "connect", "stopApp", "refresh"]) {
      assert.ok(all.includes(`widgetloom.${id}`), `widgetloom.${id}`);
    }
  });

  test("finds the Flutter SDK and starts the companion", async function () {
    this.timeout(180_000);
    const sdk = api.controller.findSdk();
    assert.ok(fs.existsSync(sdk.flutter), sdk.flutter);
    const companion = await api.controller.ensureCompanion();
    assert.ok(companion.isRunning);
    const status = await companion.request("session.status", {});
    assert.strictEqual(status.mode, "none");
  });

  test("Open Editor loads the React bundle under the CSP", async () => {
    await vscode.commands.executeCommand("widgetloom.openEditor");
    assert.ok(api.controller.panelOpen);
    await until(() => api.controller.webviewReadyCount > 0);
  });

  test("the sidebar indexes the package without a running app, and opens a class at its name", async function () {
    this.timeout(180_000);
    const c = api.controller;
    await until(() => (c.projectSymbols?.components.length ?? 0) > 0, 150_000);
    const symbols = c.projectSymbols!;
    const login = symbols.components.find((x) => x.name === "LoginScreen");
    assert.ok(login, JSON.stringify(symbols.components.map((x) => x.name)));
    assert.strictEqual(login.relPath, "lib/screens/login_screen.dart");
    assert.ok(!("file" in login), "the webview gets no absolute paths");
    const editor = await c.revealSymbol(login.id);
    assert.ok(samePath(editor.document.uri.fsPath, loginScreen));
    assert.strictEqual(editor.selection.active.line + 1, login.line);
    assert.ok(read().split(/\r?\n/)[login.line - 1].includes("class LoginScreen"));
    await assert.rejects(c.revealSymbol("component:lib/gone.dart#Gone"), /not in your code any more/);
  });

  test("a lost selection falls back to the nearest ancestor that survived", () => {
    const rec = (runtimeId: string, widgetType: string, line: number, parentRuntimeId?: string, repeatIndex?: number): WidgetRecord => ({
      runtimeId,
      widgetType,
      parentRuntimeId,
      repeatIndex,
      children: [],
      createdByLocalProject: true,
      editable: true,
      editKind: "editable",
      supportedOperations: [],
      source: { file: "/w/lib/main.dart", line, column: 9 },
    });
    const previous = new Map(
      [rec("1", "Column", 10), rec("2", "Padding", 12, "1"), rec("3", "Text", 13, "2")].map((r) => [r.runtimeId, r] as const),
    );
    // The Padding was unwrapped and the Text deleted: only the Column is left (new runtime ids after the reload).
    assert.strictEqual(survivingAncestor(previous, "3", [rec("10", "Column", 10)])?.runtimeId, "10");
    // The Padding survived: it is closer than the Column.
    assert.strictEqual(survivingAncestor(previous, "3", [rec("10", "Column", 10), rec("11", "Padding", 12, "10")])?.runtimeId, "11");
    // A different widget type at the old line is not the same ancestor.
    assert.strictEqual(survivingAncestor(previous, "3", [rec("12", "Row", 10)]), undefined);
    // A repeated ancestor must keep its list position.
    const listPrev = new Map([rec("1", "Card", 20, undefined, 2), rec("2", "Text", 21, "1", 2)].map((r) => [r.runtimeId, r] as const));
    assert.strictEqual(survivingAncestor(listPrev, "2", [rec("9", "Card", 20, undefined, 0)]), undefined);
    assert.strictEqual(survivingAncestor(previous, undefined, [rec("10", "Column", 10)]), undefined);
  });

  test("webview messages are validated against the protocol", async () => {
    const bad: unknown[] = [
      { kind: "writeFile", path: "C:/Windows/evil.dart" },
      { kind: "applyOperation", operation: { ...setPadding20, file: loginScreen } },
      { kind: "applyOperation", operation: { ...setPadding20, value: { left: -1, top: 0, right: 0, bottom: 0 } } },
      { kind: "selectWidget", runtimeId: "../../etc/passwd" },
      { kind: "previewOperation", operation: { type: "setColor", widgetId: "inspector-1", value: "#fff" } },
      { kind: "previewOperation", operation: { type: "setColor", widgetId: "inspector-1", property: "color", value: "red" } },
      { kind: "applyOperation", operation: { type: "setAlignment", widgetId: "inspector-1", axis: "cross", value: "spaceBetween" } },
      {
        kind: "applyOperation",
        operation: { type: "reorderChild", parentWidgetId: "inspector-1", widgetId: "inspector-2", targetIndex: -1 },
      },
      { kind: "applyPreview", previewId: "1" },
      { kind: "applyPreview", previewId: 1, file: loginScreen },
      { kind: "command", command: "rm -rf" },
      { kind: "clearSelection", runtimeId: "inspector-1" },
      { kind: "setPreviewBeforeApply", enabled: "yes" },
      { kind: "setPreviewBeforeApply", enabled: true, scope: "workspace" },
      { kind: "revealSymbol", symbolId: loginScreen },
      { kind: "revealSymbol", symbolId: "component:lib/a.dart#A", file: loginScreen },
      { kind: "revealSymbol", symbolId: "component:\nlib/a.dart" },
      // S6: a component insert names a class and a package:/file: library, nothing else.
      { kind: "applyOperation", operation: { type: "insertWidget", parentWidgetId: "inspector-1", index: 0, template: "component", className: "A B", libraryUri: "package:a/a.dart" } },
      { kind: "applyOperation", operation: { type: "insertWidget", parentWidgetId: "inspector-1", index: 0, template: "component", className: "Card", libraryUri: "https://evil/x.dart" } },
      { kind: "applyOperation", operation: { type: "insertWidget", parentWidgetId: "inspector-1", index: 0, template: "component", className: "Card", libraryUri: "package:a/a.dart", code: "x" } },
      { kind: "applyOperation", operation: { type: "insertWidget", parentWidgetId: "inspector-1", index: 0, template: "Text", className: "Card" } },
      { kind: "listComponents" },
      "not an object",
    ];
    const before = api.controller.rejectedMessages.length;
    for (const m of bad) await api.controller.handleWebviewMessage(m);
    assert.strictEqual(api.controller.rejectedMessages.length - before, bad.length);
    for (const good of [
      { kind: "applyOperation", operation: setPadding20 },
      { kind: "previewOperation", operation: { type: "setColor", widgetId: "inspector-1", property: "backgroundColor", value: "#80FF0000" } },
      { kind: "applyOperation", operation: { type: "setAlignment", widgetId: "inspector-1", axis: "main", value: "spaceEvenly" } },
      { kind: "applyOperation", operation: { type: "reorderChild", parentWidgetId: "inspector-1", widgetId: "inspector-2", targetIndex: 0 } },
      { kind: "applyPreview", previewId: 3 },
      { kind: "command", command: "undo" },
      { kind: "command", command: "retryReload" },
      { kind: "command", command: "hotRestart" },
      { kind: "clearSelection" },
      { kind: "setPreviewBeforeApply", enabled: true },
      { kind: "revealSymbol", symbolId: "component:lib/my screens/a.dart#A" },
      { kind: "revealSymbol", symbolId: "color:lib/theme.dart#AppColors.ink" },
      { kind: "applyOperation", operation: { type: "insertWidget", parentWidgetId: "inspector-1", index: 0, template: "Radio" } },
      { kind: "applyOperation", operation: { type: "insertWidget", parentWidgetId: "inspector-1", index: 2, template: "component", className: "DrinkCard", libraryUri: "package:brew_app/widgets/drink_card.dart" } },
      { kind: "listComponents", runtimeId: "inspector-1" },
    ]) {
      assert.ok(parseWebviewToHost(good).ok, JSON.stringify(good));
    }
  });

  test("the preview-before-applying switch writes the setting, and the host tells the webview", async function () {
    this.timeout(30_000);
    const config = () => vscode.workspace.getConfiguration("widgetloom");
    assert.strictEqual(config().get("previewBeforeApply"), false, "off by default");
    const c = api.controller;
    try {
      await c.handleWebviewMessage({ kind: "setPreviewBeforeApply", enabled: true });
      assert.strictEqual(config().get("previewBeforeApply"), true);
      // The change event, not the request, posts the new value back.
      for (let i = 0; i < 50 && !c.messageTrace.includes("→ settings previewBeforeApply=true"); i++) await new Promise((r) => setTimeout(r, 100));
      assert.ok(c.messageTrace.includes("→ settings previewBeforeApply=true"), JSON.stringify(c.messageTrace.slice(-5)));
    } finally {
      await config().update("previewBeforeApply", undefined, vscode.ConfigurationTarget.Global);
    }
    assert.strictEqual(config().get("previewBeforeApply"), false);
  });

  test("edits go through WorkspaceEdit: unsaved text is kept and undo works", async function () {
    this.timeout(180_000);
    const doc = await vscode.workspace.openTextDocument(loginScreen);
    const editor = await vscode.window.showTextDocument(doc);
    const original = doc.getText();

    await editor.edit((b) => b.insert(new vscode.Position(0, 0), "// unsaved note\n"));
    assert.ok(doc.isDirty);
    const result = await api.controller.applyAt(loginScreen, padding.line + 1, padding.column, setPadding20);
    assert.ok(result.ok, JSON.stringify(result));
    assert.strictEqual(result.changedLines, 2, "one line removed and one added, as the diff shows");
    assert.ok(doc.getText().includes("EdgeInsets.all(20)"));
    assert.ok(doc.getText().startsWith("// unsaved note\n"), "unsaved buffer text survives");
    assert.ok(fs.readFileSync(loginScreen, "utf8").includes("EdgeInsets.all(20)"), "saved for hot reload");

    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand("undo");
    assert.ok(doc.getText().includes("EdgeInsets.all(12)"), "undo restores the padding");
    await vscode.commands.executeCommand("undo");
    assert.strictEqual(doc.getText(), original);
    await doc.save();
  });

  test("an edit computed against an older document version is refused", async function () {
    this.timeout(120_000);
    const computed = await api.controller.computeAt(loginScreen, padding.line, padding.column, setPadding20);
    assert.ok(computed.result.ok);
    const editor = await vscode.window.showTextDocument(computed.document);
    await editor.edit((b) => b.insert(new vscode.Position(0, 0), "// typed meanwhile\n"));
    await assert.rejects(
      applySourceEdits(computed.document, computed.version, computed.result.edits),
      StaleDocumentError,
    );
    assert.ok(!computed.document.getText().includes("EdgeInsets.all(20)"));
    await vscode.commands.executeCommand("undo");
    await computed.document.save();
  });

  test("the engine is told the hash of the exact buffer it analyzes", async function () {
    this.timeout(120_000);
    const doc = await vscode.workspace.openTextDocument(loginScreen);
    const editor = await vscode.window.showTextDocument(doc);
    await editor.edit((b) => b.insert(new vscode.Position(0, 0), "// unsaved\n"));
    try {
      const computed = await api.controller.computeAt(loginScreen, padding.line + 1, padding.column, setPadding20);
      assert.ok(computed.result.ok, JSON.stringify(computed.result));
      const sent = api.controller.lastComputeRequest!;
      assert.strictEqual(sent.content, doc.getText(), "the unsaved buffer, not the file on disk");
      const hash = createHash("sha256").update(sent.content, "utf8").digest("hex");
      assert.strictEqual(sent.expectedSha256, hash);
      assert.strictEqual(computed.result.sourceSha256, hash, "the engine analyzed what was hashed");
    } finally {
      await vscode.commands.executeCommand("undo");
      await doc.save();
    }
  });

  test("restart and retry need a connected app; restart only one Widgetloom launched", async () => {
    assert.strictEqual(api.controller.connectionState.mode, "none");
    await assert.rejects(api.controller.hotRestart(), /only available for apps started by Widgetloom/);
    await assert.rejects(api.controller.retryReload(), /No app is running/);
  });

  test("files outside the workspace are refused", async () => {
    const outside = path.join(os.tmpdir(), "fc-outside.dart");
    fs.writeFileSync(outside, "void main() {}\n");
    try {
      await assert.rejects(api.controller.computeAt(outside, 1, 1, setPadding20), /not in the folder that is open/);
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  test("the H.264 stream is cut into whole frames, key frames carrying SPS/PPS", () => {
    const sc = [0, 0, 0, 1];
    const sps = [0x67, 0x42, 0xc0, 0x1f, 0xaa];
    const pps = [0x68, 0xce, 0x3c, 0x80];
    const idr = [0x65, 0x88, 0x84, 0x21];
    const p1a = [0x41, 0x9a, 0x02]; // first_mb_in_slice == 0: a new frame
    const p1b = [0x41, 0x1a, 0x03]; // second slice of the same frame
    const p2 = [0x41, 0x9b, 0x04];
    const bytes = Buffer.from([...sc, ...sps, ...sc, ...pps, ...sc, ...idr, ...sc, ...p1a, 0, 0, 1, ...p1b, ...sc, ...p2]);
    const units: { data: Buffer; key: boolean }[] = [];
    const parser = new AnnexBParser((data, key) => units.push({ data, key }));
    for (let i = 0; i < bytes.length; i += 5) parser.push(bytes.subarray(i, i + 5));
    parser.flush();
    assert.deepStrictEqual(
      units.map((u) => u.key),
      [true, false, false],
    );
    assert.ok(units[0].data.equals(Buffer.from([...sc, ...sps, ...sc, ...pps, ...sc, ...idr])));
    assert.ok(units[1].data.equals(Buffer.from([...sc, ...p1a, ...sc, ...p1b])));
    assert.strictEqual(avcCodecString(parser.sps!), "avc1.42c01f");
  });

  test("end to end on a device (FC_E2E_DEVICE)", async function () {
    const device = process.env.FC_E2E_DEVICE;
    if (!device) return this.skip();
    this.timeout(900_000);
    const c = api.controller;
    // Phases 2–3 run on inspector screenshots; the live video is switched on in the Phase 4 part.
    await c.handleWebviewMessage({ kind: "setLive", enabled: false });
    await c.launch(workspace, device);
    const find = (type: string, line: number) =>
      c.widgetRecords.find((r) => r.widgetType === type && r.source?.line === line && samePath(r.source.file, loginScreen));
    const button = find("Padding", padding.line);
    assert.ok(button, "Padding from login_screen.dart is in the tree");
    assert.ok(button.editable);
    assert.strictEqual(button.editKind, "editable");

    // Classification: shared (repeated) widgets are editable since 6A; the host previews their edits first.
    const items = c.widgetRecords.filter((r) => r.widgetType === "Text" && r.source?.line === 56);
    assert.strictEqual(items.length, 3, "three list items from one constructor");
    for (const t of items) {
      assert.strictEqual(t.editKind, "repeated");
      assert.strictEqual(t.repeatCount, 3);
      assert.ok(t.editable);
    }
    assert.strictEqual(c.widgetRecords.find((r) => r.widgetType === "LoginScreen")?.editKind, "custom");
    assert.strictEqual(c.widgetRecords.find((r) => r.widgetType === "MaterialApp")?.editKind, "unsupported");
    log(`frame ${c.stats.lastFrameMs} ms, tree ${c.stats.lastTreeMs} ms`);
    assert.ok(c.stats.lastFrameMs > 0 && c.stats.lastFrameMs < 1500, `inspector screenshot took ${c.stats.lastFrameMs} ms`);

    // Select → properties → Jump to Source.
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: button.runtimeId });
    assert.strictEqual(c.selectedRuntimeId, button.runtimeId);
    const editor = await c.reveal(button);
    assert.ok(samePath(editor.document.uri.fsPath, loginScreen));
    assert.strictEqual(editor.selection.active.line, padding.line - 1);
    assert.strictEqual(editor.selection.active.character, padding.column - 1);
    const props = await c.companionClient!.request("inspector.properties", { runtimeId: button.runtimeId });
    const pad = props.properties.find((p) => p.name === "padding");
    assert.ok(pad && pad.value.includes("12"), JSON.stringify(props.properties));

    // A reload Widgetloom didn't start: the tree refreshes and the selection is re-found by source.
    const refreshes = c.stats.autoRefreshes;
    const doc = await vscode.workspace.openTextDocument(loginScreen);
    const edit = new vscode.WorkspaceEdit();
    const at = doc.getText().indexOf("'Serial number'");
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(at), doc.positionAt(at + 15)), "'Serial no.'");
    await vscode.workspace.applyEdit(edit);
    await doc.save();
    await c.companionClient!.request("session.hotReload", {});
    await until(() => c.stats.autoRefreshes > refreshes, 30_000);
    await until(() => c.selectedRuntimeId !== undefined && c.selectedRuntimeId !== button.runtimeId, 15_000).catch(() => {});
    const reselected = c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId);
    assert.ok(reselected, "a widget is still selected after the reload");
    assert.strictEqual(reselected.source?.line, padding.line);
    assert.strictEqual(reselected.widgetType, "Padding");
    log(`runtime id before reload ${button.runtimeId}, after ${reselected.runtimeId}`);

    // Research: tap on the device to select.
    assert.strictEqual(await c.toggleDeviceSelect(true), true);
    const [w, h] = adbScreenSize(device);
    adb(device, "shell", "input", "tap", String(Math.round(w / 2)), String(Math.round(h * 0.36)));
    await until(() => c.stats.deviceSelections > 0, 20_000);
    const tapped = c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId);
    assert.ok(tapped?.source && samePath(path.dirname(tapped.source.file), path.dirname(loginScreen)));
    log(`device tap selected ${tapped.widgetType} at ${path.basename(tapped.source.file)}:${tapped.source.line}`);
    assert.strictEqual(await c.toggleDeviceSelect(false), false);

    const target = find("Padding", padding.line)!;
    await api.controller.handleWebviewMessage({
      kind: "applyOperation",
      operation: { ...setPadding20, widgetId: target.runtimeId },
    });
    assert.ok(fs.readFileSync(loginScreen, "utf8").includes("EdgeInsets.all(20)"));
    // 5G: phases in order, and "applied" (the only success) only after the reload.
    // The trace is capped (it shifts), so anchor on this request rather than an index.
    const since = c.messageTrace.map((l) => l.startsWith("← applyOperation")).lastIndexOf(true);
    const phases = c.messageTrace.slice(since + 1).filter((l) => l.startsWith("→ transaction") || l.startsWith("→ applied"));
    assert.deepStrictEqual(phases, ["→ transaction validating", "→ transaction applying", "→ transaction reloading", "→ applied ok"]);
    const again = api.controller.widgetRecords.find((r) => r.widgetType === "Padding" && r.source?.line === padding.line);
    assert.ok(again, "Padding is still in the tree after hot reload");

    await visualEditingLoop(c);
    await liveCanvas(c, device);
    await structuralEditing(c);
    await reloadRecovery(c);

    if (process.env.FC_DEMO_HOLD_MS) {
      // Leaves the panel showing a selection, a diff preview and the history for a screenshot.
      await vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar");
      await vscode.commands.executeCommand("workbench.action.closeSidebar");
      await vscode.commands.executeCommand("workbench.action.closeEditorsInOtherGroups");
      api.controller.openEditor();
      await until(() => api.controller.webviewReadyCount > 1, 10_000).catch(() => {});
      const text = findAt(c, "Text", lineOf("'Serial no.'") - 1)!;
      await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: text.runtimeId });
      await c.handleWebviewMessage({
        kind: "previewOperation",
        operation: { type: "setColor", widgetId: text.runtimeId, property: "color", value: "#1E88E5" },
      });
      await new Promise((r) => setTimeout(r, Number(process.env.FC_DEMO_HOLD_MS)));
    }
    await api.controller.stopApp();
  });

  /** Phase 3 (M1): preview → apply the previewed diff → hot reload + refresh, refusals, undo/redo. */
  async function visualEditingLoop(c: WidgetloomApi["controller"]): Promise<void> {
    const cmd = (command: "undo" | "redo") => c.handleWebviewMessage({ kind: "command", command });
    const selected = () => c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId);
    const timed = async (what: string, run: () => Promise<void>) => {
      const refreshes = c.stats.refreshes;
      const t0 = Date.now();
      await run();
      assert.ok(c.stats.refreshes > refreshes, `${what}: the tree and canvas were refreshed`);
      log(`${what}: write + hot reload + refresh ${Date.now() - t0} ms (${c.stats.lastReloadMessage})`);
    };
    const s0 = read();
    const historyBefore = c.historyState.labels.length;

    // setColor through the preview: the preview writes nothing, "Apply this diff" writes exactly it.
    let text = findAt(c, "Text", lineOf("'Serial no.'") - 1);
    assert.ok(text?.editable, "the 'Serial no.' Text is editable");
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: text.runtimeId });
    await c.handleWebviewMessage({
      kind: "previewOperation",
      operation: { type: "setColor", widgetId: text.runtimeId, property: "color", value: "#D32F2F" },
    });
    const preview = c.lastPreview!;
    assert.ok(preview.result.ok && preview.result.diff.includes("Color(0xFFD32F2F)"), JSON.stringify(preview.result));
    assert.strictEqual(read(), s0, "a preview never writes");
    await timed("setColor", () => c.handleWebviewMessage({ kind: "applyPreview", previewId: preview.id }));
    const s1 = read();
    assert.ok(s1.includes("color: const Color(0xFFD32F2F)"));
    text = selected();
    assert.strictEqual(text?.widgetType, "Text", "the Text stays selected after the reload");
    const color = (await c.companionClient!.request("inspector.properties", { runtimeId: text.runtimeId })).properties.find(
      (p) => p.name === "color",
    );
    log(`running app now reports color ${color?.value}`);
    assert.ok(color && /ffd32f2f|red: 0\.827/i.test(color.value), "the running app shows the new color");

    // A refusal comes back typed, with nothing written.
    await c.handleWebviewMessage({
      kind: "previewOperation",
      operation: { type: "setColor", widgetId: text.runtimeId, property: "backgroundColor", value: "#000000" },
    });
    const refused = c.lastPreview!.result;
    assert.ok(!refused.ok && refused.error.code === "unsupportedOperation", JSON.stringify(refused));
    assert.strictEqual(read(), s1);

    // A preview is not applied if the file changed after it.
    let pad = findAt(c, "Padding", lineOf("padding: const EdgeInsets.all(20)") - 1)!;
    await c.handleWebviewMessage({
      kind: "previewOperation",
      operation: { type: "setPadding", widgetId: pad.runtimeId, value: { left: 4, top: 4, right: 4, bottom: 4 } },
    });
    const stalePreview = c.lastPreview!.id;
    await typeAtTop("// typed meanwhile\n");
    await c.handleWebviewMessage({ kind: "applyPreview", previewId: stalePreview });
    assert.ok(read().includes("EdgeInsets.all(20)") && !read().includes("EdgeInsets.all(4)"), "stale preview not applied");
    await removeFirstLine();
    assert.strictEqual(read(), s1);

    // reorderChild: move the Padding up to position 2 of the Column; it stays selected at its new line.
    pad = findAt(c, "Padding", lineOf("padding: const EdgeInsets.all(20)") - 1)!;
    const column = c.widgetRecords.find((r) => r.runtimeId === pad.parentRuntimeId)!;
    assert.strictEqual(column.widgetType, "Column");
    assert.ok(column.children.indexOf(pad.runtimeId) > 1);
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: pad.runtimeId });
    await timed("reorderChild", () =>
      c.handleWebviewMessage({
        kind: "applyOperation",
        operation: { type: "reorderChild", parentWidgetId: column.runtimeId, widgetId: pad.runtimeId, targetIndex: 1 },
      }),
    );
    const s2 = read();
    assert.ok(s2.indexOf("EdgeInsets.all(20)") < s2.indexOf("'Serial no.'"), "Padding now comes before the label");
    const moved = selected();
    assert.strictEqual(moved?.widgetType, "Padding", "the moved widget is still selected");
    assert.strictEqual(moved.source?.line, lineOf("padding: const EdgeInsets.all(20)") - 1);
    const newColumn = c.widgetRecords.find((r) => r.runtimeId === moved.parentRuntimeId)!;
    assert.strictEqual(newColumn.children.indexOf(moved.runtimeId), 1, "the running app shows the new order");

    // setAlignment on the Column.
    await timed("setAlignment", () =>
      c.handleWebviewMessage({
        kind: "applyOperation",
        operation: { type: "setAlignment", widgetId: newColumn.runtimeId, axis: "main", value: "center" },
      }),
    );
    const s3 = read();
    assert.ok(s3.includes("mainAxisAlignment: MainAxisAlignment.center"));

    // History: undo/redo restore the file byte for byte and reload the app each time.
    assert.strictEqual(c.historyState.labels.length, historyBefore + 3);
    log(`history: ${c.historyState.labels.slice(historyBefore).join(" | ")}`);
    await timed("undo", () => cmd("undo"));
    assert.strictEqual(read(), s2);
    await timed("undo", () => cmd("undo"));
    assert.strictEqual(read(), s1);
    const back = selected();
    assert.strictEqual(
      back?.widgetType,
      "Padding",
      `undoing the move re-selects the Padding at line ${lineOf("padding: const EdgeInsets.all(20)") - 1}; selected ${back?.widgetType}:${back?.source?.line}, ` +
        `tree has Padding at ${c.widgetRecords.filter((r) => r.widgetType === "Padding").map((r) => r.source?.line)}`,
    );
    await timed("redo", () => cmd("redo"));
    assert.strictEqual(read(), s2);
    await cmd("undo");
    await cmd("undo");
    assert.strictEqual(read(), s0, "every Phase 3 edit undone");

    // Undo refuses when the file changed after the edit (the editor's own Ctrl+Z still works).
    await typeAtTop("// typed meanwhile\n");
    const cursor = c.historyState.cursor;
    await cmd("undo");
    assert.strictEqual(c.historyState.cursor, cursor, "undo refused");
    assert.ok(read().startsWith("// typed meanwhile") && read().includes("EdgeInsets.all(20)"));
    await removeFirstLine();
    assert.strictEqual(read(), s0);
    log("visual editing loop passed");
  }

  /**
   * Phase 4: widget rects from the running app, checked against Flutter's own
   * hit test on the device; frame-driven refresh; live video; then selecting,
   * padding/resize handles, drag-to-reorder and moving a Positioned through
   * pointer input on the real webview canvas.
   */
  async function liveCanvas(c: WidgetloomApi["controller"], device: string): Promise<void> {
    const s0 = read();
    const historyBefore = c.historyState.cursor;
    const rec = (id: string | null | undefined) => c.widgetRecords.find((r) => r.runtimeId === id);
    const local = (r: WidgetRecord | undefined) => r && `${r.widgetType}:${r.source?.line}`;
    const layout = () => c.lastLayout!;
    const box = (r: WidgetRecord) => {
      const b = layout().rects[r.runtimeId]?.box;
      assert.ok(b, `${local(r)} has a rect`);
      return { x: b[0], y: b[1], w: b[2], h: b[3] };
    };
    const center = (r: WidgetRecord) => {
      const b = box(r);
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    };
    const depth = (r: WidgetRecord) => {
      let d = 0;
      for (let p = rec(r.parentRuntimeId); p; p = rec(p.parentRuntimeId)) d++;
      return d;
    };
    /** Same rule as the canvas: the deepest widget whose visible rect contains the point. */
    const hit = (p: { x: number; y: number }) => {
      let best: WidgetRecord | undefined;
      for (const r of c.widgetRecords) {
        const v = layout().rects[r.runtimeId]?.visible;
        if (!v || v[2] <= 0 || v[3] <= 0 || p.x < v[0] || p.y < v[1] || p.x >= v[0] + v[2] || p.y >= v[1] + v[3]) continue;
        if (!best || depth(r) >= depth(best)) best = r;
      }
      return best;
    };
    const byLine = (type: string, snippet: string, offset = 0) => {
      const r = findAt(c, type, lineOf(snippet) + offset);
      assert.ok(r, `${type} at ${snippet}`);
      return r;
    };
    const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

    // Rects for the whole tree in one evaluate.
    await until(() => !!c.lastLayout && Object.keys(c.lastLayout.rects).length > 10, 15_000);
    const view = layout().view;
    const dpr = view.devicePixelRatio;
    const logicalWidth = view.physicalWidth / dpr;
    log(
      `layout: ${Object.keys(layout().rects).length} of ${c.widgetRecords.length} widgets laid out in ${c.stats.lastLayoutMs} ms, ` +
        `view ${view.physicalWidth}×${view.physicalHeight} px at dpr ${dpr}`,
    );
    let pad = byLine("Padding", "padding: const EdgeInsets.all(20)", -1);
    const padBox = box(pad);
    log(`Padding box ${JSON.stringify(padBox)}`);
    assert.ok(Math.abs(padBox.x) < 0.5 && Math.abs(padBox.w - logicalWidth) < 0.5, "the Padding spans the screen");
    assert.ok(Math.abs(padBox.h - (48 + 40)) < 1, "48 px button + 2 × 20 padding");

    // Positions match Flutter's own hit test: tap the device in select mode at each predicted spot.
    const teal = byLine("Container", "color: Colors.teal");
    const spots: [string, { x: number; y: number }, WidgetRecord][] = [
      ["label", center(byLine("Text", "'Serial no.'", -1)), byLine("Text", "'Serial no.'", -1)],
      ["padding margin", { x: padBox.x + 6, y: padBox.y + 6 }, pad],
      ["button label", center(byLine("Text", "'Submit")), byLine("Text", "'Submit")],
      ["list item", center(c.widgetRecords.find((r) => r.widgetType === "Text" && r.source?.line === lineOf("'Recent item"))!), c.widgetRecords.find((r) => r.widgetType === "Text" && r.source?.line === lineOf("'Recent item"))!],
      // Flutter's select-mode toolbar covers the bottom-left corner of the screen, so tap the square's top right.
      ["positioned square", { x: box(teal).x + box(teal).w - 8, y: box(teal).y + 8 }, teal],
    ];
    assert.strictEqual(await c.toggleDeviceSelect(true), true);
    for (const [name, p, expected] of spots) {
      const predicted = hit(p);
      assert.strictEqual(local(predicted), local(expected), `${name}: the canvas hit test picks ${local(expected)}`);
      const before = c.stats.deviceSelections;
      adb(device, "shell", "input", "tap", String(Math.round(p.x * dpr)), String(Math.round(p.y * dpr)));
      await until(() => c.stats.deviceSelections > before, 20_000);
      const onDevice = rec(c.selectedRuntimeId);
      log(`${name} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}): canvas ${local(predicted)}, Flutter ${local(onDevice)}`);
      assert.strictEqual(local(onDevice), local(predicted), `${name}: Flutter's hit test agrees`);
    }
    assert.strictEqual(await c.toggleDeviceSelect(false), false);

    // Frames drive rect and screenshot updates without a reload: press Submit on the device.
    const layouts = c.stats.layouts;
    const shots = c.stats.frameScreenshots;
    const submit = center(byLine("Text", "'Submit"));
    adb(device, "shell", "input", "tap", String(Math.round(submit.x * dpr)), String(Math.round(submit.y * dpr)));
    await until(() => c.stats.layouts > layouts && c.stats.frameScreenshots > shots, 10_000);
    const label = await c.companionClient!.request("inspector.properties", { runtimeId: byLine("Text", "'Submit").runtimeId });
    log(`after a tap on the device: ${c.stats.layouts - layouts} layout and ${c.stats.frameScreenshots - shots} screenshot updates; label ${label.properties.find((p) => p.name === "data")?.value}`);
    await settle(2000);
    const idleFrames = c.stats.frameEvents;
    const idleShots = c.stats.frameScreenshots;
    await settle(3000);
    log(`idle 3 s: ${c.stats.frameEvents - idleFrames} frame events, ${c.stats.frameScreenshots - idleShots} screenshots`);
    assert.ok(c.stats.frameScreenshots - idleShots <= 1, "a screenshot doesn't trigger more frames");

    // Live video (Q13: WebCodecs H.264 inside the editor's webview).
    await c.handleWebviewMessage({ kind: "setLive", enabled: true });
    await until(() => {
      const s = c.liveStream.state.status;
      return (s === "live" && c.videoStats.decoded > 0) || s === "unavailable" || s === "error";
    }, 30_000).catch((e) => {
      log(`video wait: ${JSON.stringify(c.liveStream)}, decoder ${JSON.stringify(c.videoStats)}`);
      throw e;
    });
    const live = c.liveStream;
    log(`video: webview H.264 ${JSON.stringify(live.support)}; ${JSON.stringify(live.state)}`);
    log(`video: ${live.chunks} chunks sent, webview decoded ${c.videoStats.decoded} (${c.videoStats.width}×${c.videoStats.height}), ${c.videoStats.errors} errors`);
    if (live.state.status === "live") {
      assert.ok(live.chunks > 0 && c.videoStats.decoded > 0 && c.videoStats.errors === 0);
    } else {
      assert.ok(live.state.reason, "an unavailable stream says why");
    }

    // Everything below is pointer input on the canvas (on the video when it is live).
    const pointer = async (events: { type: "down" | "move" | "up"; x: number; y: number }[]) => {
      c.simulateCanvasInput(events);
      await until(() => c.lastTestInput !== undefined, 10_000);
      await settle(200);
      return c.lastTestInput![0];
    };
    const click = async (p: { x: number; y: number }, expected: WidgetRecord) => {
      await pointer([{ type: "down", ...p }, { type: "up", ...p }]);
      await until(() => c.selectedRuntimeId === expected.runtimeId, 5_000).catch(() => {});
      assert.strictEqual(local(rec(c.selectedRuntimeId)), local(expected), `click at (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`);
      await settle();
    };
    const drag = (from: { x: number; y: number }, to: { x: number; y: number }) =>
      pointer([
        { type: "down", ...from },
        { type: "move", x: from.x + (to.x - from.x) / 3, y: from.y + (to.y - from.y) / 3 },
        { type: "move", x: from.x + ((to.x - from.x) * 2) / 3, y: from.y + ((to.y - from.y) * 2) / 3 },
        { type: "move", ...to },
        { type: "up", ...to },
      ]);
    const applied = async (what: string, edits: number, grabbed: string, run: () => Promise<string>) => {
      const history = c.historyState.cursor;
      const refreshes = c.stats.refreshes;
      const t0 = Date.now();
      const hit = await run();
      assert.strictEqual(hit, grabbed, `${what}: the drag starts on ${grabbed}`);
      await until(() => c.historyState.cursor >= history + edits && c.stats.refreshes >= refreshes + edits, 90_000).catch((e) => {
        log(`${what}: webview traffic ${JSON.stringify(c.messageTrace.slice(-8))}`);
        throw e;
      });
      await settle(600);
      log(`${what}: ${c.historyState.labels.slice(history, c.historyState.cursor).join(" | ")} — ${Date.now() - t0} ms to the reloaded app`);
    };

    // Padding handle: select the Padding by clicking its margin, drag its top handle down 8 px.
    pad = byLine("Padding", "padding: const EdgeInsets.all(20)", -1);
    await click({ x: box(pad).x + 6, y: box(pad).y + 6 }, pad);
    await applied("padding handle", 1, "padding-top", () =>
      drag({ x: box(pad).x + box(pad).w / 2, y: box(pad).y + 20 }, { x: box(pad).x + box(pad).w / 2, y: box(pad).y + 28 }),
    );
    const padLine = read().split("\n")[lineOf("padding: const EdgeInsets") - 1];
    assert.match(padLine, /EdgeInsets\.(fromLTRB\(20, 28, 20, 20\)|only\(.*top: 28)/, padLine);
    pad = rec(c.selectedRuntimeId)!;
    assert.strictEqual(pad.widgetType, "Padding");
    assert.ok(Math.abs(box(pad).h - (48 + 48)) < 1, `the running app shows the new padding (${box(pad).h})`);

    // Drag to reorder: move the Padding above the 'Serial no.' label.
    const column = rec(pad.parentRuntimeId)!;
    const first = rec(column.children[0])!;
    const labelRec = byLine("Text", "'Serial no.'", -1);
    const between = (center(first).y + center(labelRec).y) / 2;
    await applied("drag to reorder", 1, "canvas-overlay", () => drag({ x: box(pad).x + 6, y: box(pad).y + 6 }, { x: box(pad).x + 6, y: between }));
    const s2 = read();
    assert.ok(s2.indexOf("top: 28") < s2.indexOf("'Serial no.'") || s2.indexOf("20, 28") < s2.indexOf("'Serial no.'"), "Padding now comes before the label");
    const moved = rec(c.selectedRuntimeId)!;
    assert.strictEqual(rec(moved.parentRuntimeId)!.children.indexOf(moved.runtimeId), 1, "the running app shows the new order");

    // Positioned: the first click on the square selects the Positioned (same rect, outermost), a drag moves it.
    let square = byLine("Container", "color: Colors.teal");
    const positioned = rec(square.parentRuntimeId)!;
    assert.strictEqual(positioned.widgetType, "Positioned");
    await click(center(square), positioned);
    const stack = box(rec(positioned.parentRuntimeId)!);
    await applied("move Positioned", 1, "canvas-overlay", () => drag(center(square), { x: center(square).x + 40, y: center(square).y + 5 }));
    assert.ok(read().includes("left: 56,") && read().includes("top: 21,"), read().split("\n").slice(lineOf("Positioned(") - 1, lineOf("Positioned(") + 3).join("\n"));
    square = byLine("Container", "color: Colors.teal");
    assert.ok(Math.abs(box(square).x - stack.x - 56) < 0.5 && Math.abs(box(square).y - stack.y - 21) < 0.5, "the square moved in the app");

    // A second click goes one level in, to the Container; drag its corner handle.
    await click(center(square), square);
    const b = box(square);
    await applied("resize handle", 1, "resize-both", () => drag({ x: b.x + b.w, y: b.y + b.h }, { x: b.x + b.w + 24, y: b.y + b.h + 24 }));
    assert.ok(read().includes("Container(width: 88, height: 88, color: Colors.teal)"), read().split("\n")[lineOf("Colors.teal") - 1]);
    square = byLine("Container", "color: Colors.teal");
    assert.ok(Math.abs(box(square).w - 88) < 0.5 && Math.abs(box(square).h - 88) < 0.5, "the app shows the new size");

    // Every canvas edit is one undoable history entry; the corner resize is one setSize (5E.2).
    assert.strictEqual(c.historyState.cursor, historyBefore + 4);
    assert.match(c.historyState.labels[c.historyState.cursor - 1], /size → 88 × 88/);
    for (let i = 0; i < 4; i++) await c.handleWebviewMessage({ kind: "command", command: "undo" });
    assert.strictEqual(read(), s0, "every Phase 4 edit undone");
    log("live canvas passed");
  }

  /** Phase 4b: wrap / unwrap / insert / delete as typed structural operations. */
  async function structuralEditing(c: WidgetloomApi["controller"]): Promise<void> {
    const s0 = read();
    const historyBefore = c.historyState.cursor;
    const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));
    const applied = async (what: string, run: () => Promise<void>) => {
      const history = c.historyState.cursor;
      const refreshes = c.stats.refreshes;
      const t0 = Date.now();
      await run();
      await until(() => c.historyState.cursor >= history + 1 && c.stats.refreshes >= refreshes + 1, 90_000);
      await settle();
      log(`${what}: ${c.historyState.labels.slice(history, c.historyState.cursor).join(" | ")} — ${Date.now() - t0} ms`);
    };
    const selected = () => c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId);

    // Wrap the teal Container with Padding.
    let square = findAt(c, "Container", lineOf("color: Colors.teal"));
    assert.ok(square, `teal Container not in tree (line ${lineOf("color: Colors.teal")})`);
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: square.runtimeId });
    await applied("wrap Padding", () =>
      c.handleWebviewMessage({
        kind: "applyOperation",
        operation: { type: "wrapWidget", widgetId: square.runtimeId, wrapper: "Padding" },
      }),
    );
    assert.ok(/Padding\(\s*padding: const EdgeInsets\.all\(8\),\s*child: Container\(/.test(read()), read());
    const wrapped = selected();
    assert.strictEqual(wrapped?.widgetType, "Padding", "selection moves to the new Padding");

    // Unwrap that Padding back to the Container.
    await applied("unwrap Padding", () =>
      c.handleWebviewMessage({
        kind: "applyOperation",
        operation: { type: "unwrapWidget", widgetId: wrapped!.runtimeId },
      }),
    );
    assert.ok(!/Padding\(\s*padding: const EdgeInsets\.all\(8\),\s*child: Container\(/.test(read()), "Padding gone");
    assert.ok(read().includes("color: Colors.teal)"), read());
    assert.strictEqual(selected()?.widgetType, "Container", "selection lands on the revealed Container");

    // Insert SizedBox(height: 16) into the Column right after the Serial label.
    // Text's creationLocation is the `Text(` line, one above the string literal.
    const label = findAt(c, "Text", lineOf("'Serial") - 1);
    assert.ok(label, `Serial label Text at line ${lineOf("'Serial") - 1}`);
    const column = c.widgetRecords.find((r) => r.runtimeId === label.parentRuntimeId)!;
    assert.strictEqual(column.widgetType, "Column");
    const index = column.children.indexOf(label.runtimeId) + 1;
    await applied("insert SizedBox", () =>
      c.handleWebviewMessage({
        kind: "applyOperation",
        operation: { type: "insertWidget", parentWidgetId: column.runtimeId, index, template: "SizedBoxHeight" },
      }),
    );
    assert.ok(read().includes("SizedBox(height: 16)"), read());
    const inserted = findAt(c, "SizedBox", lineOf("SizedBox(height: 16)"));
    assert.ok(inserted, "SizedBox is in the tree");
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: inserted.runtimeId });

    // Delete the inserted SizedBox.
    await applied("delete SizedBox", () =>
      c.handleWebviewMessage({
        kind: "applyOperation",
        operation: { type: "deleteWidget", widgetId: inserted.runtimeId },
      }),
    );
    assert.ok(!read().includes("SizedBox(height: 16)"), "SizedBox removed from source");
    assert.ok(!c.widgetRecords.some((r) => r.widgetType === "SizedBox" && r.source?.line === inserted.source?.line));

    assert.strictEqual(c.historyState.cursor, historyBefore + 4);
    for (let i = 0; i < 4; i++) await c.handleWebviewMessage({ kind: "command", command: "undo" });
    assert.strictEqual(read(), s0, "every Phase 4b edit undone");
    log("structural editing passed");
  }

  /** Phase 5A: Retry reload writes nothing; hot restart reconnects to the new isolate and keeps the selection. */
  async function reloadRecovery(c: WidgetloomApi["controller"]): Promise<void> {
    const before = read();
    const target = findAt(c, "Padding", padding.line)!;
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: target.runtimeId });

    const trace = <T>(p: Promise<T>) => p.catch((e) => { log(`trace:\n${c.messageTrace.slice(-12).join("\n")}`); throw e; });
    await trace(c.retryReload());
    log("retry reload done");
    assert.strictEqual(read(), before, "Retry reload writes nothing");

    const idsBefore = new Set(c.widgetRecords.map((r) => r.runtimeId));
    const started = Date.now();
    await trace(c.hotRestart());
    log(`hot restart + refresh ${Date.now() - started} ms`);
    assert.strictEqual(read(), before, "hot restart writes nothing");
    assert.ok(c.widgetRecords.length > 0, "tree after restart");
    const reselected = c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId);
    assert.ok(reselected, "selection re-found after restart");
    assert.strictEqual(reselected.widgetType, "Padding");
    assert.strictEqual(reselected.source?.line, padding.line);
    log(`runtime id before restart ${target.runtimeId} (known: ${idsBefore.has(reselected.runtimeId)}), after ${reselected.runtimeId}`);
    // The inspector talks to the new isolate.
    const props = await c.companionClient!.request("inspector.properties", { runtimeId: reselected.runtimeId });
    assert.ok(props.properties.some((p) => p.name === "padding"));
    log("reload recovery passed");
  }

  async function typeAtTop(text: string): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(loginScreen);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(0, 0), text);
    await vscode.workspace.applyEdit(edit);
    await doc.save();
  }

  async function removeFirstLine(): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(loginScreen);
    const edit = new vscode.WorkspaceEdit();
    edit.delete(doc.uri, new vscode.Range(0, 0, 1, 0));
    await vscode.workspace.applyEdit(edit);
    await doc.save();
  }

  suiteTeardown(async () => {
    await api?.controller.shutdown();
  });
});
