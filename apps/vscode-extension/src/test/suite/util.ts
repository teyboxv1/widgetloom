import * as assert from "node:assert";
import { execFileSync } from "node:child_process";
import * as path from "node:path";

export async function until(check: () => boolean, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const samePath = (a: string, b: string) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();

export function log(message: string): void {
  console.log(`      [e2e] ${message}`);
}

export function adb(device: string, ...args: string[]): string {
  const sdk = process.env.ANDROID_HOME ?? path.join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk");
  const exe = path.join(sdk, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");
  return execFileSync(exe, ["-s", device, ...args], { encoding: "utf8" });
}

export function adbScreenSize(device: string): [number, number] {
  const m = /(\d+)x(\d+)\s*$/.exec(adb(device, "shell", "wm", "size").trim());
  assert.ok(m, "adb wm size");
  return [Number(m[1]), Number(m[2])];
}

/** `Padding(` in examples/flutter_test_app/lib/screens/login_screen.dart. */
export const padding = { line: 45, column: 11 };

export const setPadding20 = {
  type: "setPadding",
  widgetId: "inspector-1",
  value: { left: 20, top: 20, right: 20, bottom: 20 },
} as const;
