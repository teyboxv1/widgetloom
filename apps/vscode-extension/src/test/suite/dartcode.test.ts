import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { WidgetloomApi } from "../../extension";
import { log, padding, samePath, setPadding20, until } from "./util";

const workspace = process.env.FC_SMOKE_WORKSPACE!;
const loginScreen = path.join(workspace, "lib", "screens", "login_screen.dart");

/**
 * Research Q7: attach to an app that Dart-Code (the Dart/Flutter extension)
 * started. Runs only with Dart-Code installed in the test VS Code
 * (FC_DART_CODE=1 in runTests).
 */
suite("Widgetloom + Dart-Code", () => {
  let api: WidgetloomApi;

  suiteSetup(async () => {
    api = await vscode.extensions.getExtension<WidgetloomApi>("widgetloom.widgetloom")!.activate();
    assert.ok(vscode.extensions.getExtension("Dart-Code.flutter"), "Dart-Code's Flutter extension is installed");
  });

  test("auto-attaches to an app started with Dart-Code's debugger, edits and hot reloads it", async function () {
    const device = process.env.FC_E2E_DEVICE;
    if (!device) return this.skip();
    this.timeout(900_000);
    const c = api.controller;
    c.openEditor();

    const folder = vscode.workspace.workspaceFolders![0];
    const started = await vscode.debug.startDebugging(folder, {
      type: "dart",
      name: "Widgetloom Q7",
      request: "launch",
      program: "lib/main.dart",
      deviceId: device,
    });
    assert.ok(started, "Dart-Code accepted the launch");
    try {
      await attachEditReload(c);
    } finally {
      await vscode.debug.stopDebugging();
    }
    await until(() => c.connectionState.mode === "none", 60_000);
  });

  async function attachEditReload(c: WidgetloomApi["controller"]): Promise<void> {
    await until(() => c.dartCodeSessions.length > 0, 600_000);
    log(`Dart-Code published ${c.dartCodeSessions[0].vmServiceUri}`);
    await until(() => c.connectionState.mode === "attached" && c.widgetRecords.length > 0, 120_000);
    assert.ok(c.connectionState.debugSession?.startsWith("Widgetloom Q7"), c.connectionState.debugSession);

    const target = c.widgetRecords.find(
      (r) => r.widgetType === "Padding" && r.source?.line === padding.line && samePath(r.source.file, loginScreen),
    );
    assert.ok(target?.editable, "Padding is in the tree and editable");

    // Hot reload goes through the Flutter tool's registered `reloadSources` service.
    const reload = await c.companionClient!.request("session.hotReload", {});
    log(`hot reload via attach: ${reload.message} (${reload.ms} ms)`);
    assert.match(reload.message, /Flutter tool/);

    await c.handleWebviewMessage({ kind: "applyOperation", operation: { ...setPadding20, widgetId: target.runtimeId } });
    assert.ok(fs.readFileSync(loginScreen, "utf8").includes("EdgeInsets.all(20)"));
    await until(() => c.widgetRecords.some((r) => r.widgetType === "Padding" && r.source?.line === padding.line), 30_000);
    log(`reload after apply: ${c.stats.lastReloadMessage}`);
    const started = Date.now();
    let pad: { value: string } | undefined;
    while (Date.now() - started < 15_000) {
      const props = await c.companionClient!.request("inspector.properties", {
        runtimeId: c.widgetRecords.find((r) => r.widgetType === "Padding" && r.source?.line === padding.line)!.runtimeId,
      });
      pad = props.properties.find((p) => p.name === "padding");
      if (pad?.value.includes("20")) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    log(`padding after apply + reload: ${pad?.value} (+${Date.now() - started} ms after apply returned)`);
    assert.ok(pad?.value.includes("20"), "the running app shows the new padding");
  }

  suiteTeardown(async () => {
    await api?.controller.shutdown();
  });
});
