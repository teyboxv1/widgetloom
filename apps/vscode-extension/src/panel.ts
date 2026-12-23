import * as crypto from "node:crypto";
import * as vscode from "vscode";
import type { HostToWebview } from "@widgetloom/protocol";

/** The React visual editor (apps/visual-editor, built into media/editor). */
export class EditorPanel implements vscode.Disposable {
  static readonly viewType = "widgetloom.editor";
  private readonly panel: vscode.WebviewPanel;
  readonly onDidDispose: vscode.Event<void>;

  constructor(extensionUri: vscode.Uri, onMessage: (message: unknown) => void) {
    const assets = vscode.Uri.joinPath(extensionUri, "media", "editor");
    this.panel = vscode.window.createWebviewPanel(EditorPanel.viewType, "Widgetloom", vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [assets],
    });
    this.onDidDispose = this.panel.onDidDispose;
    this.panel.webview.html = this.html(assets);
    this.panel.webview.onDidReceiveMessage(onMessage);
  }

  private html(assets: vscode.Uri): string {
    const webview = this.panel.webview;
    const nonce = crypto.randomBytes(16).toString("base64");
    const script = webview.asWebviewUri(vscode.Uri.joinPath(assets, "index.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(assets, "index.css"));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource}`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <title>Widgetloom</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  post(message: HostToWebview): void {
    void this.panel.webview.postMessage(message);
  }

  reveal(): void {
    this.panel.reveal();
  }

  get visible(): boolean {
    return this.panel.visible;
  }

  dispose(): void {
    this.panel.dispose();
  }
}
