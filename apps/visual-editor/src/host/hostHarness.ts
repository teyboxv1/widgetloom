/**
 * The extension host's real controller, with its real wiring to a stand-in
 * companion: replies are per method, and notifications are sent with [notify].
 * Tests only.
 */
import { fileURLToPath } from "node:url";
import type { HostToWebview, TransformRequest, WidgetRecord } from "@widgetloom/protocol";
import { offsetAt } from "@widgetloom/protocol";
import { createHash } from "node:crypto";
import * as stub from "./vscodeStub";

export const MAIN = "C:/w/lib/main.dart";
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const never = new Promise<never>(() => {});

type Reply = (params: never) => unknown;

export interface Host {
  handleWebviewMessage(raw: unknown): Promise<void>;
  refresh(): Promise<void>;
  stalePicture: { reason: string; text: string } | undefined;
  selectedRuntimeId: string | undefined;
  dispose(): void;
}

export const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], ...r,
});

/** Replaces `name: old` in the call at the request's position. */
export function setArgument(r: TransformRequest, name: string, value: string, extra: object = {}) {
  const text = r.content!;
  const start = offsetAt(text, { line: r.line!, column: r.column! })!;
  const m = new RegExp(`${name}: (\\w+)`).exec(text.slice(start))!;
  return {
    ok: true, file: r.file, sourceSha256: sha(text), newSha256: "", target: { widgetType: "", line: r.line, column: r.column },
    edits: [{ offset: start + m.index + name.length + 2, length: m[1].length, replacement: value }], changedLines: 1, diff: "", elapsedMs: 1, ...extra,
  };
}

const module = (name: string) => import(/* @vite-ignore */ fileURLToPath(new URL(`../../../vscode-extension/src/${name}.ts`, import.meta.url)));

export async function startHost(source: string, records: WidgetRecord[], replies: Record<string, Reply>) {
  stub.documents.clear();
  stub.writes.length = 0;
  const document = stub.openDocument(MAIN, source);
  const posted: HostToWebview[] = [];
  const log: string[] = [];
  const requests: { method: string; params: unknown }[] = [];
  const all: Record<string, Reply> = {
    "inspector.tree": () => ({ rootIds: [records[0].runtimeId], records, elapsedMs: 1 }),
    "inspector.rects": () => ({ rects: {}, devicePixelRatio: 1, physicalWidth: 1, physicalHeight: 1, elapsedMs: 1, app: app.state }),
    "inspector.appState": () => app.state,
    "inspector.screenshot": () => ({ pngBase64: "x", logicalWidth: 1, logicalHeight: 1, elapsedMs: 1 }),
    "inspector.layout": () => ({}),
    "inspector.properties": () => ({ properties: [], textDirection: "ltr" }),
    "inspector.tap": () => null,
    "inspector.fill": () => ({ facts: [] }),
    "engine.projectSymbols": () => ({ ok: false, error: { code: "x", message: "x" } }),
    "engine.inspect": () => ({ ok: true, file: MAIN, sourceSha256: "", elapsedMs: 1, status: "resolved", target: {}, operations: [], unavailable: [], properties: [] }),
    "session.hotReload": () => ({ message: "Reloaded", ms: 5 }),
    ...replies,
  };
  const app = { state: { lifecycle: "resumed", frames: true, platform: "web" } };
  const notifications = new stub.EventEmitter<{ method: string; params: unknown }>();
  const client = {
    isRunning: true,
    onNotification: notifications.event,
    onExit: () => ({ dispose() {} }),
    shutdown: async () => {},
    dispose() {},
    request: async (method: string, params: never) => {
      requests.push({ method, params });
      if (!all[method]) throw new Error(`unexpected ${method}`);
      return all[method](params);
    },
  };
  const { CompanionClient } = (await module("companion")) as { CompanionClient: { start: unknown } };
  CompanionClient.start = async () => ({ client });
  const { Controller } = (await module("controller")) as { Controller: new (...args: unknown[]) => Host };
  const host = new Controller({ extensionPath: "C:/ext", subscriptions: [] }, { appendLine: (l: string) => log.push(l) });
  Object.assign(host, {
    sdk: { root: "", source: "test" },
    panel: { post: (m: HostToWebview) => posted.push(m), dispose() {} },
    // The files only exist in memory.
    ensureReloadSeesFile: () => {},
  });
  await (host as unknown as { ensureCompanion(): Promise<unknown> }).ensureCompanion();
  Object.assign(host, { connection: { mode: "launched", deviceId: "chrome" } });
  await host.refresh();
  posted.length = 0;
  return {
    host, posted, log, requests, document, app, replies: all,
    notify: (method: string, params: unknown = {}) => notifications.fire({ method, params }),
    last: (kind: HostToWebview["kind"]) => posted.filter((m) => m.kind === kind).at(-1) as never as Record<string, never> | undefined,
  };
}
