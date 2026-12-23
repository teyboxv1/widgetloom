import type { WebviewToHost } from "@widgetloom/protocol";

interface VsCodeApi {
  postMessage(message: WebviewToHost): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let memoryState: unknown;

const api: VsCodeApi =
  typeof acquireVsCodeApi === "function"
    ? acquireVsCodeApi()
    : {
        postMessage: (m) => console.info("[no VS Code host]", m),
        getState: () => memoryState,
        setState: (s) => (memoryState = s),
      };

export function send(message: WebviewToHost): void {
  api.postMessage(message);
}

/** Webview state that VS Code keeps across reloads of the panel (not across restarts of VS Code). */
export function loadState(): unknown {
  return api.getState();
}

export function saveState(state: unknown): void {
  api.setState(state);
}
