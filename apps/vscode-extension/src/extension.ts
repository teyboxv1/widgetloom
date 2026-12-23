import * as vscode from "vscode";
import { Controller, errorMessage } from "./controller";

export interface WidgetloomApi {
  controller: Controller;
}

let controller: Controller | undefined;

export function activate(context: vscode.ExtensionContext): WidgetloomApi {
  const log = vscode.window.createOutputChannel("Widgetloom");
  controller = new Controller(context, log);
  const c = controller;

  const command = (id: string, run: () => Promise<unknown> | unknown) =>
    vscode.commands.registerCommand(id, async () => {
      try {
        await run();
      } catch (e) {
        log.appendLine(`[${id}] ${errorMessage(e)}`);
        void vscode.window.showErrorMessage(`Widgetloom: ${errorMessage(e)}`);
      }
    });

  context.subscriptions.push(
    log,
    c,
    command("widgetloom.startApp", () => c.startApp()),
    command("widgetloom.openEditor", () => c.openEditor()),
    command("widgetloom.connect", () => c.connect()),
    command("widgetloom.stopApp", () => c.stopApp()),
    command("widgetloom.refresh", () => c.refresh()),
    command("widgetloom.toggleDeviceSelect", () => c.toggleDeviceSelect()),
    command("widgetloom.openComponentCanvas", () => c.openComponentCanvas()),
  );
  return { controller: c };
}

export async function deactivate(): Promise<void> {
  await controller?.shutdown();
  controller = undefined;
}
