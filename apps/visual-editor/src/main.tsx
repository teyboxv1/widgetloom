import type { HostToWebview } from "@widgetloom/protocol";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { useEditor } from "./store";
import { replayPointer } from "./testInput";
import { liveVideo, reportVideoSupport } from "./video";
import { send } from "./vscode";
import "@vscode/codicons/dist/codicon.css";
import "./index.css";

window.addEventListener("message", (event: MessageEvent<HostToWebview>) => {
  const message = event.data;
  if (!message || typeof message !== "object" || !("kind" in message)) return;
  if (message.kind === "videoChunk") {
    liveVideo.decode(message.data, message.key, message.timestamp);
    return;
  }
  if (message.kind === "testInput") {
    void replayPointer(message.events);
    return;
  }
  useEditor.getState().receive(message);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

send({ kind: "ready" });
void reportVideoSupport();
