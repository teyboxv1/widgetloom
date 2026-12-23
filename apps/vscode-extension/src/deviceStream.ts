import { execFile, spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { StreamState } from "@widgetloom/protocol";

/** Finds adb in the Android SDK (ANDROID_HOME, ANDROID_SDK_ROOT, default install folders) or on PATH. */
export function findAdb(): string | undefined {
  const exe = process.platform === "win32" ? "adb.exe" : "adb";
  const home = process.env.HOME ?? process.env.USERPROFILE;
  const sdks = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android", "Sdk"),
    home && path.join(home, "Library", "Android", "sdk"),
    home && path.join(home, "Android", "Sdk"),
  ];
  for (const sdk of sdks) {
    const candidate = sdk && path.join(sdk, "platform-tools", exe);
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = dir && path.join(dir, exe);
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function adbRun(adb: string, args: string[], timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(adb, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`adb ${args.join(" ")}: ${stderr.trim() || error.message}`));
      else resolve(stdout);
    });
  });
}

/** Serials of devices adb can talk to. */
export async function adbDevices(adb: string): Promise<string[]> {
  const out = await adbRun(adb, ["devices"]);
  return out
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 2 && p[1] === "device")
    .map((p) => p[0]);
}

const START_CODE = Buffer.from([0, 0, 0, 1]);

/**
 * Splits an H.264 Annex B byte stream into access units (one per frame).
 * A NAL unit is only known to be complete when the next start code arrives,
 * so [flush] treats the buffered tail as complete; the caller invokes it
 * when the stream goes quiet (screenrecord only sends frames on change).
 */
export class AnnexBParser {
  private buffer: Buffer = Buffer.alloc(0);
  private unit: Buffer[] = [];
  private unitHasSlice = false;
  private unitIsKey = false;
  sps: Buffer | undefined;
  pps: Buffer | undefined;

  constructor(private readonly onUnit: (data: Buffer, key: boolean) => void) {}

  push(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    let start = this.nextStartCode(0);
    if (start < 0) return;
    for (;;) {
      const next = this.nextStartCode(start + 3);
      if (next < 0) break;
      this.nal(this.buffer.subarray(start + 3, next));
      start = next;
    }
    this.buffer = this.buffer.subarray(start);
  }

  flush(): void {
    const start = this.nextStartCode(0);
    if (start >= 0 && this.buffer.length > start + 3) {
      this.nal(this.buffer.subarray(start + 3));
      this.buffer = Buffer.alloc(0);
    }
    if (this.unitHasSlice) this.emit();
  }

  private nextStartCode(from: number): number {
    const b = this.buffer;
    for (let i = from; i + 2 < b.length; i++) {
      if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) return i;
    }
    return -1;
  }

  private nal(raw: Buffer): void {
    let end = raw.length;
    while (end > 0 && raw[end - 1] === 0) end--; // trailing zero of a 4-byte start code
    const nal = Buffer.from(raw.subarray(0, end));
    if (nal.length === 0) return;
    const type = nal[0] & 0x1f;
    const slice = type === 1 || type === 5;
    if (type === 7) this.sps = nal;
    if (type === 8) this.pps = nal;
    // A new frame starts at a non-slice NAL after slices, or at a slice whose first_mb_in_slice is 0.
    if (this.unitHasSlice && (!slice || (nal.length > 1 && (nal[1] & 0x80) !== 0))) this.emit();
    this.unit.push(nal);
    if (slice) this.unitHasSlice = true;
    if (type === 5) this.unitIsKey = true;
  }

  private emit(): void {
    const parts = [...this.unit];
    if (this.unitIsKey && !parts.some((n) => (n[0] & 0x1f) === 7) && this.sps && this.pps) {
      parts.unshift(this.sps, this.pps);
    }
    const data = Buffer.concat(parts.flatMap((n) => [START_CODE, n]));
    const key = this.unitIsKey;
    this.unit = [];
    this.unitHasSlice = false;
    this.unitIsKey = false;
    this.onUnit(data, key);
  }
}

/** WebCodecs codec string (`avc1.PPCCLL`) from an SPS NAL unit. */
export function avcCodecString(sps: Buffer): string {
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`;
}

export interface VideoChunk {
  data: Uint8Array;
  key: boolean;
  /** Microseconds since the stream started. */
  timestamp: number;
}

const MAX_WIDTH = 720;
const QUIET_MS = 40;

/**
 * Live video of an Android device: `adb exec-out screenrecord
 * --output-format=h264`, restarted when screenrecord hits its time limit.
 * No extra tools on the device or the host beyond adb.
 */
export class DeviceStream {
  private proc: ChildProcess | undefined;
  private active = false;
  private quiet: NodeJS.Timeout | undefined;
  private startedAt = 0;
  private quickExits = 0;
  private parser: AnnexBParser | undefined;
  private size: { width: number; height: number; displayWidth: number; displayHeight: number } | undefined;
  state: StreamState = { status: "off" };
  /** Frames sent since start (test hook). */
  chunks = 0;

  constructor(
    private readonly adb: string,
    readonly serial: string,
    private readonly onState: (state: StreamState) => void,
    private readonly onChunk: (chunk: VideoChunk) => void,
    private readonly log: (line: string) => void,
  ) {}

  async start(): Promise<void> {
    this.active = true;
    this.setState({ status: "starting" });
    const wm = await adbRun(this.adb, ["-s", this.serial, "shell", "wm", "size"]);
    const m = /Override size: (\d+)x(\d+)/.exec(wm) ?? /Physical size: (\d+)x(\d+)/.exec(wm);
    if (!m) throw new Error(`could not read the display size (${wm.trim()})`);
    const displayWidth = Number(m[1]);
    const displayHeight = Number(m[2]);
    const scale = Math.min(1, MAX_WIDTH / displayWidth);
    const even = (n: number) => Math.max(16, Math.round((n * scale) / 8) * 8);
    this.size = { width: even(displayWidth), height: even(displayHeight), displayWidth, displayHeight };
    this.startedAt = Date.now();
    if (this.active) this.spawn();
  }

  private spawn(): void {
    const { width, height } = this.size!;
    const args = ["-s", this.serial, "exec-out", "screenrecord", "--output-format=h264", "--size", `${width}x${height}`, "--bit-rate", "6000000", "-"];
    const proc = spawn(this.adb, args, { windowsHide: true });
    const spawnedAt = Date.now();
    let stderr = "";
    this.proc = proc;
    this.parser = new AnnexBParser((data, key) => this.unit(data, key));
    proc.stdout.on("data", (chunk: Buffer) => {
      this.parser?.push(chunk);
      clearTimeout(this.quiet);
      this.quiet = setTimeout(() => this.parser?.flush(), QUIET_MS);
    });
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("error", (e) => this.fail(e.message));
    proc.on("exit", (code) => {
      if (this.proc !== proc || !this.active) return;
      this.quickExits = Date.now() - spawnedAt < 3000 ? this.quickExits + 1 : 0;
      if (this.quickExits >= 3) {
        this.fail(stderr.trim() || `screenrecord exited with code ${code}`);
        return;
      }
      this.log(`[stream] screenrecord ended (${code}); restarting`);
      setTimeout(() => this.active && this.spawn(), 100);
    });
  }

  private unit(data: Buffer, key: boolean): void {
    if (this.state.status !== "live" && this.parser?.sps) {
      this.setState({ status: "live", codec: avcCodecString(this.parser.sps), ...this.size });
    }
    if (this.state.status !== "live") return;
    this.chunks++;
    this.onChunk({ data: new Uint8Array(data), key, timestamp: (Date.now() - this.startedAt) * 1000 });
  }

  private fail(reason: string): void {
    this.log(`[stream] ${reason}`);
    this.stopProcess();
    this.active = false;
    this.setState({ status: "error", reason });
  }

  private setState(state: StreamState): void {
    this.state = state;
    this.onState(state);
  }

  private stopProcess(): void {
    clearTimeout(this.quiet);
    const proc = this.proc;
    this.proc = undefined;
    proc?.kill();
  }

  private lastKeyRequest = 0;

  /**
   * screenrecord sends a single key frame when it starts, so a decoder that
   * missed it (or lost frames) can only recover from a fresh recording.
   */
  requestKeyFrame(): void {
    if (!this.active || !this.proc || Date.now() - this.lastKeyRequest < 1500) return;
    this.lastKeyRequest = Date.now();
    this.log("[stream] key frame requested; restarting screenrecord");
    this.stopProcess();
    this.spawn();
  }

  stop(): void {
    if (!this.active && !this.proc) return;
    this.active = false;
    this.stopProcess();
    this.setState({ status: "off" });
  }
}
