import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

/**
 * Launches VS Code with the extension on a throwaway copy of
 * examples/flutter_test_app (the original is never edited).
 *
 * VS Code: FC_VSCODE_PATH, else the local user install, else a download.
 * End-to-end on a device: set FC_E2E_DEVICE (e.g. emulator-5554).
 * FC_EXAMPLE=brew_app runs the Brew suite (brew.test.ts) on examples/brew_app instead.
 */
async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, "..", "..");
  const repo = path.resolve(extensionDevelopmentPath, "..", "..");
  const exampleName = process.env.FC_EXAMPLE || "flutter_test_app";
  const example = path.join(repo, "examples", exampleName);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fc-smoke-"));
  const workspace = path.join(tmp, exampleName);
  fs.cpSync(example, workspace, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(example, src).split(path.sep);
      if (rel[0] === "build") return false;
      if (rel[0] === ".dart_tool") return rel.length === 1 || rel[1] === "package_config.json";
      return true;
    },
  });

  const localCode = path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Microsoft VS Code", "Code.exe");
  const vscodeExecutablePath =
    process.env.FC_VSCODE_PATH ?? (process.platform === "win32" && fs.existsSync(localCode) ? localCode : undefined);

  // FC_DART_CODE=1: run the Dart-Code attach suite with a copy of the locally
  // installed Dart-Code extensions (never the user's own extensions folder).
  const dartCode = process.env.FC_DART_CODE === "1";
  const extensionArgs = ["--disable-extensions"];
  if (dartCode) {
    const extDir = path.join(tmp, "extensions");
    copyDartCode(extDir);
    extensionArgs.splice(0, 1, "--extensions-dir", extDir);
  }

  // An extension auto-update mid-run unloads Dart-Code and kills its debug session.
  const userData = path.join(tmp, "user-data");
  fs.mkdirSync(path.join(userData, "User"), { recursive: true });
  fs.writeFileSync(
    path.join(userData, "User", "settings.json"),
    JSON.stringify({ "extensions.autoUpdate": false, "extensions.autoCheckUpdates": false }),
  );

  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath,
      extensionTestsPath: path.join(__dirname, "suite", "index.js"),
      launchArgs: [
        workspace,
        ...extensionArgs,
        "--disable-workspace-trust",
        "--skip-welcome",
        "--skip-release-notes",
        "--user-data-dir",
        userData,
      ],
      extensionTestsEnv: {
        FC_SMOKE_WORKSPACE: workspace,
        FC_SUITE: dartCode ? "dartcode" : exampleName === "brew_app" ? "brew" : "extension",
        FC_EVIDENCE_DIR: path.join(repo, "planning", "evidence", "brew"),
        FC_E2E_DEVICE: process.env.FC_E2E_DEVICE ?? "",
        FC_DEMO_HOLD_MS: process.env.FC_DEMO_HOLD_MS ?? "",
        FC_COVERAGE: process.env.FC_COVERAGE ?? "",
        FC_COMPANION_EXE: process.env.FC_COMPANION_EXE ?? "",
      },
    });
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 1000 });
    } catch (e) {
      console.warn(`could not remove ${tmp} (a process still holds a file): ${e}`);
    }
  }
}

function copyDartCode(extDir: string): void {
  const home = os.homedir();
  const sources = [process.env.FC_DART_CODE_FROM, path.join(home, ".vscode", "extensions"), path.join(home, ".cursor", "extensions")];
  for (const dir of sources) {
    if (!dir || !fs.existsSync(dir)) continue;
    const found = fs.readdirSync(dir).filter((n) => /^dart-code\.(dart-code|flutter)-/i.test(n));
    if (!found.some((n) => /^dart-code\.dart-code-/i.test(n)) || !found.some((n) => /^dart-code\.flutter-/i.test(n))) continue;
    for (const name of found) fs.cpSync(path.join(dir, name), path.join(extDir, name), { recursive: true });
    console.log(`Dart-Code copied from ${dir}: ${found.join(", ")}`);
    return;
  }
  throw new Error("FC_DART_CODE=1 but Dart-Code is not installed (set FC_DART_CODE_FROM to an extensions folder).");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
