import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import * as vscode from "vscode";
import { parsePreviewerLine, type PreviewerEvent } from "@widgetloom/protocol";
import type { FlutterSdk } from "./sdk";

/** How the previewer is shown: headless Chrome (no window), the default. */
export type PreviewerDisplay = "headless" | "webServer" | "window";

export interface PreviewerEndpoints {
  /** The previewer page. */
  url: string;
  /** The previewer app's VM service (DWDS). */
  wsUri: string;
}

const START_TIMEOUT_MS = 6 * 60_000;

/** A start that failed, in words for the person waiting. What the tool printed is in its log. */
export class PreviewerError extends Error {}

/** Arguments for `flutter widget-preview start` for a [display] mode. */
export function previewerArgs(display: PreviewerDisplay): string[] {
  const args = ["widget-preview", "start", "--machine"];
  if (display === "headless") args.push("--headless");
  if (display === "webServer") args.push("--web-server");
  return args;
}

/**
 * `flutter widget-preview start --machine` for one Flutter package, run until
 * disposed (Phase 7 S5). Every start is cold (the tool builds its scaffold in
 * a new temp folder), so it is started once and kept.
 */
export class Previewer implements vscode.Disposable {
  private process: ChildProcessWithoutNullStreams | undefined;
  private disposed = false;
  private readonly exitEmitter = new vscode.EventEmitter<number | null>();
  readonly onExit = this.exitEmitter.event;
  endpoints: PreviewerEndpoints | undefined;

  constructor(
    private readonly sdk: FlutterSdk,
    readonly projectDir: string,
    private readonly log: Pick<vscode.OutputChannel, "appendLine">,
    private readonly display: PreviewerDisplay = "headless",
  ) {}

  get isRunning(): boolean {
    return !!this.process && this.process.exitCode === null && !this.disposed;
  }

  /** `flutter pub get` when the package has never been resolved: without it the previewer finds no previews. */
  async ensurePackageConfig(progress: (text: string) => void): Promise<void> {
    if (fs.existsSync(path.join(this.projectDir, ".dart_tool", "package_config.json"))) return;
    progress("Getting the packages your app needs…");
    this.log.appendLine(`[previewer] flutter pub get (in ${this.projectDir})`);
    await new Promise<void>((resolve, reject) => {
      const p = spawn(this.sdk.flutter, ["pub", "get"], { cwd: this.projectDir, shell: process.platform === "win32", windowsHide: true });
      this.process = p;
      for (const out of [p.stdout, p.stderr]) readline.createInterface({ input: out }).on("line", (line) => this.log.appendLine(`[previewer] ${line}`));
      p.on("error", reject);
      p.on("exit", (code) => {
        if (this.process === p) this.process = undefined;
        if (code === 0) resolve();
        else reject(new PreviewerError("The packages your app needs could not be downloaded. Check your internet connection, then choose Try again."));
      });
    });
  }

  /** Starts the previewer and resolves once its VM service is up and previews are loaded. Retries once on Flutter's startup race. */
  async start(progress: (text: string) => void): Promise<PreviewerEndpoints> {
    await this.ensurePackageConfig(progress);
    if (this.disposed) throw new PreviewerError("Preparing the previews was cancelled.");
    try {
      return await this.startOnce(progress);
    } catch (e) {
      if (!(e instanceof LspRaceError) || this.disposed) throw e;
      this.log.appendLine("[previewer] the analysis server was not ready; starting again");
      progress("Flutter was not ready. Starting the previews once more…");
      return this.startOnce(progress);
    }
  }

  private startOnce(progress: (text: string) => void): Promise<PreviewerEndpoints> {
    const args = previewerArgs(this.display);
    this.log.appendLine(`[previewer] ${this.sdk.flutter} ${args.join(" ")} (in ${this.projectDir})`);
    const child = spawn(this.sdk.flutter, args, { cwd: this.projectDir, shell: process.platform === "win32", windowsHide: true });
    this.process = child;
    const started = Date.now();
    return new Promise<PreviewerEndpoints>((resolve, reject) => {
      let url: string | undefined;
      let wsUri: string | undefined;
      let race = false;
      let settled = false;
      const timer = setTimeout(() => finish(new PreviewerError("The previews were not ready after 6 minutes. Choose Try again.")), START_TIMEOUT_MS);
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          this.kill();
          reject(error);
        } else {
          this.endpoints = { url: url!, wsUri: wsUri! };
          this.log.appendLine(`[previewer] ready in ${((Date.now() - started) / 1000).toFixed(1)} s: ${url}`);
          resolve(this.endpoints);
        }
      };
      const onEvent = (e: PreviewerEvent) => {
        switch (e.type) {
          case "started":
            url = e.url;
            return;
          case "vmService":
            wsUri = e.wsUri;
            return;
          case "lspRace":
            race = true;
            return;
          case "done":
            if (wsUri && url) finish();
            return;
          case "log":
            if (e.level !== "trace") {
              this.log.appendLine(`[previewer] ${e.message.split("\n")[0]}`);
              const step = settled || e.level !== "status" ? undefined : progressText(e.message);
              if (step) progress(step);
            }
        }
      };
      readline.createInterface({ input: child.stdout }).on("line", (line) => parsePreviewerLine(line).forEach(onEvent));
      readline.createInterface({ input: child.stderr }).on("line", (line) => this.log.appendLine(`[previewer] ${line}`));
      child.on("error", (e) => finish(e));
      child.on("exit", (code) => {
        if (this.process === child) this.process = undefined;
        if (!settled) this.log.appendLine(`[previewer] exited with code ${code} before it was ready`);
        finish(race ? new LspRaceError() : new PreviewerError("Flutter's preview tool stopped before the previews were ready. Details shows what it reported. Then choose Try again."));
        if (settled) this.exitEmitter.fire(code);
      });
    });
  }

  /** Stops the previewer and the Chrome it started (the whole process tree). */
  private kill(): void {
    const child = this.process;
    this.process = undefined;
    if (!child?.pid || child.exitCode !== null) return;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
    } else {
      child.kill("SIGTERM");
    }
  }

  dispose(): void {
    this.disposed = true;
    this.kill();
    this.exitEmitter.dispose();
  }
}

class LspRaceError extends PreviewerError {
  constructor() {
    super("Flutter was not ready to show previews. Choose Try again.");
  }
}

/** The step a previewer message stands for, in plain words. Anything else stays in the log: it may hold paths. */
export function progressText(message: string): string | undefined {
  const first = message.split("\n")[0].trim();
  if (first.startsWith("Creating widget preview scaffolding")) return "Setting up the previews…";
  if (first.startsWith("Launching analysis server")) return "Reading your code…";
  if (first.startsWith("Launching the Widget Preview Scaffold")) return "Building the previews…";
  if (first.startsWith("Waiting for connection")) return "Opening the previews…";
  return undefined;
}
