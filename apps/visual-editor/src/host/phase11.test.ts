// @vitest-environment node
/** Phase 11 through the real controller: where bound text is declared, and the steps of a start. */
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { MAIN, rec, startHost } from "./hostHarness";
import * as stub from "./vscodeStub";

const MENU = "C:/w/lib/data/menu.dart";
const records = [
  rec({ runtimeId: "col", widgetType: "Column", children: ["name", "plain"], source: { file: MAIN, line: 1, column: 1 } }),
  rec({ runtimeId: "name", widgetType: "Text", parentRuntimeId: "col", source: { file: MAIN, line: 2, column: 1 } }),
  rec({ runtimeId: "plain", widgetType: "Text", parentRuntimeId: "col", source: { file: MAIN, line: 3, column: 1 } }),
];
let started: Awaited<ReturnType<typeof startHost>>;
afterEach(() => started?.host.dispose());
const send = (m: object) => started.host.handleWebviewMessage(m);

it("opens the declaration of the selected text, and only of that one", async () => {
  started = await startHost("Column(\nText(drink.name)\nText('a')\n", records, {
    "engine.inspect": (r: { line: number }) => ({
      ok: true, file: MAIN, sourceSha256: "", elapsedMs: 1, status: "resolved", target: {}, operations: [], unavailable: [],
      properties: [r.line === 2 ? { name: "text", state: "variable", present: true, text: "drink.name", origin: { name: "name", file: MENU, line: 2, column: 16 } } : { name: "text", state: "literal", present: true, text: "a" }],
    }),
  });
  stub.openDocument(MENU, "class Drink {\n  final String name;\n}\n");
  await send({ kind: "selectWidget", runtimeId: "name" });
  await expect.poll(() => started.last("sourceInfo")?.runtimeId).toBe("name");
  stub.shown.length = 0;
  await send({ kind: "revealOrigin", runtimeId: "name" });
  expect(stub.shown.map((x) => x.file.replace(/\\/g, "/"))).toEqual([MENU]);
  expect(stub.shown[0].offset, "the stub keeps the 0-based line").toBe(1);

  await send({ kind: "selectWidget", runtimeId: "plain" });
  await expect.poll(() => started.last("sourceInfo")?.runtimeId).toBe("plain");
  for (const runtimeId of ["plain", "name"]) {
    started.posted.length = 0;
    await send({ kind: "revealOrigin", runtimeId });
    expect(started.last("error")).toMatchObject({ message: "The place this text comes from is not known any more. Select the text again." });
  }
});

it("the steps of a start reach the canvas in plain words, without paths, and only during one", async () => {
  started = await startHost("Column()\n", records, {});
  const steps = () => started.posted.filter((m) => m.kind === "connection").map((m) => m.state.starting?.step);
  started.notify("session.log", { event: "app.start" });
  expect(steps()).toEqual([]);
  Object.assign(started.host, { connection: { mode: "none", busy: "Starting app on Chrome…", starting: { step: "Starting the Flutter tools…", elapsedMs: 0 } }, startedAt: Date.now() - 5000 });
  started.notify("session.log", { event: "app.start" });
  started.notify("session.log", { event: "app.progress", message: "Launching lib/main.dart on Chrome in debug mode..." });
  started.notify("session.log", { event: "app.log", message: "C:/Users/x/secret" });
  started.notify("session.log", { event: "app.debugPort" });
  started.notify("session.log", { event: "app.started" });
  // Chrome says this after `app.started`: the steps never go back.
  started.notify("session.log", { event: "app.debugPort" });
  expect(steps()).toEqual(["Building your app…", "Connecting to your app…", "Waiting for the first picture…"]);
  // A minimised window draws nothing: say so once, and never go back.
  started.notify("session.log", { event: "app.noPicture" });
  started.notify("session.log", { event: "app.started" });
  started.notify("session.log", { event: "app.noPicture" });
  expect(steps()).toHaveLength(4);
  expect(steps().at(-1)).toMatch(/window is minimised.*bring it back/);
  expect((started.last("connection") as unknown as { state: { busy: string; starting: { elapsedMs: number } } }).state).toMatchObject({ busy: "Starting app on Chrome…", starting: { elapsedMs: expect.closeTo(5000, -3) } });
});

it("knows the messages of the Flutter tools", async () => {
  const { startStep } = await import(/* @vite-ignore */ fileURLToPath(new URL("../../../vscode-extension/src/startProgress.ts", import.meta.url)));
  const step = (m?: string) => startStep("app.progress", m);
  expect(step("Running Gradle task 'assembleDebug'...")).toBe("Building the Android app…");
  expect(step("Installing build\\app\\outputs\\flutter-apk\\app-debug.apk...")).toBe("Installing your app on the device…");
  expect(step("Waiting for connection from debug service on Chrome...")).toBe("Opening your app…");
  expect(step("Syncing files to device sdk gphone64...")).toBe("Sending your app to the device…");
  expect(step("Resolving dependencies...")).toBe("Getting the packages your app uses…");
  expect(step("C:/Users/x")).toBeUndefined();
  expect(step()).toBeUndefined();
});
