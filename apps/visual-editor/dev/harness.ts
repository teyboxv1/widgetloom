/**
 * Dev harness for the editor webview, outside VS Code: replays host messages
 * recorded from a real Brew session (brew.test.ts with FC_RECORD_WEBVIEW) up
 * to a named checkpoint, so the UI can be inspected and screenshotted at any
 * size and theme. Nothing here ships: vite build only bundles src/main.tsx.
 *
 *   npx vite dev --config vite.config.ts
 *   http://localhost:5199/?checkpoint=canvas-drinkcard&theme=dark
 *
 * Query: checkpoint (default: the first), theme=dark|light|hc, extra=kind,kind
 * (also replay the last recorded message of those kinds, e.g. projectComponents).
 */
import { vscodeThemeVariables } from "./vscodeTheme";

interface Recording {
  messages: { kind: string }[];
  checkpoints: Record<string, number>;
}

const params = new URLSearchParams(location.search);
const theme = (params.get("theme") ?? "dark") as "dark" | "light" | "hc";
document.body.classList.add(theme === "light" ? "vscode-light" : theme === "hc" ? "vscode-high-contrast" : "vscode-dark");
document.body.dataset.vscodeThemeKind = theme === "light" ? "vscode-light" : theme === "hc" ? "vscode-high-contrast" : "vscode-dark";
for (const [k, v] of Object.entries(vscodeThemeVariables(theme))) document.documentElement.style.setProperty(k, v);

const sent: unknown[] = [];
let state: unknown;
(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
  postMessage: (m: unknown) => {
    sent.push(m);
    console.info("[webview → host]", m);
  },
  getState: () => state,
  setState: (s: unknown) => (state = s),
});
(window as unknown as { harnessSent: unknown[] }).harnessSent = sent;

const recording: Recording = await (await fetch("./recording.json")).json();
const names = Object.keys(recording.checkpoints);
const name = params.get("checkpoint") ?? names[0];
const end = recording.checkpoints[name];
if (end === undefined) throw new Error(`no checkpoint ${name}; recorded: ${names.join(", ")}`);
const extra = new Set((params.get("extra") ?? "").split(",").filter(Boolean));
const tail = [...extra].map((kind) => recording.messages.findLast((m) => m.kind === kind)).filter((m) => !!m);

await import("../src/main");
for (const m of [...recording.messages.slice(0, end), ...tail]) window.postMessage(m, "*");
document.title = `harness · ${name} · ${theme}`;
(window as unknown as { harnessReady: boolean }).harnessReady = true;
