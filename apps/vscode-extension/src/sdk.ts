import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

export interface FlutterSdk {
  root: string;
  /** `flutter` launcher (flutter.bat on Windows). */
  flutter: string;
  /** Dart SDK bundled with Flutter; null until `flutter precache` has run. */
  dartSdk: string | null;
  /** `dart` executable from the bundled Dart SDK, or null. */
  dart: string | null;
  source: string;
}

const isWindows = process.platform === "win32";

/** Returns an SDK if `root` looks like a Flutter checkout. */
export function flutterSdkAt(root: string, source: string): FlutterSdk | null {
  const flutter = path.join(root, "bin", isWindows ? "flutter.bat" : "flutter");
  if (!fs.existsSync(flutter)) return null;
  const dartSdk = path.join(root, "bin", "cache", "dart-sdk");
  const dart = path.join(dartSdk, "bin", isWindows ? "dart.exe" : "dart");
  const hasDart = fs.existsSync(dart);
  return { root, flutter, dartSdk: hasDart ? dartSdk : null, dart: hasDart ? dart : null, source };
}

/**
 * Discovery order: `widgetloom.flutterSdkPath`, Dart-Code's
 * `dart.flutterSdkPath`, `FLUTTER_ROOT`, then `flutter` on PATH.
 */
export function findFlutterSdk(env: NodeJS.ProcessEnv = process.env): FlutterSdk | null {
  const candidates: Array<[string | undefined, string]> = [
    [vscode.workspace.getConfiguration("widgetloom").get<string>("flutterSdkPath"), "widgetloom.flutterSdkPath"],
    [vscode.workspace.getConfiguration("dart").get<string>("flutterSdkPath"), "dart.flutterSdkPath"],
    [env.FLUTTER_ROOT, "FLUTTER_ROOT"],
  ];
  for (const [root, source] of candidates) {
    if (root && root.trim()) {
      const sdk = flutterSdkAt(root.trim(), source);
      if (sdk) return sdk;
    }
  }
  const exe = isWindows ? "flutter.bat" : "flutter";
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) {
      const root = path.dirname(path.dirname(fs.realpathSync(candidate)));
      const sdk = flutterSdkAt(root, "PATH");
      if (sdk) return sdk;
    }
  }
  return null;
}
