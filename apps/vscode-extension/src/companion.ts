import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import * as vscode from "vscode";
import {
  companionProtocolVersion,
  type CompanionMethod,
  type CompanionMethods,
  type CompanionNotifications,
} from "@widgetloom/protocol";
import type { FlutterSdk } from "./sdk";

export class CompanionError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

type Notification = {
  [K in keyof CompanionNotifications]: { method: K; params: CompanionNotifications[K] };
}[keyof CompanionNotifications];

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** How to launch the companion: the bundled executable, or `dart run` in a dev checkout. */
export function companionCommand(extensionPath: string, sdk: FlutterSdk): { command: string; args: string[] } {
  const exe = path.join(extensionPath, "bin", process.platform === "win32" ? "fc_companion.exe" : "fc_companion");
  const sdkArgs = [...(sdk.dartSdk ? ["--dart-sdk", sdk.dartSdk] : []), "--flutter", sdk.flutter];
  // Tests only: a companion built elsewhere, when bin/ is held open by another window.
  const override = process.env.FC_COMPANION_EXE;
  if (override && fs.existsSync(override)) return { command: override, args: sdkArgs };
  if (fs.existsSync(exe)) return { command: exe, args: sdkArgs };
  const devEntry = path.resolve(extensionPath, "..", "..", "packages", "dart-runtime", "bin", "fc_companion.dart");
  if (sdk.dart && fs.existsSync(devEntry)) {
    return { command: sdk.dart, args: ["run", devEntry, ...sdkArgs] };
  }
  throw new Error("Widgetloom companion not found (expected bin/fc_companion executable).");
}

/** JSON-RPC 2.0 client over the companion's stdio (one message per line). */
export class CompanionClient implements vscode.Disposable {
  private readonly process: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private exited = false;
  private readonly notifications = new vscode.EventEmitter<Notification>();
  private readonly exitEmitter = new vscode.EventEmitter<number | null>();
  readonly onNotification = this.notifications.event;
  readonly onExit = this.exitEmitter.event;

  private constructor(
    command: string,
    args: string[],
    cwd: string,
    private readonly log: vscode.OutputChannel,
  ) {
    log.appendLine(`[companion] ${command} ${args.join(" ")}`);
    this.process = spawn(command, args, { cwd, stdio: "pipe", windowsHide: true });
    readline.createInterface({ input: this.process.stdout }).on("line", (line) => this.onLine(line));
    readline.createInterface({ input: this.process.stderr }).on("line", (line) => log.appendLine(`[companion] ${line}`));
    this.process.on("error", (e) => this.fail(e));
    this.process.on("exit", (code) => {
      this.exited = true;
      this.fail(new Error(`companion exited with code ${code}`));
      this.exitEmitter.fire(code);
    });
  }

  static async start(extensionPath: string, sdk: FlutterSdk, cwd: string, log: vscode.OutputChannel) {
    const { command, args } = companionCommand(extensionPath, sdk);
    const client = new CompanionClient(command, args, cwd, log);
    const info = await client.request("initialize", {});
    if (info.protocolVersion !== companionProtocolVersion) {
      client.dispose();
      throw new Error(
        `companion protocol ${info.protocolVersion} does not match extension protocol ${companionProtocolVersion}`,
      );
    }
    log.appendLine(`[companion] ready (Dart ${info.dartVersion.split(" ")[0]})`);
    return { client, info };
  }

  get isRunning(): boolean {
    return !this.exited;
  }

  request<M extends CompanionMethod>(method: M, params: CompanionMethods[M][0]): Promise<CompanionMethods[M][1]> {
    if (this.exited) return Promise.reject(new Error("companion is not running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.process.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  private onLine(line: string): void {
    let msg: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };
    try {
      msg = JSON.parse(line);
    } catch {
      this.log.appendLine(`[companion] non-protocol output: ${line}`);
      return;
    }
    if (typeof msg.id === "number" && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new CompanionError(msg.error.code, msg.error.message));
      else p.resolve(msg.result);
    } else if (typeof msg.method === "string") {
      this.notifications.fire(msg as Notification);
    }
  }

  private fail(error: Error): void {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }

  async shutdown(): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolve) => this.process.once("exit", () => resolve()));
    try {
      await Promise.race([this.request("shutdown", {}), timeout(5000)]);
      await Promise.race([exited, timeout(5000)]);
    } catch {
      // fall through to kill
    }
    this.dispose();
  }

  dispose(): void {
    if (!this.exited) this.process.kill();
    this.notifications.dispose();
    this.exitEmitter.dispose();
  }
}

function timeout(ms: number): Promise<never> {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}
