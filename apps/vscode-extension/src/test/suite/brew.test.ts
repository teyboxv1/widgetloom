import * as assert from "node:assert";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { HostToWebview, LiveValue, ImplementedOperation, WidgetRecord } from "@widgetloom/protocol";
import type { WidgetloomApi } from "../../extension";
import { clickOrder } from "../../../../visual-editor/src/clickTargets";
import { hitTest, paintedScreen } from "../../../../visual-editor/src/geometry";
import { labelsOf } from "../../../../visual-editor/src/layers/labels";
import { flattenTree } from "../../../../visual-editor/src/layers/treeModel";
import { adb, log, samePath, until } from "./util";

/**
 * A realistic session on examples/brew_app (a coffee-ordering app): polish the
 * home screen, restructure it, open a product, hit the limits, use preview
 * mode, then undo everything. Needs FC_E2E_DEVICE; run with FC_EXAMPLE=brew_app.
 */
const workspace = process.env.FC_SMOKE_WORKSPACE!;
const evidenceDir = process.env.FC_EVIDENCE_DIR!;
const file = (name: string) => path.join(workspace, "lib", ...name.split("/"));
const home = file("screens/home_screen.dart");
const card = file("widgets/drink_card.dart");
const detail = file("screens/detail_screen.dart");
const read = (f: string) => fs.readFileSync(f, "utf8");

/**
 * `snippet` as a pattern that also finds it laid out over several lines: code
 * Widgetloom writes is formatted, so a long call is split at its brackets
 * and commas, with a trailing comma. Everything else must match exactly.
 */
const laidOut = (snippet: string): RegExp =>
  new RegExp(
    snippet
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/(\\[([{])/g, "$1\\s*")
      .replace(/(\\[)\]}])/g, ",?\\s*$1")
      .replace(/, /g, ",\\s+"),
  );
/** Where `snippet` is in `f`, on one line or several; -1 when it isn't there. */
const indexIn = (f: string, snippet: string) => read(f).search(laidOut(snippet));

/** 1-based line of `snippet` in `f` (+ offset). */
function lineOf(f: string, snippet: string, offset = 0): number {
  const text = read(f);
  const at = indexIn(f, snippet);
  assert.ok(at >= 0, `${snippet} not in ${path.basename(f)}`);
  return text.slice(0, at).split("\n").length + offset;
}

suite("Brew: a realistic Widgetloom session", () => {
  let api: WidgetloomApi;
  suiteSetup(async () => {
    api = await vscode.extensions.getExtension<WidgetloomApi>("widgetloom.widgetloom")!.activate();
  });

  /** FC_COVERAGE=1: dumps what Widgetloom offers on every screen, for planning/BREW_COVERAGE.md. */
  test("coverage dump (FC_COVERAGE)", async function () {
    const device = process.env.FC_E2E_DEVICE;
    if (!device || process.env.FC_COVERAGE !== "1") return this.skip();
    this.timeout(600_000);
    const c = api.controller;
    const settle = (ms = 1500) => new Promise((r) => setTimeout(r, ms));
    const refresh = async () => {
      const n = c.stats.autoRefreshes + c.stats.refreshes;
      await c.handleWebviewMessage({ kind: "command", command: "refresh" });
      await until(() => c.stats.autoRefreshes + c.stats.refreshes > n, 20_000);
      await settle(500);
    };
    const web = device === "chrome";
    const tapAt = async (r: WidgetRecord | undefined) => {
      assert.ok(r, "tap target");
      const rect = c.lastLayout?.rects[r.runtimeId];
      assert.ok(rect, `${r.widgetType} has a layout rect`);
      const dpr = c.lastLayout!.view.devicePixelRatio;
      const [x, y, w, h] = rect.box;
      // Web has no adb: the tap is sent inside the app (logical pixels).
      if (web) await c.companionClient!.request("inspector.tap", { x: x + w / 2, y: y + h / 2 });
      else adb(device, "shell", "input", "tap", String(Math.round((x + w / 2) * dpr)), String(Math.round((y + h / 2) * dpr)));
    };
    const screens: Record<string, unknown> = {};
    const dump = (name: string) => {
      screens[name] = c.widgetRecords.map((r) => ({
        type: r.widgetType,
        file: r.source ? path.relative(workspace, r.source.file).replace(/\\/g, "/") : undefined,
        line: r.source?.line,
        local: r.createdByLocalProject,
        editKind: r.editKind,
        editable: r.editable,
        repeatCount: r.repeatCount,
        ops: r.supportedOperations,
        visible: !!c.lastLayout?.rects[r.runtimeId],
      }));
      log(`${name}: ${c.widgetRecords.length} widgets`);
    };
    const byText = (snippet: string, f: string) =>
      c.widgetRecords.find((r) => r.source && samePath(r.source.file, f) && r.source.line === lineOf(f, snippet));

    await c.handleWebviewMessage({ kind: "setLive", enabled: false });
    await c.launch(workspace, device);
    await settle();
    await refresh();
    dump("menu");
    await tapAt(c.widgetRecords.find((r) => r.widgetType === "DrinkCard"));
    await settle();
    await refresh();
    dump("detail");
    await tapAt(byText("child: FilledButton(", detail) ?? c.widgetRecords.find((r) => r.widgetType === "FilledButton" && samePath(r.source?.file ?? "", detail)));
    await settle(2000);
    await refresh();
    const tab = (label: string) => c.widgetRecords.find((r) => r.widgetType === "NavigationDestination" && r.source && samePath(r.source.file, file("main.dart")) && read(file("main.dart")).split(/\r?\n/)[r.source.line - 1].includes(label))
      ?? c.widgetRecords.filter((r) => r.widgetType === "NavigationDestination")[label === "Order" ? 1 : 2];
    await tapAt(tab("Order"));
    await settle();
    await refresh();
    dump("order");
    await tapAt(tab("Profile"));
    await settle();
    await refresh();
    dump("profile");
    const out = web ? path.join(evidenceDir, "chrome") : evidenceDir;
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "coverage_runtime.json"), JSON.stringify(screens, null, 1));
  });

  test("design session on a device (FC_E2E_DEVICE)", async function () {
    const device = process.env.FC_E2E_DEVICE;
    if (!device || process.env.FC_COVERAGE === "1") return this.skip();
    this.timeout(1_200_000);
    const c = api.controller;
    const evidence = device === "chrome" ? path.join(evidenceDir, "chrome") : evidenceDir;
    fs.mkdirSync(evidence, { recursive: true });
    const theme = file("theme.dart");
    const originals = new Map([home, card, detail, theme].map((f) => [f, read(f)]));
    // FC_RECORD_WEBVIEW=<file>: record what the host sends the webview, with named checkpoints, for the
    // editor's dev harness (apps/visual-editor/dev). Frames are kept only at checkpoints, to keep the file small.
    const recording = process.env.FC_RECORD_WEBVIEW ? { messages: [] as unknown[], checkpoints: {} as Record<string, number> } : undefined;
    let lastFrame: unknown;
    if (recording) {
      const host = c as unknown as { post(m: { kind: string }): void };
      const post = host.post.bind(c);
      host.post = (m) => {
        if (m.kind === "frame") lastFrame = m;
        else if (m.kind !== "videoChunk" && m.kind !== "testInput") recording.messages.push(m);
        post(m);
      };
    }
    const checkpoint = async (name: string, runtimeId?: string) => {
      if (!recording) return;
      if (runtimeId) await c.handleWebviewMessage({ kind: "selectWidget", runtimeId });
      await new Promise((r) => setTimeout(r, 2500));
      if (lastFrame) recording.messages.push(lastFrame);
      recording.checkpoints[name] = recording.messages.length;
      fs.writeFileSync(process.env.FC_RECORD_WEBVIEW!, JSON.stringify(recording));
      log(`[record] checkpoint ${name} at ${recording.messages.length} messages`);
    };
    const timings: string[] = [];

    const settle = (ms = 600) => new Promise((r) => setTimeout(r, ms));
    const web = device === "chrome";
    const shot = async (name: string) => {
      if (web) {
        // Web has no adb screencap: the companion renders the app's root widget.
        const r = await c.companionClient!.request("inspector.screenshot", { pixelRatio: 1.5 }).catch(async (e) => {
          const t = Date.now();
          const rects = await c.companionClient!.request("inspector.rects", { runtimeIds: c.widgetRecords.map((w) => w.runtimeId) }).then((v) => ({ app: v.app, ms: v.elapsedMs }), String);
          const waited = Date.now() - t;
          const again = await c.companionClient!.request("inspector.screenshot", { pixelRatio: 1.5 }).then((v) => `a picture in ${v.elapsedMs} ms`, String);
          throw new Error(`${name}: ${e} · app ${JSON.stringify(rects)} after ${waited} ms · asked again: ${again} · ${JSON.stringify(c.stalePicture)}`);
        });
        fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(r.pngBase64, "base64"));
        return;
      }
      const sdk = process.env.ANDROID_HOME ?? path.join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk");
      const png = execFileSync(path.join(sdk, "platform-tools", "adb.exe"), ["-s", device, "exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 });
      fs.writeFileSync(path.join(evidence, `${name}.png`), png);
    };
    const all = (f: string, type: string, line: number) =>
      c.widgetRecords.filter((r) => r.widgetType === type && r.source?.line === line && samePath(r.source.file, f));
    const one = (f: string, type: string, line: number): WidgetRecord => {
      const found = all(f, type, line);
      assert.strictEqual(found.length, 1, `${type} at ${path.basename(f)}:${line}: ${found.length} found`);
      return found[0];
    };
    /** Applies one operation and waits for its reload and tree refresh. */
    const apply = async (what: string, op: ImplementedOperation) => {
      const cursor = c.historyState.cursor;
      const refreshes = c.stats.refreshes;
      const t0 = Date.now();
      await c.handleWebviewMessage({ kind: "applyOperation", operation: op });
      // The message is answered when the edit is over: one that wrote nothing says why at once.
      if (c.historyState.cursor === cursor) assert.fail(`${what}: nothing was written · history ${cursor} · ${c.messageTrace.slice(-8).join(" / ")}`);
      await until(() => c.historyState.cursor === cursor + 1 && c.stats.refreshes > refreshes, 90_000).catch((e) => {
        const { connection, appState } = c as unknown as { connection: unknown; appState: unknown };
        throw new Error(`${what}: ${e} · history ${cursor} → ${c.historyState.cursor} · refreshes ${refreshes} → ${c.stats.refreshes} · ${JSON.stringify({ connection, appState, stale: c.stalePicture })} · ${c.messageTrace.slice(-10).join(" / ")}`);
      });
      await settle();
      const ms = Date.now() - t0;
      timings.push(`${what}: ${ms} ms`);
      log(`${what} — ${c.historyState.labels[cursor]} — ${ms} ms`);
    };
    /**
     * 6A: an apply on a shared widget comes back as a preview saying "· all N"; nothing is written
     * until that preview is applied, which is then one history entry.
     */
    const applyShared = async (what: string, op: ImplementedOperation, copies: number) => {
      const before = [...originals.keys()].map(read).join("\0");
      const cursor = c.historyState.cursor;
      const lastId = c.lastPreview?.id ?? 0;
      const t0 = Date.now();
      await c.handleWebviewMessage({ kind: "applyOperation", operation: op });
      await until(() => (c.lastPreview?.id ?? 0) > lastId, 30_000);
      const preview = c.lastPreview!;
      assert.ok(preview.result.ok, `${what}: ${JSON.stringify(preview.result)}`);
      assert.ok(preview.label.endsWith(`· all ${copies}`), `${what}: label says all ${copies}: ${preview.label}`);
      assert.strictEqual(c.historyState.cursor, cursor, `${what}: nothing applied before the preview is accepted`);
      assert.strictEqual([...originals.keys()].map(read).join("\0"), before, `${what}: no file changed by the preview`);
      const refreshes = c.stats.refreshes;
      await c.handleWebviewMessage({ kind: "applyPreview", previewId: preview.id });
      await until(() => c.historyState.cursor === cursor + 1 && c.stats.refreshes > refreshes, 90_000);
      await settle();
      timings.push(`${what}: ${Date.now() - t0} ms`);
      log(`${what} — ${c.historyState.labels[cursor]} — ${Date.now() - t0} ms`);
    };
    /** The engine (or host) refuses: nothing is written, nothing enters history. */
    const refused = async (what: string, op: ImplementedOperation): Promise<string> => {
      const before = [...originals.keys()].map(read).join("\0");
      const cursor = c.historyState.cursor;
      await c.handleWebviewMessage({ kind: "applyOperation", operation: op });
      await settle(300);
      const last = c.messageTrace.at(-1) ?? "";
      assert.strictEqual(c.historyState.cursor, cursor, `${what}: no history entry`);
      assert.strictEqual([...originals.keys()].map(read).join("\0"), before, `${what}: no file changed`);
      assert.ok(/→ (applied (?!ok)|error)/.test(last), `${what}: refused, got ${last}`);
      log(`${what} refused: ${last}`);
      return last;
    };
    const tap = async (r: WidgetRecord) => {
      const rect = c.lastLayout?.rects[r.runtimeId];
      assert.ok(rect, `${r.widgetType} has a layout rect`);
      const dpr = c.lastLayout!.view.devicePixelRatio;
      const [x, y, w, h] = rect.box;
      if (web) return void (await c.companionClient!.request("inspector.tap", { x: x + w / 2, y: y + h / 2 }));
      adb(device, "shell", "input", "tap", String(Math.round((x + w / 2) * dpr)), String(Math.round((y + h / 2) * dpr)));
    };

    // ---- Launch.
    await c.handleWebviewMessage({ kind: "setLive", enabled: false });
    const t0 = Date.now();
    // What the canvas says while the app starts, for round 6.
    const startSteps: string[] = [];
    const starting = c as unknown as { post(m: HostToWebview): void };
    const postAtStart = starting.post;
    starting.post = (m) => {
      if (m.kind === "connection" && m.state.starting) startSteps.push(m.state.starting.step);
      postAtStart.call(c, m);
    };
    await c.launch(workspace, device);
    starting.post = postAtStart;
    log(`start steps: ${startSteps.join(" / ")}`);
    log(`launched in ${Date.now() - t0} ms, ${c.widgetRecords.length} widgets`);
    await settle(1500);
    await shot("01-home-before");

    // ---- What Widgetloom makes of a real layout.
    const cardTitles = all(card, "Text", lineOf(card, "Text(drink.name"));
    assert.strictEqual(cardTitles.length, 4, "four drink cards from one constructor");
    assert.ok(cardTitles.every((t) => t.editKind === "repeated" && t.editable && t.repeatCount === 4), "card widgets are shared: editable, 4 copies");
    assert.strictEqual(c.widgetRecords.find((r) => r.widgetType === "DrinkCard")?.editKind, "custom");
    // ---- S4 sidebar: the package index next to the running app.
    await until(() => (c.projectSymbols?.components.length ?? 0) > 0, 150_000).catch((e) => {
      throw new Error(`no sidebar index: ${JSON.stringify(c.projectSymbols)} · trace: ${c.messageTrace.filter((l) => l.includes("projectSymbols")).join(" | ")} (${e})`);
    });
    const symbols = c.projectSymbols!;
    const names = symbols.components.map((x) => x.name);
    for (const n of ["BrewApp", "HomeScreen", "CartScreen", "ProfileScreen", "DetailScreen", "DrinkCard"]) assert.ok(names.includes(n), `component ${n}: ${names}`);
    const screenReasons = Object.fromEntries(symbols.screens.map((x) => [x.name, x.reasons.join("+")]));
    assert.deepStrictEqual(screenReasons, { CartScreen: "tab", DetailScreen: "scaffold+route", HomeScreen: "tab", ProfileScreen: "tab" });
    assert.deepStrictEqual(
      symbols.colors.map((x) => `${x.name}=${x.value}`),
      ["BrewColors.espresso=#FF3E2723", "BrewColors.crema=#FFF5E6D3", "BrewColors.caramel=#FFC67C4E", "BrewColors.foam=#FFFFFBF7"],
    );
    const drinkCard = symbols.components.find((x) => x.name === "DrinkCard")!;
    // What a click on Components → DrinkCard sends: open the class, then select the first instance on screen.
    await c.handleWebviewMessage({ kind: "revealSymbol", symbolId: drinkCard.id });
    const shown = vscode.window.visibleTextEditors.find((e) => samePath(e.document.uri.fsPath, card));
    assert.ok(shown, "drink_card.dart is open");
    assert.strictEqual(shown.selection.active.line + 1, drinkCard.line, "at the class line");
    assert.ok(read(card).split(/\r?\n/)[drinkCard.line - 1].includes("class DrinkCard"), "at the class");
    const cards = c.widgetRecords.filter((r) => r.widgetType === "DrinkCard" && r.createdByLocalProject);
    assert.strictEqual(cards.length, 4, "four DrinkCards on screen");
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: cards[0].runtimeId });
    await until(() => c.selectedRuntimeId === cards[0].runtimeId);
    log(`sidebar: ${symbols.components.length} components, ${symbols.screens.length} screens, ${symbols.colors.length} colours (${symbols.elapsedMs} ms)`);
    {
      // A snapshot of what the webview received, to render the sidebar for planning/evidence/s4.
      const s4 = path.join(evidenceDir, "..", "s4");
      fs.mkdirSync(s4, { recursive: true });
      const r = await c.companionClient!.request("inspector.screenshot", { pixelRatio: 1.5 });
      const frame = { frameId: 1, pngBase64: r.pngBase64, logicalWidth: r.logicalWidth, logicalHeight: r.logicalHeight };
      const anonymize = (file?: string) => file && path.relative(workspace, file).split(path.sep).join("/");
      const records = c.widgetRecords.map((x) => (x.source ? { ...x, source: { ...x.source, file: `/brew_app/${anonymize(x.source.file)}` } } : x));
      fs.writeFileSync(
        path.join(s4, "brew_sidebar_snapshot.json"),
        JSON.stringify({
          device,
          date: new Date().toISOString(),
          messages: [
            { kind: "connection", state: c.connectionState },
            { kind: "widgetTree", records, rootIds: c.widgetRootIds },
            { kind: "frame", frame },
            ...(c.lastLayout ? [{ kind: "layout", rects: c.lastLayout.rects, view: c.lastLayout.view }] : []),
            { kind: "projectSymbols", symbols },
            { kind: "selection", runtimeId: cards[0].runtimeId },
          ],
        }),
      );
    }

    // FC_ROUND=<n>[,<n>]: only the checks of those rounds, for a quick look. A full run has to pass before merging.
    const only = process.env.FC_ROUND ? process.env.FC_ROUND.split(",").map(Number) : undefined;
    const runs = (round: number) => !only || only.includes(round);

    // ---- Live values (round 8): the app shows an unapplied opacity and colour, goes back, and matches the code once written.
    if (runs(8)) {
      const badge = () => all(home, "Container", lineOf(home, "padding: EdgeInsets.symmetric(horizontal: 10, vertical: 4)") - 1)[0];
      const picture = async () => (await c.companionClient!.request("inspector.screenshot", { runtimeId: c.widgetRootIds[0], pixelRatio: 1 })).pngBase64;
      const show = (...values: LiveValue[]) => c.handleWebviewMessage({ kind: "liveValues", values });
      const frames: { at: number; jpeg?: true }[] = [];
      const host = c as unknown as { post(m: HostToWebview): void };
      const post = host.post;
      host.post = (m) => {
        if (m.kind === "frame") frames.push({ at: Date.now(), jpeg: m.frame.jpeg });
        post.call(c, m);
      };
      try {
        // The sidebar's snapshot above read the tree itself, so the ids known here are old.
        await c.handleWebviewMessage({ kind: "command", command: "refresh" });
        await settle(700);
        const source = read(home);
        const before = await picture();
        const opacity = (value: number): LiveValue => ({ runtimeId: badge().runtimeId, kind: "opacity", value });
        await show(opacity(0.95));
        await settle(100);
        const waits: number[] = [];
        for (let i = 0; i < 20; i++) {
          frames.length = 0;
          const from = Date.now();
          await show(opacity(0.9 - (i % 10) * 0.05));
          await until(() => frames.length > 0, 5000);
          waits.push(frames[0].at - from);
          await settle(30);
        }
        waits.sort((a, b) => a - b);
        log(`live values: a change is on the canvas after ${waits[10]} ms (median), ${waits.at(-1)} ms (slowest)`);
        if (web) assert.ok(waits[10] < 150, `live values: quick enough for a drag: ${waits.join(", ")}`);
        frames.length = 0;
        await until(() => frames.some((f) => !f.jpeg), 10_000).catch(() => assert.fail("live values: no sharp picture followed the drag"));
        await show({ ...opacity(0.4) }, { runtimeId: badge().runtimeId, kind: "fill", value: 0xff2255cc });
        await settle(700);
        const live = await picture();
        assert.notStrictEqual(live, before, "live values: the app shows them");
        await show();
        await settle(700);
        assert.strictEqual(await picture(), before, "live values: dropped, the app is as it was");
        assert.strictEqual(read(home), source, "live values: no code was changed");
        await show({ ...opacity(0.4) }, { runtimeId: badge().runtimeId, kind: "fill", value: 0xff2255cc });
        const cursor = c.historyState.cursor;
        await apply("live colour, written", { type: "setColor", widgetId: badge().runtimeId, property: "color", value: "#2255CC" });
        await apply("live opacity, written", { type: "setOpacity", widgetId: badge().runtimeId, value: 0.4 });
        await show();
        await settle(700);
        assert.strictEqual(await picture(), live, "live values: the written code looks the same");
        while (c.historyState.cursor > cursor) {
          const at = c.historyState.cursor;
          await c.handleWebviewMessage({ kind: "command", command: "undo" });
          await until(() => c.historyState.cursor === at - 1, 60_000);
          await settle(500);
        }
        await settle(700);
        assert.strictEqual(await picture(), before, "live values: undone");
      } finally {
        host.post = post;
      }
    }

    // ---- Audit fixes, round 1 (UX-001, 002, 004, 012). Everything here is undone again.
    if (runs(1)) {
      const refreshTree = async () => {
        const n = c.stats.autoRefreshes + c.stats.refreshes;
        await c.handleWebviewMessage({ kind: "command", command: "refresh" });
        await until(() => c.stats.autoRefreshes + c.stats.refreshes > n, 20_000);
        await settle(300);
      };
      const byId = () => Object.fromEntries(c.widgetRecords.map((r) => [r.runtimeId, r]));
      const screens = new Set(c.projectSymbols!.screens.map((x) => x.name));
      /** What clicks on a 10 px grid select, by the screen it is on. Uses the editor's own hit test. */
      const grid = () => {
        const records = byId();
        const { rects, view } = c.lastLayout!;
        const hits: Record<string, number> = {};
        const [w, h] = [view.physicalWidth / view.devicePixelRatio, view.physicalHeight / view.devicePixelRatio];
        for (let y = 5; y < h; y += 10) {
          for (let x = 5; x < w; x += 10) {
            let at = hitTest(records, rects, { x, y });
            while (at && !screens.has(records[at].widgetType)) at = records[at].parentRuntimeId ?? undefined;
            const name = at ? records[at].widgetType : "no screen";
            hits[name] = (hits[name] ?? 0) + 1;
          }
        }
        return { hits, title: paintedScreen(records, rects, screens) };
      };
      const only = (what: string, screen: string) => {
        const { hits, title } = grid();
        log(`round 1: ${what}: grid ${JSON.stringify(hits)}, title ${title}`);
        const others = Object.keys(hits).filter((k) => k !== screen && k !== "no screen");
        assert.deepStrictEqual(others, [], `${what}: a click selects a widget on another screen`);
        assert.ok(hits[screen] > 0, `${what}: ${screen} can be clicked`);
        assert.strictEqual(title, screen, `${what}: canvas title`);
      };
      await refreshTree();
      only("Home, empty cart", "HomeScreen");
      for (let n = 1; n <= 2; n++) {
        await tap(c.widgetRecords.filter((r) => r.widgetType === "DrinkCard")[n - 1]);
        await settle(1200);
        await refreshTree();
        only(`product ${n} over Home`, "DetailScreen");
        await tap(c.widgetRecords.find((r) => r.widgetType === "FilledButton" && samePath(r.source?.file ?? "", detail))!);
        await settle(1200);
        await refreshTree();
        only(`Home, ${n} in the cart`, "HomeScreen");
      }
      const cart = c.widgetRecords.filter((r) => samePath(r.source?.file ?? "", file("screens/cart_screen.dart")));
      assert.ok(cart.length > 10, "the hidden cart is still in the tree, with its rows");
      assert.ok(cart.some((r) => c.lastLayout!.rects[r.runtimeId]?.painted === false), "and reported as not painted");

      // The list on Home holds sections and a `for`: move and insert around it, never touching it.
      const start = read(home);
      const loop = start.slice(start.indexOf("          for (final d in shown)"), start.indexOf("        ],", start.indexOf("for (final d in shown)")));
      const top = (marker: string) => one(home, "Padding", lineOf(home, marker, 1));
      const order = () => ["// Header", "// Search.", "// Promo banner.", "// Section title.", "for (final d in shown)"].map((m) => read(home).indexOf(m));
      const undo = async () => {
        const [cursor, refreshes] = [c.historyState.cursor, c.stats.refreshes];
        await c.handleWebviewMessage({ kind: "command", command: "undo" });
        await until(() => c.historyState.cursor === cursor - 1 && c.stats.refreshes > refreshes, 90_000);
        await settle();
        assert.strictEqual(read(home), start, "undo restores home_screen.dart byte for byte");
      };
      const list = () => top("// Promo banner.").parentRuntimeId!;
      await apply("round 1: banner above search", { type: "reorderChild", parentWidgetId: list(), widgetId: top("// Promo banner.").runtimeId, targetIndex: 1, anchor: { side: "before", widgetId: top("// Search.").runtimeId } });
      const [, search, promo] = order();
      assert.ok(promo < search && read(home).includes(loop), "the banner is above the search box; the loop is unchanged");
      // The new positions arrive just after the new widget tree.
      const topOf = (marker: string) => c.lastLayout?.rects[top(marker).runtimeId]?.box[1];
      await until(() => topOf("// Promo banner.") !== undefined && topOf("// Search.") !== undefined, 20_000);
      assert.ok(topOf("// Promo banner.")! < topOf("// Search.")!, "and in the running app");
      await undo();
      const lastCard = c.widgetRecords.filter((r) => r.widgetType === "DrinkCard").at(-1)!;
      await apply("round 1: banner after the drinks", { type: "reorderChild", parentWidgetId: list(), widgetId: top("// Promo banner.").runtimeId, targetIndex: 5, anchor: { side: "after", widgetId: lastCard.runtimeId } });
      assert.ok(read(home).indexOf("// Promo banner.") > read(home).indexOf("for (final d in shown)") && read(home).includes(loop), "the banner is after the whole loop");
      await undo();
      await apply("round 1: Text after the banner", { type: "insertWidget", parentWidgetId: list(), index: 3, template: "Text", anchor: { side: "after", widgetId: top("// Promo banner.").runtimeId } });
      const inserted = read(home).slice(read(home).indexOf("'Promo'"), read(home).indexOf("// Categories."));
      assert.ok(/\n {10}(const )?Text\(/.test(inserted) && read(home).includes(loop), `a Text between the banner and the categories: ${inserted}`);
      await undo();
      await refused("round 1: a drink can't be moved by itself", { type: "reorderChild", parentWidgetId: list(), widgetId: c.widgetRecords.find((r) => r.widgetType === "DrinkCard")!.runtimeId, targetIndex: 0 });

      // Three changes of one widget and a move, as one edit.
      const greeting = one(home, "Text", lineOf(home, "Text('What will you brew today?'"));
      const [cursor, refreshes] = [c.historyState.cursor, c.stats.refreshes];
      await c.handleWebviewMessage({
        kind: "applyOperations",
        operations: [
          { type: "reorderChild", parentWidgetId: greeting.parentRuntimeId!, widgetId: greeting.runtimeId, targetIndex: 0, anchor: { side: "before", widgetId: byId()[greeting.parentRuntimeId!].children[0] } },
          { type: "setText", widgetId: greeting.runtimeId, value: "Pick a brew" },
          { type: "setTextStyle", widgetId: greeting.runtimeId, fontSize: 30 },
          { type: "setColor", widgetId: greeting.runtimeId, property: "color", value: "#C67C4E" },
        ],
      });
      await until(() => c.historyState.cursor > cursor && c.stats.refreshes > refreshes, 90_000);
      await settle();
      const batched = read(home).split(/\r?\n/).find((l) => l.includes("Pick a brew")) ?? "";
      assert.ok(/fontSize: 30/.test(batched) && /C67C4E/i.test(batched), `all changes in source: ${batched}`);
      assert.ok(read(home).indexOf("Pick a brew") < read(home).indexOf("Good morning"), "and the move");
      assert.strictEqual(c.historyState.cursor, cursor + 1, "one undo step");
      await undo();
      log("round 1: all live checks passed");
    }

    // ---- Audit fixes, round 2 (UX-003, UX-006). Everything here is undone again.
    if (runs(2)) {
      const start = read(home);
      const avatar = () => one(home, "Container", lineOf(home, "child: Text('AM'") - 5);
      const expandeds = () => read(home).split("Expanded(").length - 1;
      const had = expandeds();
      // The promo banner has one of its own.
      const infinities = (text: string) => text.split("double.infinity").length - 1;
      const boxOf = (r: WidgetRecord) => c.lastLayout!.rects[r.runtimeId].box;
      const lastApplied = () => c.messageTrace.filter((l) => l.includes("→ applied")).at(-1) ?? "";
      const undo = async () => {
        const [cursor, refreshes] = [c.historyState.cursor, c.stats.refreshes];
        await c.handleWebviewMessage({ kind: "command", command: "undo" });
        await until(() => c.historyState.cursor === cursor - 1 && c.stats.refreshes > refreshes, 90_000);
        await settle();
        assert.strictEqual(read(home), start, "undo restores home_screen.dart byte for byte");
      };

      // UX-003: the "AM" avatar is directly in a Row.
      const before = boxOf(avatar());
      const id = avatar().runtimeId;
      await apply("round 2: avatar fills the Row", { type: "setDimension", widgetId: id, dimension: "width", value: "infinity" });
      assert.ok(expandeds() === had + 1 && infinities(read(home)) === infinities(start), "wrapped in Expanded, no infinite width");
      assert.ok(c.historyState.labels.at(-1)!.endsWith("(wrapped in Expanded)"), `the label says so: ${c.historyState.labels.at(-1)}`);
      assert.ok(!/app error/.test(lastApplied()), `no Flutter error: ${lastApplied()}`);
      const filled = c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId)!;
      assert.strictEqual(filled.widgetType, "Container", "the avatar is still selected");
      assert.ok(boxOf(filled)[2] > before[2] + 20, `it is wider in the running app: ${before[2]} → ${boxOf(filled)[2]}`);
      await undo();
      assert.strictEqual(boxOf(avatar())[2], before[2], "and as wide as before after undo");

      // A change that does break the layout is reported as one: too wide for the Row.
      await apply("round 2: avatar far too wide", { type: "setDimension", widgetId: avatar().runtimeId, dimension: "width", value: 5000 });
      assert.ok(/new app error/.test(lastApplied()), `the overflow is reported with the change: ${lastApplied()}`);
      await undo();
      assert.ok(!/new app error/.test(lastApplied()), `undo is not blamed: ${lastApplied()}`);

      // UX-006: a tap that changes nothing is no reason for a warning.
      await tap(one(home, "Text", lineOf(home, "Text('What will you brew today?'")));
      await settle(2500);
      assert.strictEqual(c.stalePicture, undefined, "the picture is up to date");
      // The app's window minimised: Chrome stops drawing it, and the canvas has to say so. Only the Chrome `flutter run` started.
      if (web && process.platform === "win32") {
        const ps = (script: string) => execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
        const window = ps(
          "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*flutter_tools*' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { (Get-Process -Id $_.ProcessId).MainWindowHandle } | Where-Object { $_ -ne 0 }",
        );
        assert.ok(/^\d+$/.test(window), `one window of the app's own Chrome: "${window}"`);
        const show = (how: number) =>
          ps(`Add-Type -Name W -Namespace FC -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);'; [void][FC.W]::ShowWindow([IntPtr]${window}, ${how})`);
        show(6);
        try {
          await settle(1000);
          const t = Date.now();
          await c.handleWebviewMessage({ kind: "command", command: "refresh" });
          await until(() => !!c.stalePicture, 10_000);
          log(`round 2: minimised: "${c.stalePicture!.text}" after ${Date.now() - t} ms`);
          assert.strictEqual(c.stalePicture!.reason, "hidden", "the window is named as the cause");
          await apply("round 2: edit while minimised", { type: "setDimension", widgetId: avatar().runtimeId, dimension: "width", value: 60 });
          assert.ok(c.stalePicture, "still marked as old after the edit");
        } finally {
          show(9);
        }
        await until(() => !c.stalePicture, 20_000);
        await until(() => boxOf(avatar())[2] === 60, 20_000);
        log("round 2: restored, the picture and the positions are current");
        await undo();
      }
      log("round 2: all live checks passed");
    }

    // ---- Audit fixes, round 3: screens (UX-005), and what they show (UX-014, UX-016). Only taps on tabs; nothing is written.
    if (runs(3)) {
      const start = [...originals.keys()].map(read).join("\0");
      const cursor = c.historyState.cursor;
      type Posted = { kind: string } & Record<string, unknown>;
      const host = c as unknown as { post(m: Posted): void };
      const post = host.post;
      const posted: Posted[] = [];
      host.post = (m) => {
        if (["screenOpened", "selection", "applied", "error"].includes(m.kind)) posted.push(m);
        post.call(c, m);
      };
      const last = (kind: string) => posted.filter((m) => m.kind === kind).at(-1);
      /** What a click on a row of the Screens list sends, and what it says afterwards. */
      const open = async (name: string) => {
        const screen = symbols.screens.find((s) => s.name === name)!;
        posted.length = 0;
        const t = Date.now();
        await c.handleWebviewMessage({ kind: "openScreen", symbolId: screen.id });
        await until(() => !!last("screenOpened"), 30_000);
        const said = last("screenOpened") as unknown as { showing: boolean; text: string };
        log(`round 3: ${name}: ${said.showing ? "showing" : "not showing"} after ${Date.now() - t} ms: "${said.text}"`);
        const editor = vscode.window.visibleTextEditors.find((e) => samePath(e.document.uri.fsPath, path.join(workspace, screen.relPath)));
        assert.ok(editor, `${name}: its code is revealed too`);
        return said;
      };
      try {
        // UX-005: each tab, checked by a widget only that screen has.
        for (const [name, f, words] of [
          ["CartScreen", file("screens/cart_screen.dart"), "Text('Your order'"],
          ["ProfileScreen", file("screens/profile_screen.dart"), "Text('Alex Morgan'"],
          ["HomeScreen", home, "Text('What will you brew today?'"],
        ] as const) {
          assert.ok((await open(name)).showing, `${name} is showing`);
          const mark = one(f, "Text", lineOf(f, words));
          assert.ok(c.lastLayout?.rects[mark.runtimeId], `${name}: ${words} is laid out`);
          assert.strictEqual(c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId)?.widgetType, name, "the screen is selected");
          await shot(`r3-${name}`);
        }
        assert.match((await open("HomeScreen")).text, /already showing/, "a second click taps nothing");
        // A screen that needs data is explained, and the app stays where it is.
        const detailSaid = await open("DetailScreen");
        assert.ok(!detailSaid.showing);
        assert.match(detailSaid.text, /needs a drink, so it can't open by itself\..*tap a DrinkCard on HomeScreen/, detailSaid.text);
        assert.strictEqual(all(card, "Text", lineOf(card, "Text(drink.name")).length, 4, "still on Home");

        // UX-014: a chip label has no style of its own; the panel gets the size the app really uses.
        const chip = all(home, "Text", lineOf(home, "label: Text(c)"))[0];
        await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: chip.runtimeId });
        await until(() => !!(last("selection") as { text?: { fontSize?: number } } | undefined)?.text?.fontSize, 15_000);
        log(`round 3: chip label in the app: ${JSON.stringify(last("selection")!.text)}`);

        // UX-016: a refusal names what is there and what to do.
        const chips = one(home, "SizedBox", lineOf(home, "height: 56", -1));
        await refused("round 3: drop on a full SizedBox", { type: "moveWidget", widgetId: one(home, "Text", lineOf(home, "Text('Good morning'")).runtimeId, newParentWidgetId: chips.runtimeId, targetIndex: 0 });
        const result = last("applied")?.result as { ok: boolean; error?: { message: string } } | undefined;
        const why = result?.error?.message ?? String(last("error")?.message);
        assert.match(why, /^This SizedBox already has a ListView in it, .* Drop this next to the SizedBox instead\.$/, why);
      } finally {
        host.post = post;
      }
      assert.strictEqual([...originals.keys()].map(read).join("\0"), start, "no file changed");
      assert.strictEqual(c.historyState.cursor, cursor, "nothing entered the history");
      log("round 3: all live checks passed");
    }

    // ---- Audit fixes, round 3: undo (UX-009, UX-032, UX-038). Everything here is undone again.
    if (runs(3)) {
      const start = read(home);
      const from = c.historyState.cursor;
      const avatar = () => one(home, "Container", lineOf(home, "child: Text('AM'") - 5);
      const widthOf = () => c.lastLayout!.rects[avatar().runtimeId].box[2];
      const startWidth = widthOf();
      const ids = () => (c as unknown as { history: { id: number }[] }).history.map((h) => h.id);
      const host = c as unknown as { post(m: HostToWebview): void };
      const post = host.post;
      const seen: HostToWebview[] = [];
      host.post = (m) => {
        if (m.kind === "transaction" || m.kind === "applied" || m.kind === "historyNotice" || m.kind === "error") seen.push(m);
        post.call(c, m);
      };
      /** Sends everything at once, as quick presses do, and waits for the answer. */
      const send = async (what: string, ...messages: object[]) => {
        seen.length = 0;
        const t = Date.now();
        await Promise.all(messages.map((m) => c.handleWebviewMessage(m)));
        const ms = Date.now() - t;
        const reloads = seen.filter((m) => m.kind === "transaction" && m.phase === "reloading").length;
        const done = seen.filter((m) => m.kind === "applied").at(-1);
        log(`round 3: ${what}: ${ms} ms, ${reloads} reload(s), ${JSON.stringify(done?.kind === "applied" ? done.history : seen.at(-1))}`);
        timings.push(`round 3: ${what}: ${ms} ms`);
        await settle();
        return { reloads, history: done?.kind === "applied" ? done.history : undefined, error: done?.kind === "applied" ? done.reloadError : undefined };
      };
      const command = (name: "undo" | "redo") => ({ kind: "command", command: name });
      const times = (n: number, m: object) => Array.from({ length: n }, () => m);
      try {
        const states = [start];
        for (let i = 1; i <= 6; i++) {
          await apply(`round 3: avatar ${50 + i * 2} wide`, { type: "setDimension", widgetId: avatar().runtimeId, dimension: "width", value: 50 + i * 2 });
          states.push(read(home));
        }
        const at = (i: number, what: string) => {
          assert.strictEqual(read(home), states[i], `${what}: home_screen.dart byte for byte`);
          assert.strictEqual(c.historyState.cursor, from + i, `${what}: place in the history`);
          assert.strictEqual(widthOf(), i === 0 ? startWidth : 50 + i * 2, `${what}: width in the running app`);
        };

        let r = await send("3 undos without waiting", ...times(3, command("undo")));
        at(3, "3 undos");
        assert.deepStrictEqual([r.reloads, r.history?.steps, r.error], [1, 3, undefined], "one reload for all three");
        r = await send("3 redos without waiting", ...times(3, command("redo")));
        at(6, "3 redos");
        assert.deepStrictEqual([r.reloads, r.history?.steps, r.error], [1, 3, undefined], "one reload for all three");
        r = await send("undo, undo, redo", command("undo"), command("undo"), command("redo"));
        at(5, "mixed presses");
        assert.strictEqual(r.reloads, 1);
        r = await send("3 redos with one left", ...times(3, command("redo")));
        at(6, "too many redos");
        assert.ok(r.history?.note, "says there was nothing more to redo");

        // An undo pressed while an edit is being written is about that edit.
        r = await send("undo during an edit", { kind: "applyOperation", operation: { type: "setDimension", widgetId: avatar().runtimeId, dimension: "width", value: 90 } }, command("undo"));
        at(6, "undo during an edit");

        // History entries: back, forward, and the state before the first of these edits.
        const first = ids()[from];
        r = await send("jump 6 back", { kind: "historyJump", entryId: first, side: "before" });
        at(0, "jump to the start");
        assert.deepStrictEqual([r.reloads, r.history?.steps, r.error], [1, 6, undefined], "one reload");
        r = await send("jump 4 forward", { kind: "historyJump", entryId: ids()[from + 3], side: "after" });
        at(4, "jump forward");
        assert.deepStrictEqual([r.reloads, r.history?.steps, r.error], [1, 4, undefined], "one reload");

        // Typing by hand stops the undo there, and stays.
        const document = await vscode.workspace.openTextDocument(home);
        const typed = new vscode.WorkspaceEdit();
        typed.insert(document.uri, new vscode.Position(0, 0), "// by hand\n");
        await vscode.workspace.applyEdit(typed);
        await document.save();
        await settle(1500);
        await send("undo after typing by hand", ...times(2, command("undo")));
        assert.strictEqual(read(home), `// by hand\n${states[4]}`, "nothing typed by hand is overwritten");
        assert.ok(seen.some((m) => m.kind === "error"), "and it says why");
        const back = new vscode.WorkspaceEdit();
        back.delete(document.uri, new vscode.Range(0, 0, 1, 0));
        await vscode.workspace.applyEdit(back);
        // VS Code may have closed the one above meanwhile: no editor shows it.
        await (await vscode.workspace.openTextDocument(home)).save();
        await settle(1500);
        await c.handleWebviewMessage({ kind: "command", command: "refresh" });
        await settle(1500);
        await send("jump back to the start", { kind: "historyJump", entryId: first, side: "before" });
        at(0, "jump after typing");

        // Click, then Delete, without waiting for the selection: the widget clicked goes, the one before it stays.
        const greeting = one(home, "Text", lineOf(home, "Text('What will you brew today?'"));
        await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: avatar().runtimeId });
        await send(
          "click, then Delete",
          { kind: "selectWidget", runtimeId: greeting.runtimeId },
          { kind: "applyOperation", operation: { type: "deleteWidget", widgetId: greeting.runtimeId } },
        );
        assert.ok(indexIn(home, "child: Text('AM'") >= 0 && !read(home).includes("What will you brew today?"), "the clicked Text is deleted, the avatar is not");
        await send("undo the delete", command("undo"));
        assert.strictEqual(read(home), start, "home_screen.dart byte for byte");
        // Two clicks without waiting: the last one wins.
        await Promise.all([greeting, avatar()].map((w) => one(home, w.widgetType, w.source!.line)).map((w) => c.handleWebviewMessage({ kind: "selectWidget", runtimeId: w.runtimeId })));
        assert.strictEqual(c.selectedRuntimeId, avatar().runtimeId, "the last click is selected");
        assert.strictEqual(c.historyState.cursor, from, "everything undone");
        log("round 3: all live checks passed");
      } finally {
        host.post = post;
      }
    }

    // ---- Audit fixes, round 4: apply (UX-007, UX-008, UX-026, UX-028). What Enter in the panel sends, and the answers it waits for. Undone again.
    if (runs(4)) {
      const files = () => [...originals.keys()].map(read).join("\0");
      const start = files();
      const cursor = c.historyState.cursor;
      const avatar = () => one(home, "Container", lineOf(home, "child: Text('AM'") - 5);
      const sizeOf = () => c.lastLayout!.rects[avatar().runtimeId].box.slice(2).map(Math.round);
      const startSize = sizeOf();
      const host = c as unknown as { post(m: HostToWebview): void };
      const post = host.post;
      const seen: HostToWebview[] = [];
      host.post = (m) => {
        if (["transaction", "applied", "preview", "error"].includes(m.kind)) seen.push(m);
        post.call(c, m);
      };
      const send = async (what: string, message: object) => {
        seen.length = 0;
        const t = Date.now();
        await c.handleWebviewMessage(message);
        log(`round 4: ${what}: ${Date.now() - t} ms, ${seen.map((m) => (m.kind === "transaction" ? m.phase : m.kind)).join(" → ")}`);
        timings.push(`round 4: ${what}: ${Date.now() - t} ms`);
        await settle();
      };
      const reloads = () => seen.filter((m) => m.kind === "transaction" && m.phase === "reloading").length;
      const last = <K extends HostToWebview["kind"]>(kind: K) => seen.filter((m) => m.kind === kind).at(-1) as Extract<HostToWebview, { kind: K }> | undefined;
      const nothingWritten = (what: string) => {
        assert.strictEqual(files(), start, `${what}: no file changed`);
        assert.strictEqual(c.historyState.cursor, cursor, `${what}: nothing in the history`);
      };
      try {
        // Two changes pending on one widget: the code first, then both as one change.
        const operations = [["width", 58], ["height", 52]].map(([dimension, value]) => ({ type: "setDimension", widgetId: avatar().runtimeId, dimension, value }));
        await send("review two changes", { kind: "previewOperations", operations });
        const reviewed = last("preview");
        assert.ok(reviewed?.result.ok && reviewed.result.diff.includes("58") && reviewed.result.diff.includes("52"), JSON.stringify(reviewed));
        nothingWritten("review");
        await send("apply the reviewed code", { kind: "applyPreview", previewId: reviewed.previewId });
        assert.deepStrictEqual([last("applied")?.result.ok, last("applied")?.reloadError, reloads()], [true, undefined, 1], "written, one reload");
        assert.strictEqual(c.historyState.cursor, cursor + 1, "one history entry");
        assert.deepStrictEqual(sizeOf(), [58, 52], "both sizes in the running app");
        await send("undo both", { kind: "command", command: "undo" });
        nothingWritten("undo");
        assert.deepStrictEqual(sizeOf(), startSize, "size in the running app");

        // The code that was applied can't be applied again.
        await send("apply an old review", { kind: "applyPreview", previewId: reviewed.previewId });
        assert.match(last("error")?.message ?? "", /out of date\. Nothing was written/);
        nothingWritten("old review");

        // Code shared by several widgets stops at its code and says how many it changes.
        const title = all(card, "Text", lineOf(card, "Text(drink.name"))[0];
        await send("apply on a shared title", { kind: "applyOperation", operation: { type: "setTextStyle", widgetId: title.runtimeId, fontSize: 21 } });
        assert.strictEqual(last("preview")?.shared, 4, JSON.stringify(last("preview")));
        nothingWritten("shared");

        // A value the host doesn't take is answered: the panel doesn't wait for ever.
        await send("a width out of range", { kind: "applyOperation", operation: { type: "setDimension", widgetId: avatar().runtimeId, dimension: "width", value: 100_001 } });
        assert.match(last("error")?.message ?? "", /can't be written\. Nothing was written/);
        nothingWritten("out of range");
        log("round 4: all live checks passed");
      } finally {
        host.post = post;
      }
    }

    // ---- Audit fixes, round 4: cards (UX-011, UX-019). Only clicks on the canvas; nothing is written.
    if (runs(4)) {
      const start = [...originals.keys()].map(read).join("\0");
      const from = c.historyState.cursor;
      const byId = () => Object.fromEntries(c.widgetRecords.map((r) => [r.runtimeId, r]));
      const layout = () => c.lastLayout!;
      const boxOf = (r: WidgetRecord) => layout().rects[r.runtimeId].box;
      const named = (id: string | undefined) => (id ? `${byId()[id]?.widgetType}:${byId()[id]?.source?.line}` : "nothing");
      const greeting = one(home, "Text", lineOf(home, "Text('Good morning'"));
      // What the editor was told is selected. Until then it still waits for its own click, and a click there counts as a second one.
      const host = c as unknown as { post(m: HostToWebview): void };
      const post = host.post;
      let told: string | undefined;
      host.post = (m) => {
        if (m.kind === "selection") told = m.runtimeId;
        post.call(c, m);
      };
      /** A real click in the editor, from another selection: a click on what is selected already goes on to the next widget. */
      const click = async (what: string, x: number, y: number, again = false) => {
        if (!again) {
          await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: greeting.runtimeId });
          await settle(300);
        }
        const before = c.selectedRuntimeId;
        c.simulateCanvasInput([{ type: "down", x, y }, { type: "up", x, y }]);
        await until(() => c.lastTestInput !== undefined && c.selectedRuntimeId !== before && told === c.selectedRuntimeId, 10_000).catch((e) => {
          throw new Error(`${what} at (${x.toFixed(1)}, ${y.toFixed(1)}): ${e} · the click hit ${JSON.stringify(c.lastTestInput)} · selected ${named(c.selectedRuntimeId)} · expected order ${clickOrder(byId(), layout().rects, { x, y }, layout().view).map(named).join(", ")} · ${c.messageTrace.slice(-8).join(" / ")}`);
        });
        await settle(300);
        log(`round 4: ${what} at (${x.toFixed(1)}, ${y.toFixed(1)}): ${named(c.selectedRuntimeId)}`);
        return c.selectedRuntimeId;
      };
      const drink = c.widgetRecords.find((r) => r.widgetType === "DrinkCard")!;
      const inside = (id: string, ...at: number[]) => at.reduce((cur, i) => byId()[cur.children[i]], byId()[id]);
      const box = inside(drink.runtimeId, 0, 0, 0);
      assert.strictEqual(box.widgetType, "Container", "the card's Container");
      const row = inside(box.runtimeId, 0);
      const title = inside(row.runtimeId, 2, 0, 0);
      assert.strictEqual(layout().rects[title.runtimeId].text, "Caramel Macchiato", "the app says what the title shows");
      assert.strictEqual(layout().rects[box.runtimeId].fills, true, "and that the Container paints the card");
      const [x, y, w, h] = boxOf(box);
      const picture = boxOf(inside(row.runtimeId, 0));
      const gap = [picture[0] + picture[2] + 7, y + h / 2] as const;

      assert.strictEqual(await click("the card's padding", x + w / 2, y + 5), box.runtimeId, "one click on the padding selects the Container");
      assert.strictEqual(await click("the card's edge", x + 2, y + h / 2), box.runtimeId, "one click at the edge selects the Container");
      assert.strictEqual(await click("between picture and text", ...gap), box.runtimeId, "one click between the widgets selects the Container");
      const again = await click("the same place again", ...gap, true);
      assert.ok(again !== box.runtimeId && clickOrder(byId(), layout().rects, { x: gap[0], y: gap[1] }, layout().view).includes(again!), "clicking again goes on to another widget there");
      const t = boxOf(title);
      assert.strictEqual(await click("the title", t[0] + t[2] / 2, t[1] + t[3] / 2), title.runtimeId, "a click on the title selects the Text");

      const rootIds = c.widgetRecords.filter((r) => !r.parentRuntimeId).map((r) => r.runtimeId);
      const found = flattenTree(byId(), rootIds, { collapsed: new Set(), filter: "Popular", editableOnly: false, labels: labelsOf(byId(), layout().rects) }).filter((r) => r.match);
      assert.deepStrictEqual(found.map((r) => named(r.id)), [`Text:${lineOf(home, "Text('Popular now'")}`], "searching Popular finds the heading");

      const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
      const bare = Object.fromEntries(Object.entries(layout().rects).map(([id, { box: b, visible, painted }]) => [id, { box: b, visible, painted }]));
      const times: number[] = [];
      for (let i = 0; i < 5; i++) times.push((await c.companionClient!.request("inspector.rects", { runtimeIds: c.widgetRecords.map((r) => r.runtimeId) })).elapsedMs);
      const sizes = `${c.widgetRecords.length} widgets; tree ${bytes(c.widgetRecords)} bytes in ${c.stats.lastTreeMs} ms; layout ${bytes(layout().rects)} bytes (${bytes(bare)} without paint and words) in ${times.join(", ")} ms`;
      log(`round 4: ${sizes}`);
      timings.push(`round 4: ${sizes}`);
      assert.strictEqual([...originals.keys()].map(read).join("\0"), start, "no file changed");
      assert.strictEqual(c.historyState.cursor, from, "nothing in the history");
      host.post = post;
      log("round 4: all live checks passed");
    }

    // ---- Audit fixes, round 5: components (UX-022, 023, 029, 030). Everything here is undone again.
    if (runs(5)) {
      const lib = path.dirname(theme);
      const dartFiles = () => fs.readdirSync(lib, { recursive: true }).map(String).filter((f) => f.endsWith(".dart")).sort();
      const whole = () => dartFiles().map((f) => `${f}\n${read(path.join(lib, f))}`).join("\0");
      const start = whole();
      const from = c.historyState.cursor;
      const undoAll = async () => {
        while (c.historyState.cursor > from) {
          const at = c.historyState.cursor;
          const refreshes = c.stats.refreshes;
          await c.handleWebviewMessage({ kind: "command", command: "undo" });
          await until(() => c.historyState.cursor === at - 1 && c.stats.refreshes > refreshes, 90_000);
          await settle();
        }
        assert.strictEqual(whole(), start, "round 5: undone byte for byte in every file");
      };
      /** A change that shows its code first. Returns the review it showed. */
      const reviewed = async (what: string, op: ImplementedOperation) => {
        const cursor = c.historyState.cursor;
        const lastId = c.lastPreview?.id ?? 0;
        const before = whole();
        await c.handleWebviewMessage({ kind: "applyOperation", operation: op });
        await until(() => (c.lastPreview?.id ?? 0) > lastId, 60_000).catch((e) => assert.fail(`${what}: no review (${e}) · ${c.messageTrace.slice(-6).join(" / ")}`));
        const preview = c.lastPreview!;
        assert.ok(preview.result.ok, `${what}: ${JSON.stringify(preview.result)}`);
        assert.strictEqual(whole(), before, `${what}: nothing written before it is applied`);
        const refreshes = c.stats.refreshes;
        await c.handleWebviewMessage({ kind: "applyPreview", previewId: preview.id });
        await until(() => c.historyState.cursor === cursor + 1 && c.stats.refreshes > refreshes, 90_000);
        await settle();
        log(`round 5: ${what} — ${preview.label}`);
        return preview;
      };
      const caramel = () => c.projectSymbols!.colors.find((x) => x.name === "BrewColors.caramel")!;
      const header = () => c.projectSymbols!.components.find((x) => x.name === "SectionHeader")!;

      // An inserted component is there to see, is selected, and its text can be typed.
      const usesBefore = header().uses;
      const column = c.widgetRecords.find((r) => r.runtimeId === one(home, "Text", lineOf(home, "Text('What will you brew today?'")).parentRuntimeId)!;
      await apply("round 5: insert SectionHeader", {
        type: "insertWidget", parentWidgetId: column.runtimeId, index: column.children.length, template: "component", className: "SectionHeader",
        libraryUri: "package:brew_app/widgets/section_header.dart",
      });
      assert.ok(read(home).includes("const SectionHeader(title: 'Title')"), "round 5: the text starts as the name of the value");
      const selected = () => c.widgetRecords.find((r) => r.runtimeId === c.selectedRuntimeId);
      assert.strictEqual(selected()?.widgetType, "SectionHeader", `round 5: the inserted component is selected, not ${selected()?.widgetType}`);
      const box = c.lastLayout?.rects[c.selectedRuntimeId!]?.box;
      assert.ok(box && box[2] > 0 && box[3] > 20, `round 5: it has a size: ${JSON.stringify(box)}`);
      const wordsIn = (id: string): string[] => {
        const r = c.widgetRecords.find((x) => x.runtimeId === id);
        const own = c.lastLayout?.rects[id]?.text;
        return [...(own ? [own] : []), ...(r?.children ?? []).flatMap(wordsIn)];
      };
      assert.ok(wordsIn(c.selectedRuntimeId!).includes("Title"), `round 5: it shows its text: ${wordsIn(c.selectedRuntimeId!).join(", ")}`);
      await until(() => header().uses === usesBefore + 1, 60_000);
      await apply("round 5: type its title", { type: "setComponentValue", widgetId: c.selectedRuntimeId!, name: "title", value: { kind: "string", value: "Today's $5 deals" } });
      assert.strictEqual(selected()?.widgetType, "SectionHeader", "round 5: still selected after the edit");
      assert.ok(wordsIn(c.selectedRuntimeId!).includes("Today's $5 deals"), `round 5: the app shows what was typed: ${wordsIn(c.selectedRuntimeId!).join(", ")}`);
      await undoAll();

      // One written out colour is linked as an edit of its own, with the import.
      await until(() => (caramel().copyCount ?? 0) > 0, 60_000);
      const copies = caramel().copyCount!;
      const seeAllText = one(home, "Text", lineOf(home, "Text('See all'"));
      await apply("round 5: link See all", { type: "setColor", widgetId: seeAllText.runtimeId, property: "color", token: "BrewColors.caramel" });
      assert.ok(/Text\('See all'.*BrewColors\.caramel/.test(read(home)) && read(home).includes("import '../theme.dart';"), "round 5: linked, and imported");
      await until(() => (caramel().copyCount ?? 0) === copies - 1, 60_000);
      await undoAll();
      await until(() => (caramel().copyCount ?? 0) === copies, 60_000);

      // All of them, in every file, as one step.
      const linked = await reviewed("link all", { type: "linkColor", widgetId: one(home, "Text", lineOf(home, "Text('See all'")).runtimeId, token: "BrewColors.caramel" });
      assert.strictEqual(linked.label, `Link ${copies} copies to BrewColors.caramel`);
      assert.strictEqual(c.historyState.cursor, from + 1, "round 5: one entry in the history");
      assert.ok(!read(home).includes("0xFFC67C4E") && !read(card).includes("0xFFC67C4E"), "round 5: no copy left in the screen and the card");
      await until(() => (caramel().copyCount ?? 0) === 0, 60_000);

      // Now a new value for the colour reaches them.
      const places = caramel().uses;
      const green = await reviewed("new theme colour", { type: "setTokenValue", widgetId: one(home, "Text", lineOf(home, "Text('See all'")).runtimeId, token: "BrewColors.caramel", value: "#FF2E7D32" });
      assert.ok(green.label.endsWith(`· used in ${places} places`), `round 5: the count is the panels' one (${places}): ${green.label}`);
      assert.ok(read(theme).includes("caramel = Color(0xFF2E7D32)"), "round 5: written with all eight digits");
      await undoAll();
      log("round 5: all live checks passed");
    }

    // ---- Audit fixes, round 6: reasons and start progress (UX-035, 040). Reads and opens code only: nothing is changed.
    if (runs(6)) {
      const files = [home, card, detail, theme, file("data/menu.dart")];
      const start = files.map(read).join("\0");
      const from = c.historyState.cursor;
      const infos: Extract<HostToWebview, { kind: "sourceInfo" }>[] = [];
      const errors: string[] = [];
      const host = c as unknown as { post(m: HostToWebview): void };
      const post = host.post;
      host.post = (m) => {
        if (m.kind === "sourceInfo") infos.push(m);
        if (m.kind === "error") errors.push(m.message);
        post.call(c, m);
      };
      try {
        // The start said what it was at, also before the app was there.
        assert.strictEqual(startSteps[0], "Starting the Flutter tools…");
        assert.ok(startSteps.includes("Building your app…"), `round 6: the build is named: ${startSteps.join(" / ")}`);
        assert.strictEqual(startSteps.at(-1), "Waiting for the first picture…", `round 6: up to the picture: ${startSteps.join(" / ")}`);

        const textOf = async (w: WidgetRecord) => {
          infos.length = 0;
          await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: w.runtimeId });
          await until(() => infos.some((m) => m.runtimeId === w.runtimeId), 30_000);
          const info = infos.filter((m) => m.runtimeId === w.runtimeId).at(-1)!;
          assert.ok(info.ok, `round 6: ${JSON.stringify(info)}`);
          return info.properties.find((p) => p.name === "text")!;
        };
        // A drink's name says where it comes from, and the link opens that line.
        const name = all(card, "Text", lineOf(card, "Text(drink.name"))[0];
        const bound = await textOf(name);
        assert.strictEqual(bound.text, "drink.name");
        assert.strictEqual(bound.state, "variable");
        const menu = file("data/menu.dart");
        assert.ok(bound.origin && samePath(bound.origin.file, menu), `round 6: declared in menu.dart: ${JSON.stringify(bound.origin)}`);
        assert.strictEqual(bound.origin.name, "name");
        assert.strictEqual(bound.origin.line, lineOf(menu, "final String name;"));
        await c.handleWebviewMessage({ kind: "revealOrigin", runtimeId: name.runtimeId });
        const shown = vscode.window.visibleTextEditors.find((e) => samePath(e.document.uri.fsPath, menu));
        assert.ok(shown, "round 6: menu.dart is open");
        assert.strictEqual(shown.selection.active.line + 1, bound.origin.line, "round 6: at the declaration");

        // Text that is written there has no such link, and asking for it is refused in words.
        const plain = one(home, "Text", lineOf(home, "Text('See all'"));
        const literal = await textOf(plain);
        assert.strictEqual(literal.state, "literal");
        assert.strictEqual(literal.origin, undefined);
        errors.length = 0;
        await c.handleWebviewMessage({ kind: "revealOrigin", runtimeId: plain.runtimeId });
        await until(() => errors.length > 0, 10_000);
        assert.ok(errors[0].includes("Select the text again"), errors[0]);
      } finally {
        host.post = post;
      }
      assert.strictEqual(files.map(read).join("\0"), start, "round 6: no file changed");
      assert.strictEqual(c.historyState.cursor, from, "round 6: nothing in the history");
      log("round 6: all live checks passed");
    }

    // ---- Audit fixes, round 7: text, the gap and several widgets (UX-020, 021, 027). Everything here is undone again.
    if (runs(7)) {
      const lib = path.dirname(theme);
      const cart = file("screens/cart_screen.dart");
      const whole = () => fs.readdirSync(lib, { recursive: true }).map(String).filter((f) => f.endsWith(".dart")).sort().map((f) => `${f}\n${read(path.join(lib, f))}`).join("\0");
      const start = whole();
      const from = c.historyState.cursor;
      const undoOne = async () => {
        const at = c.historyState.cursor;
        const refreshes = c.stats.refreshes;
        await c.handleWebviewMessage({ kind: "command", command: "undo" });
        await until(() => c.historyState.cursor === at - 1 && c.stats.refreshes > refreshes, 90_000);
        await settle();
      };
      const backAsBefore = (what: string) => {
        assert.strictEqual(c.historyState.cursor, from, `round 7: ${what}: one undo step`);
        assert.strictEqual(whole(), start, `round 7: ${what}: undone byte for byte in every file`);
      };
      const byId = (id: string | undefined) => c.widgetRecords.find((r) => r.runtimeId === id);
      const infos: Extract<HostToWebview, { kind: "sourceInfo" }>[] = [];
      const host = c as unknown as { post(m: HostToWebview): void };
      const post = host.post;
      host.post = (m) => {
        if (m.kind === "sourceInfo") infos.push(m);
        post.call(c, m);
      };
      const inspected = async (w: WidgetRecord) => {
        infos.length = 0;
        await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: w.runtimeId });
        await until(() => infos.some((m) => m.runtimeId === w.runtimeId), 30_000);
        const info = infos.filter((m) => m.runtimeId === w.runtimeId).at(-1)!;
        assert.ok(info.ok, `round 7: ${JSON.stringify(info)}`);
        return info;
      };
      try {
        // A button's label, with the button selected.
        const checkout = () => one(cart, "FilledButton", lineOf(cart, "child: FilledButton(")).runtimeId;
        const label = (await inspected(byId(checkout())!)).properties.find((p) => p.name === "text");
        assert.strictEqual(label?.text, "Checkout", `round 7: the label: ${JSON.stringify(label)}`);
        await apply("round 7: button label", { type: "setText", widgetId: checkout(), value: "Order now" });
        assert.ok(read(cart).includes("child: Text('Order now', style:"), "round 7: only the words changed");
        assert.strictEqual(byId(c.selectedRuntimeId)?.widgetType, "FilledButton", "round 7: the button is still selected");
        const inButton = one(cart, "Text", lineOf(cart, "Text('Order now'"));
        const drawn = await c.companionClient!.request("inspector.properties", { runtimeId: inButton.runtimeId });
        assert.ok(drawn.properties.some((p) => p.value?.includes("Order now")), "round 7: the app has the new label");
        await undoOne();
        backAsBefore("label");

        // Typed over the text on the canvas: what the field there sends.
        await apply("round 7: text in place", { type: "setText", widgetId: one(home, "Text", lineOf(home, "Text('See all'")).runtimeId, value: "Show \"all\"\n$5 deals" });
        const typed = byId(c.selectedRuntimeId);
        assert.strictEqual(typed?.widgetType, "Text", "round 7: the text is still selected");
        const words = c.lastLayout?.rects[typed.runtimeId]?.text;
        assert.ok(words?.includes("$5 deals"), `round 7: the app shows both lines: ${words}`);
        await undoOne();
        backAsBefore("text in place");

        // Spacers become a gap, and the distance in the app is the number that was set.
        const greeting = () => one(home, "Text", lineOf(home, "Text('Good morning'"));
        const column = () => byId(greeting().parentRuntimeId!)!;
        const distance = () => {
          const [a, b] = [greeting(), one(home, "Text", lineOf(home, "Text('What will you brew today?'"))].map((r) => c.lastLayout!.rects[r.runtimeId].box);
          return b[1] - (a[1] + a[3]);
        };
        const near = (n: number, what: string) => assert.ok(Math.abs(distance() - n) < 0.6, `round 7: ${what}: ${distance()} seen, ${n} wanted`);
        near(4, "before");
        const spacers = (await inspected(column())).spacers;
        assert.deepStrictEqual(spacers, { count: 1, distances: [4], value: 4, changes: [] });
        await apply("round 7: convert to gap", { type: "setSpacing", widgetId: column().runtimeId, value: 4 });
        assert.ok(read(home).includes("spacing: 4,") && !read(home).includes("SizedBox(height: 4)"), "round 7: the gap instead of the spacer");
        near(4, "converted: nothing moved");
        await undoOne();
        backAsBefore("convert to gap");
        await apply("round 7: gap 12", { type: "setSpacing", widgetId: column().runtimeId, value: 12 });
        near(12, "gap 12");
        await undoOne();
        backAsBefore("gap 12");
        near(4, "after the undo");

        // Different spacers: what else moves is shown first, and nothing is written.
        {
          const lastId = c.lastPreview?.id ?? 0;
          const summary = byId(one(cart, "Divider", lineOf(cart, "Divider(height: 24)")).parentRuntimeId!)!;
          await c.handleWebviewMessage({ kind: "applyOperation", operation: { type: "setSpacing", widgetId: summary.runtimeId, value: 8 } });
          await until(() => (c.lastPreview?.id ?? 0) > lastId, 30_000);
          const { result } = c.lastPreview!;
          assert.ok(result.ok && result.notes?.[0]?.startsWith("The distances are 6, 0, 0 and 16 now."), `round 7: said before it is written: ${JSON.stringify(result)}`);
          backAsBefore("uneven gap under review");
        }

        // Two siblings: one edit deletes them, one undo brings them back.
        const popular = () => one(home, "Text", lineOf(home, "Text('Popular now'"));
        const seeAll = () => one(home, "Text", lineOf(home, "Text('See all'"));
        const lines = [popular().source!.line, seeAll().source!.line];
        await apply("round 7: delete two", { type: "deleteWidgets", widgetIds: [popular().runtimeId, seeAll().runtimeId] });
        assert.strictEqual(c.historyState.labels.at(-1), "Delete 2 widgets");
        assert.ok(!read(home).includes("'Popular now'") && !read(home).includes("'See all'"), "round 7: both are gone from the code");
        assert.strictEqual(byId(c.selectedRuntimeId)?.widgetType, "Row", "round 7: the Row they were in is selected");
        await undoOne();
        backAsBefore("delete two");
        assert.deepStrictEqual([popular().source!.line, seeAll().source!.line], lines, "round 7: both are in the app again");

        // And one wrapper goes around both.
        await apply("round 7: wrap two", { type: "wrapWidgets", widgetIds: [popular().runtimeId, seeAll().runtimeId], wrapper: "Column" });
        const wrapper = byId(popular().parentRuntimeId!)!;
        assert.strictEqual(wrapper.widgetType, "Column", "round 7: wrapped");
        assert.strictEqual(seeAll().parentRuntimeId, wrapper.runtimeId, "round 7: both in the same Column");
        assert.strictEqual(c.selectedRuntimeId, wrapper.runtimeId, "round 7: the new Column is selected");
        await undoOne();
        backAsBefore("wrap two");

        // Widgets that are not siblings are refused, and nothing is written.
        const why = await refused("round 7: not siblings", { type: "deleteWidgets", widgetIds: [popular().runtimeId, greeting().runtimeId] });
        assert.ok(/error|next to each other/.test(why), why);
        backAsBefore("not siblings");
      } finally {
        host.post = post;
      }
      log("round 7: all live checks passed");
    }

    // ---- 7e. Phase 7 S5: the component canvas on @Preview (drink_card.previews.dart has two DrinkCard cells).
    const componentStudio = async () => {
      const previews = file("widgets/drink_card.previews.dart");
      const previewsBefore = read(previews);
      const titleLine = lineOf(card, "Text(drink.name");
      const ts = Date.now();
      await c.handleWebviewMessage({ kind: "command", command: "openComponentCanvas" });
      await until(() => c.componentCanvas.state.status === "error" || (c.componentCanvas.state.status === "ready" && c.componentCanvas.state.cells.length >= 2), 420_000);
      const state = () => c.componentCanvas.state;
      assert.strictEqual(state().status, "ready", `component canvas: ${state().detail}`);
      timings.push(`component canvas cold start: ${Date.now() - ts} ms`);
      log(`component canvas ready in ${Date.now() - ts} ms: ${state().cells.map((x) => `${x.name} [${x.group}] ${x.rect.join(",")} ${x.pngBase64 ? "png" : "no png"}`).join(" | ")}`);
      assert.strictEqual(c.componentCanvas.mode, "components");
      assert.deepStrictEqual(state().cells.map((x) => x.name), ["Caramel Macchiato", "Nitro Cold Brew"], "two DrinkCard variants");
      assert.ok(state().cells.every((x) => x.group === "DrinkCard" && !!x.pngBase64), "both cells grouped and drawn");
      const cellShots = (name: string) =>
        state().cells.forEach((x, i) => x.pngBase64 && fs.writeFileSync(path.join(evidence, `${name}-${i + 1}.png`), Buffer.from(x.pngBase64, "base64")));
      cellShots("07e-cells-before");
      await checkpoint("component-canvas");

      // The previewer's tree has one card title per cell: shared code, so the edit is previewed first ("all 2").
      const cellTitles = all(card, "Text", titleLine);
      assert.strictEqual(cellTitles.length, 2, `card titles in the cells: ${cellTitles.length}`);
      assert.ok(cellTitles.every((t) => t.editKind === "repeated" && t.repeatCount === 2), "cell titles are shared (2 copies)");
      const frames = state().cells.map((x) => x.frameId);
      await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: cellTitles[0].runtimeId });
      await applyShared("card title font from the component canvas", { type: "setTextStyle", widgetId: cellTitles[0].runtimeId, fontSize: 20 }, 2);
      assert.ok(read(card).includes("Text(drink.name, style: TextStyle(fontSize: 20,"), "drink_card.dart has the new title size");
      assert.strictEqual(read(previews), previewsBefore, "the previews file is untouched by a component edit");
      timings.push(`previewer reload after the edit: ${c.stats.previewReloadMs} ms`);
      const after = state().cells;
      assert.strictEqual(after.length, 2, "still two cells");
      assert.ok(after.every((x, i) => x.frameId !== frames[i] && !!x.pngBase64), "both cells redrawn");
      const preview = c.previewCompanionClient!;
      for (const t of all(card, "Text", titleLine)) {
        const p = await preview.request("inspector.properties", { runtimeId: t.runtimeId });
        const text = p.properties.map((q) => `${q.name}=${q.value}`).join("; ");
        log(`cell title: ${text.slice(0, 240)}`);
        assert.ok(/\bsize[=:] ?20(\.0)?\b/.test(text), `a cell title shows size 20: ${text.slice(0, 240)}`);
      }
      cellShots("07e-cells-after");

      // Variants: Add variant makes a third cell; undo takes it away again.
      const before = c.historyState.cursor;
      const refreshesV = c.stats.refreshes;
      // Runtime ids change with every reload: take the title from the current tree.
      const titleNow = all(card, "Text", titleLine)[0];
      await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: titleNow.runtimeId });
      await c.handleWebviewMessage({ kind: "applyOperation", operation: { type: "addPreviewVariant", widgetId: titleNow.runtimeId, name: 'Narrow, "5" wide' } });
      log(`Add variant: ${c.messageTrace.at(-1)}`);
      await until(() => c.historyState.cursor === before + 1 && c.stats.refreshes > refreshesV, 90_000);
      await until(() => state().cells.length === 3, 60_000).catch((e) => assert.fail(`the new preview is not on the canvas: ${e} · ${state().cells.map((x) => x.name).join(", ")}\n${read(previews)}`));
      const variant = () => state().cells.find((x) => x.name === 'Narrow, "5" wide');
      assert.ok(variant(), `the variant has the name that was given: ${state().cells.map((x) => x.name).join(", ")}`);
      log(`after Add variant: ${state().cells.map((x) => x.name).join(", ")}`);

      // Another object of the project for its drink, then a size it doesn't fit in.
      const others = () => state().cells.filter((x) => x !== variant()).map((x) => x.overflow);
      const overflowBefore = others();
      const inVariant = async (what: string, op: ImplementedOperation, done: () => boolean) => {
        const cursor = c.historyState.cursor;
        const frame = variant()!.frameId;
        await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: variant()!.rootId });
        await c.handleWebviewMessage({ kind: "applyOperation", operation: { ...op, widgetId: variant()!.rootId } as ImplementedOperation });
        assert.strictEqual(c.historyState.cursor, cursor + 1, `${what}: ${c.messageTrace.slice(-4).join(" / ")}`);
        await until(() => !!variant() && variant()!.frameId !== frame && done(), 90_000).catch((e) => assert.fail(`${what}: ${e} · ${JSON.stringify(state().cells.map(({ pngBase64: _, ...x }) => x))}`));
      };
      const variantCode = () => read(previews).slice(previewsBefore.length - 200);
      await inVariant("preview drink", { type: "setPreviewArgument", widgetId: "", name: "drink", value: { kind: "object", value: "drinks[1]", library: "package:brew_app/data/menu.dart" } }, () => true);
      assert.ok(variantCode().includes("drink: drinks[1]"), `the variant shows another drink:\n${read(previews)}`);
      await inVariant("narrow preview", { type: "setPreviewOptions", widgetId: "", size: { width: 150, height: 120 } }, () => !!variant()!.overflow);
      log(`the narrow cell overflows by ${variant()!.overflow} px; the others: ${others().join(", ") || "none"}`);
      assert.ok(/^\d/.test(variant()!.overflow!), "a number of pixels");
      assert.deepStrictEqual(others(), overflowBefore, "the other cells say nothing new");
      while (c.historyState.cursor > before) {
        const at = c.historyState.cursor;
        await c.handleWebviewMessage({ kind: "command", command: "undo" });
        await until(() => c.historyState.cursor === at - 1, 90_000);
        await settle();
      }
      await until(() => state().cells.length === 2, 60_000);
      assert.strictEqual(read(previews), previewsBefore, "variant undone");

      // Back to the running app: its four cards picked up the edit (hot reloaded with the write).
      await c.handleWebviewMessage({ kind: "command", command: "closeComponentCanvas" });
      await until(() => c.componentCanvas.mode === "app" && all(card, "Text", titleLine).length === 4, 30_000);
      for (const t of all(card, "Text", titleLine)) {
        const p = await c.companionClient!.request("inspector.properties", { runtimeId: t.runtimeId });
        const text = p.properties.map((q) => `${q.name}=${q.value}`).join("; ");
        assert.ok(/\bsize[=:] ?20(\.0)?\b/.test(text), `an app card title shows size 20: ${text.slice(0, 240)}`);
      }
      await settle(800);
      await shot("07e-app-after-component-edit");
    };

    if (only) {
      if (runs(5)) await componentStudio();
      return log(`round ${only} only: passed`);
    }

    const headline = one(home, "Text", lineOf(home, "Text('What will you brew today?'"));
    assert.ok(headline.editable, "a literal headline is editable");
    log(`headline offers ${headline.supportedOperations.join(", ")}`);

    // ---- 1. Typography: headline 22 → 26, w700 → w800.
    await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: headline.runtimeId });
    await apply("headline font", { type: "setTextStyle", widgetId: headline.runtimeId, fontSize: 26, fontWeight: "w800" });
    assert.ok(read(home).includes("fontSize: 26, fontWeight: FontWeight.w800"), "source has the new style");
    const props = await c.companionClient!.request("inspector.properties", { runtimeId: c.selectedRuntimeId! });
    log(`running headline: ${props.properties.filter((p) => /style|size/i.test(p.name)).map((p) => `${p.name}=${p.value}`).join("; ").slice(0, 200)}`);

    // ---- 2. Spacing: the promo banner's outer padding → 16 all round.
    const promoPad = one(home, "Padding", lineOf(home, "// Promo banner.", 1));
    await apply("promo padding", { type: "setPadding", widgetId: promoPad.runtimeId, value: { left: 16, top: 16, right: 16, bottom: 16 } });
    const promoLine = read(home).split(/\r?\n/)[lineOf(home, "// Promo banner.", 1)];
    // The engine keeps the developer's constructor (symmetric stays symmetric) and changes only the numbers.
    assert.ok(/EdgeInsets\.(all\(16\)|symmetric\(horizontal: 16, vertical: 16\))/.test(promoLine), `promo padding in source: ${promoLine}`);

    // ---- 3. Colour: the Promo badge text goes from white to espresso.
    const badgeText = one(home, "Text", lineOf(home, "Text('Promo'"));
    if (badgeText.supportedOperations.includes("setColor")) {
      await apply("badge text colour", { type: "setColor", widgetId: badgeText.runtimeId, property: "color", value: "#3E2723" });
      assert.ok(/Text\('Promo'.*0xFF3E2723/.test(read(home)), "badge text colour in source");
    } else log(`badge Text does not offer setColor (${badgeText.supportedOperations.join(", ")})`);

    // ---- 4. Size: the avatar 44 × 44 → 52 × 52 in one edit.
    const avatar = one(home, "Container", lineOf(home, "width: 44", -1));
    await apply("avatar size", { type: "setSize", widgetId: avatar.runtimeId, width: 52, height: 52 });
    assert.ok(/width: 52,\s*height: 52,/.test(read(home)), "avatar size in source");

    // ---- 5. Layout: the section title Row — swap "Popular now" and "See all", then spaceBetween → start.
    const titleRow = one(home, "Row", lineOf(home, "mainAxisAlignment: MainAxisAlignment.spaceBetween", -1));
    const seeAll = c.widgetRecords.find((r) => r.runtimeId === titleRow.children[1])!;
    assert.strictEqual(seeAll.widgetType, "Text");
    await apply("reorder title row", { type: "reorderChild", parentWidgetId: titleRow.runtimeId, widgetId: seeAll.runtimeId, targetIndex: 0 });
    assert.ok(read(home).indexOf("'See all'") < read(home).indexOf("'Popular now'"), "See all now comes first");
    const titleRow2 = one(home, "Row", lineOf(home, "mainAxisAlignment: MainAxisAlignment.spaceBetween", -1));
    await apply("title row alignment", { type: "setAlignment", widgetId: titleRow2.runtimeId, axis: "main", value: "start" });
    assert.ok(read(home).includes("MainAxisAlignment.start"));
    await settle(800);
    await shot("02-home-polished");

    // ---- 6. Structure: insert a Divider under the header, wrap the search bar, delete the promo badge.
    const headerColumn = c.widgetRecords.find((r) => r.runtimeId === one(home, "Text", lineOf(home, "Text('What will you brew today?'")).parentRuntimeId)!;
    assert.strictEqual(headerColumn.widgetType, "Column");
    await apply("insert Divider", { type: "insertWidget", parentWidgetId: headerColumn.runtimeId, index: headerColumn.children.length, template: "Divider" });
    assert.ok(read(home).includes("Divider("), "Divider inserted");
    const searchBox = one(home, "Container", lineOf(home, "height: 48,", -1));
    await apply("wrap search with Center", { type: "wrapWidget", widgetId: searchBox.runtimeId, wrapper: "Center" });
    assert.ok(/Center\([^]*height: 48/.test(read(home)), "search bar wrapped");
    const badge = one(home, "Positioned", lineOf(home, "Positioned("));
    await apply("delete promo badge", { type: "deleteWidget", widgetId: badge.runtimeId });
    assert.ok(!read(home).includes("Text('Promo'"), "badge removed");
    await settle(800);
    await shot("03-home-restructured");

    // ---- 7. Shared edits (6A): one source spot, every copy changes, always previewed first.
    const codes: string[] = [];
    const sharedTitle = all(card, "Text", lineOf(card, "Text(drink.name"))[0];
    await applyShared("font on all 4 card titles", { type: "setTextStyle", widgetId: sharedTitle.runtimeId, fontSize: 18 }, 4);
    assert.ok(read(card).includes("Text(drink.name, style: TextStyle(fontSize: 18,"), "card title font written once in drink_card.dart");
    const titlesAfter = all(card, "Text", lineOf(card, "Text(drink.name"));
    assert.strictEqual(titlesAfter.length, 4, "still four card titles after the reload");
    const chipPads = all(home, "Padding", lineOf(home, "padding: EdgeInsets.only(right: 8)", -1));
    assert.ok(chipPads.length > 1, `chip paddings from the for loop: ${chipPads.length}`);
    await applyShared(`padding on all ${chipPads.length} chips`, { type: "setPadding", widgetId: chipPads[0].runtimeId, value: { left: 0, top: 0, right: 12, bottom: 0 } }, chipPads.length);
    assert.ok(read(home).includes("padding: EdgeInsets.only(right: 12)"), "chip padding written once in the loop body");
    await settle(800);
    await shot("03b-home-shared-edits");

    // ---- 7b. Phase 6B–6E edits, each written to source and reloaded into the running app.
    const greeting = one(home, "Text", lineOf(home, "Text('Good morning'"));
    await apply("text content", { type: "setText", widgetId: greeting.runtimeId, value: "Good afternoon" });
    assert.ok(read(home).includes("Text('Good afternoon'"), "new text in source");
    const greetingNow = one(home, "Text", lineOf(home, "Text('Good afternoon'"));
    const greetingProps = await c.companionClient!.request("inspector.properties", { runtimeId: greetingNow.runtimeId });
    const data = greetingProps.properties.find((p) => p.name === "data")?.value;
    log(`running greeting: ${data}`);
    assert.ok(String(data).includes("Good afternoon"), "the running app shows the new text");

    const searchIcon = one(home, "Icon", lineOf(home, "Icon(Icons.search"));
    await apply("icon", { type: "setIcon", widgetId: searchIcon.runtimeId, value: "manage_search" });
    assert.ok(read(home).includes("Icon(Icons.manage_search"), "new icon in source");

    const searchBox2 = one(home, "Container", lineOf(home, "height: 48,", -1));
    await apply("corner radius", { type: "setRadius", widgetId: searchBox2.runtimeId, value: 24 });
    assert.ok(/height: 48,[^]{0,200}BorderRadius\.circular\(24\)/.test(read(home)), "search bar radius in source");

    const outerList = one(home, "ListView", lineOf(home, "padding: EdgeInsets.only(bottom: 24)", -1));
    await apply("list padding", { type: "setPadding", widgetId: outerList.runtimeId, value: { left: 0, top: 0, right: 0, bottom: 40 } });
    assert.ok(read(home).includes("padding: EdgeInsets.only(bottom: 40)"), "ListView padding in source");

    const promoBox = one(home, "Container", lineOf(home, "width: double.infinity", -1));
    await apply("fill to number", { type: "setDimension", widgetId: promoBox.runtimeId, dimension: "width", value: 320 });
    assert.ok(read(home).includes("width: 320,"), "promo width in source");
    const promoBox2 = one(home, "Container", lineOf(home, "width: 320,", -1));
    await apply("back to fill", { type: "setDimension", widgetId: promoBox2.runtimeId, dimension: "width", value: "infinity" });
    assert.ok(read(home).includes("width: double.infinity,"), "promo back to Fill");

    const promoSub = one(home, "Text", lineOf(home, "Text('On every cold brew"));
    await apply("text layout", { type: "setTextLayout", widgetId: promoSub.runtimeId, maxLines: 1, overflow: "ellipsis" });
    assert.ok(/Text\('On every cold brew until Sunday'.*maxLines: 1/.test(read(home)) && read(home).includes("TextOverflow.ellipsis"), "text layout in source");
    const promoTitle = one(home, "Text", lineOf(home, "Text('Buy one, get one free'"));
    await apply("line height", { type: "setTextStyle", widgetId: promoTitle.runtimeId, lineHeight: 1.3 });
    assert.ok(/Buy one, get one free'.*height: 1\.3/.test(read(home)), "line height in source");
    await settle(800);
    await shot("03c-home-phase6-edits");

    await checkpoint("canvas-drinkcard", c.widgetRecords.find((r) => r.widgetType === "DrinkCard")?.runtimeId);
    await checkpoint("canvas-see-all", one(home, "Text", lineOf(home, "Text('See all'")).runtimeId);
    // ---- 7c. Phase 7 S1: move a widget into another parent and back.
    const seeAllText = one(home, "Text", lineOf(home, "Text('See all'"));
    const header = c.widgetRecords.find((r) => r.runtimeId === one(home, "Text", lineOf(home, "Text('What will you brew today?'")).parentRuntimeId)!;
    await apply("move See all into the header", { type: "moveWidget", widgetId: seeAllText.runtimeId, newParentWidgetId: header.runtimeId, targetIndex: header.children.length });
    assert.ok(indexIn(home, "Text('See all'") < read(home).indexOf("Search coffee"), "See all now sits in the header Column");
    const movedSeeAll = one(home, "Text", lineOf(home, "Text('See all'"));
    const headerNow = c.widgetRecords.find((r) => r.runtimeId === movedSeeAll.parentRuntimeId);
    assert.strictEqual(headerNow?.widgetType, "Column", "the running app shows See all inside the header Column");
    await settle(800);
    await shot("03d-home-moved");
    const titleRowNow = one(home, "Row", lineOf(home, "mainAxisAlignment: MainAxisAlignment.start", -1));
    await apply("move See all back", { type: "moveWidget", widgetId: movedSeeAll.runtimeId, newParentWidgetId: titleRowNow.runtimeId, targetIndex: titleRowNow.children.length });
    assert.ok(indexIn(home, "Text('See all'") > read(home).indexOf("Search coffee"), "See all is back in the title Row");
    assert.ok(indexIn(home, "Text('See all'") > read(home).indexOf("Text('Popular now'"), "See all is after the title again");

    // ---- 7d. Phase 7 S2: hug, per-corner radius, shadow, border, opacity, visibility.
    // The promo Container: the nearest `Container(` line above its `height: 140,` (argument order may change).
    const promoAt = () => {
      const lines = read(home).split(/\r?\n/);
      let i = lineOf(home, "height: 140,") - 1;
      while (i > 0 && !lines[i - 1].includes("Container(")) i--;
      return one(home, "Container", i);
    };
    const promoText = () => read(home).slice(read(home).lastIndexOf("Container(", read(home).indexOf("height: 140,")), read(home).indexOf("child: Column", read(home).indexOf("height: 140,")));
    await apply("hug width", { type: "setDimension", widgetId: promoAt().runtimeId, dimension: "width", value: "hug" });
    assert.ok(!promoText().includes("width:"), "promo width removed (hug)");
    await apply("hug back to fill", { type: "setDimension", widgetId: promoAt().runtimeId, dimension: "width", value: "infinity" });
    assert.ok(promoText().includes("width: double.infinity"), "promo back to Fill");
    await apply("per-corner radius", { type: "setRadius", widgetId: promoAt().runtimeId, value: { topLeft: 28, topRight: 28, bottomRight: 6, bottomLeft: 6 } });
    assert.ok(read(home).includes("BorderRadius.only(topLeft: Radius.circular(28), topRight: Radius.circular(28), bottomRight: Radius.circular(6), bottomLeft: Radius.circular(6))"), "per-corner radius in source");
    await apply("shadow", { type: "setShadow", widgetId: promoAt().runtimeId, value: { color: "#40000000", blur: 16, x: 0, y: 6, spread: 0 } });
    assert.ok(read(home).includes("boxShadow: [BoxShadow(color: Color(0x40000000), blurRadius: 16, offset: Offset(0, 6))]"), "shadow in source");
    const searchBox3 = one(home, "Container", lineOf(home, "height: 48,", -1));
    await apply("border", { type: "setBorder", widgetId: searchBox3.runtimeId, width: 1.5, color: "#FFD7CCC8" });
    assert.ok(read(home).includes("border: Border.all(color: Color(0xFFD7CCC8), width: 1.5)"), "border in source");
    await settle(800);
    await shot("03e-home-studio-look");
    const promoSub2 = one(home, "Text", lineOf(home, "Text('On every cold brew"));
    await apply("opacity", { type: "setOpacity", widgetId: promoSub2.runtimeId, value: 0.6 });
    assert.ok(indexIn(home, "Opacity(opacity: 0.6, child: Text('On every cold brew") >= 0, "Opacity wrapper in source");
    const seeAll2 = one(home, "Text", lineOf(home, "Text('See all'"));
    await apply("hide See all", { type: "setVisible", widgetId: seeAll2.runtimeId, visible: false });
    assert.ok(indexIn(home, "Visibility(visible: false, child: Text('See all'") >= 0, "Visibility wrapper in source");
    assert.strictEqual(all(home, "Text", lineOf(home, "Text('See all'")).length, 0, "the running app no longer builds See all");
    const hidden = one(home, "Visibility", lineOf(home, "Visibility(visible: false"));
    await apply("show See all", { type: "setVisible", widgetId: hidden.runtimeId, visible: true });
    assert.ok(!read(home).includes("Visibility("), "Visibility wrapper removed");

    await componentStudio();

    // ---- 7e.2 Phase 7 S6: insert a standard component, then a project component from another file (its import is added).
    const brewRoot = path.resolve(home, "..", "..", "..");
    const listed = await c.companionClient!.request("engine.components", { packageRoot: brewRoot, workspaceRoot: brewRoot });
    assert.ok(listed.ok, JSON.stringify(listed));
    log(`project components: ${listed.components.map((x) => `${x.className}${x.snippet ? "" : " (refused)"}`).join(", ")}`);
    const sectionHeader = listed.components.find((x) => x.className === "SectionHeader");
    assert.strictEqual(sectionHeader?.snippet, "const SectionHeader(title: 'Title')");
    assert.match(listed.components.find((x) => x.className === "DrinkCard")?.reason ?? "", /needs data from your app: `drink` \(Drink\)/, "DrinkCard needs a Drink, which has no placeholder");
    const headerForInsert = () => c.widgetRecords.find((r) => r.runtimeId === one(home, "Text", lineOf(home, "Text('What will you brew today?'")).parentRuntimeId)!;
    await c.handleWebviewMessage({ kind: "listComponents", runtimeId: headerForInsert().runtimeId });
    await until(() => c.messageTrace.some((t) => t.startsWith("→ projectComponents")), 30_000);
    const reply = c.messageTrace.filter((t) => t.startsWith("→ projectComponents")).pop()!;
    assert.ok(!reply.includes("error"), reply);
    const beforeInserts = read(home);
    const h1 = headerForInsert();
    await apply("insert FilledButton", { type: "insertWidget", parentWidgetId: h1.runtimeId, index: h1.children.length, template: "FilledButton" });
    assert.ok(indexIn(home, "FilledButton(onPressed: () {}, child: const Text('Button'))") >= 0, "FilledButton template in source");
    assert.ok(c.widgetRecords.some((r) => r.widgetType === "FilledButton" && samePath(r.source?.file ?? "", home)), "the running app shows the new button");
    const h2 = headerForInsert();
    await apply("insert SectionHeader", {
      type: "insertWidget",
      parentWidgetId: h2.runtimeId,
      index: h2.children.length,
      template: "component",
      className: "SectionHeader",
      libraryUri: sectionHeader.libraryUri,
    });
    assert.ok(read(home).includes("import '../widgets/section_header.dart';"), "import added next to drink_card.dart's");
    assert.ok(read(home).includes("const SectionHeader(title: 'Title')"), "component call in source");
    assert.ok(c.widgetRecords.some((r) => r.widgetType === "SectionHeader"), "the running app shows the SectionHeader");
    await settle(800);
    await shot("03e-home-inserted");
    // Undo both now: the import goes with its insert, and the cards are back where the later taps expect them.
    for (let i = 0; i < 2; i++) {
      const at = c.historyState.cursor;
      const refreshes = c.stats.refreshes;
      await c.handleWebviewMessage({ kind: "command", command: "undo" });
      await until(() => c.historyState.cursor === at - 1 && c.stats.refreshes > refreshes, 90_000);
    }
    assert.strictEqual(read(home), beforeInserts, "undoing the two inserts restores home_screen.dart byte for byte");
    await settle();
    // ---- 7f. Phase 7 S7: Create component from the promo banner, then make its title a parameter.
    const promoPreviews = file("screens/promo_banner.previews.dart");
    {
      assert.ok(!fs.existsSync(promoPreviews), "no promo previews file yet");
      /** A component operation: always previewed first (it writes more than one place), then applied as one history entry. */
      const applyComponent = async (what: string, op: ImplementedOperation, label: RegExp) => {
        const before = [...originals.keys()].map(read).join("\0");
        const cursor = c.historyState.cursor;
        const lastId = c.lastPreview?.id ?? 0;
        const t0 = Date.now();
        await c.handleWebviewMessage({ kind: "applyOperation", operation: op });
        await until(() => (c.lastPreview?.id ?? 0) > lastId || /→ (applied (?!ok)|error)/.test(c.messageTrace.at(-1) ?? ""), 60_000);
        const preview = c.lastPreview!;
        assert.ok(preview && preview.id > lastId, `${what}: previewed first, got ${c.messageTrace.at(-1)}`);
        assert.ok(preview.result.ok, `${what}: ${JSON.stringify(preview.result)}`);
        assert.ok(label.test(preview.label), `${what}: label ${preview.label}`);
        assert.strictEqual(c.historyState.cursor, cursor, `${what}: nothing applied before the preview is accepted`);
        assert.strictEqual([...originals.keys()].map(read).join("\0"), before, `${what}: no file changed by the preview`);
        const refreshes = c.stats.refreshes;
        await c.handleWebviewMessage({ kind: "applyPreview", previewId: preview.id });
        await until(() => c.historyState.cursor === cursor + 1 && c.stats.refreshes > refreshes, 90_000);
        await settle();
        timings.push(`${what}: ${Date.now() - t0} ms`);
        log(`${what} — ${c.historyState.labels[cursor]} — ${Date.now() - t0} ms`);
        return preview;
      };
      const promo = one(home, "Padding", lineOf(home, "// Promo banner.", 1));
      await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: promo.runtimeId });
      await applyComponent("create component PromoBanner", { type: "extractWidget", widgetId: promo.runtimeId, name: "PromoBanner" }, /^Create component PromoBanner from Padding$/);
      assert.ok(/\/\/ Promo banner\.\s*\n\s*PromoBanner\(\),/.test(read(home)), "the banner is now PromoBanner() in the screen");
      assert.ok(/class PromoBanner extends StatelessWidget \{/.test(read(home)), "PromoBanner class written");
      assert.ok(fs.existsSync(promoPreviews), "default preview written");
      log(`promo previews:\n${read(promoPreviews)}`);
      assert.ok(read(promoPreviews).includes("Widget promoBannerPreview() => PromoBanner();"), "preview builds PromoBanner");
      assert.ok(read(promoPreviews).includes("materialLight: brewTheme"), "preview uses the app theme");
      await until(() => all(home, "Text", lineOf(home, "Text('Buy one, get one free'")).length === 1, 30_000);
      await settle(800);
      await shot("07f-app-after-extract");

      const ts = Date.now();
      await c.handleWebviewMessage({ kind: "command", command: "openComponentCanvas" });
      const state = () => c.componentCanvas.state;
      await until(() => state().status === "error" || (state().status === "ready" && state().cells.some((x) => x.group === "PromoBanner" && !!x.pngBase64)), 420_000);
      assert.strictEqual(state().status, "ready", `component canvas: ${state().detail}`);
      log(`component canvas with PromoBanner in ${Date.now() - ts} ms: ${state().cells.map((x) => `${x.name} [${x.group}]`).join(" | ")}`);
      const promoCell = state().cells.find((x) => x.group === "PromoBanner")!;
      fs.writeFileSync(path.join(evidence, "07f-cell-promo-banner.png"), Buffer.from(promoCell.pngBase64!, "base64"));

      const cellTitle = one(home, "Text", lineOf(home, "Text('Buy one, get one free'"));
      await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: cellTitle.runtimeId });
      const preview = await applyComponent(
        "make the banner title a parameter",
        { type: "addComponentParameter", widgetId: cellTitle.runtimeId, argument: "text", name: "title" },
        /^Text text → parameter title · updates 1 place and 1 preview$/,
      );
      log(`parameter diff:\n${preview.result.ok ? preview.result.diff : ""}`);
      assert.ok(/required this\.title/.test(read(home)) && /final String title;/.test(read(home)), "title field and constructor parameter");
      assert.ok(/Text\(\s*title,/.test(read(home)), "the Text reads the parameter");
      assert.ok(read(home).includes("PromoBanner(title: 'Buy one, get one free')"), "the screen passes the old title");
      assert.ok(read(promoPreviews).includes("PromoBanner(title: 'Buy one, get one free')"), "the preview passes the old title");
      const cellsNow = () => `${state().status} ${state().detail ?? ""}: ${state().cells.map((x) => `${x.name} [${x.group}] #${x.frameId} ${x.pngBase64 ? "png" : "no png"}`).join(" | ")}`;
      log(`cells right after the parameter edit (PromoBanner was #${promoCell.frameId}): ${cellsNow()}`);
      await checkpoint("component-promo");
      await until(() => state().cells.some((x) => x.group === "PromoBanner" && x.frameId !== promoCell.frameId && !!x.pngBase64), 60_000).catch((e) => {
        log(`cells at timeout: ${cellsNow()}; previewer trace: ${c.messageTrace.slice(-6).join(" / ")}`);
        throw e;
      });
      fs.writeFileSync(path.join(evidence, "07f-cell-promo-banner-after.png"), Buffer.from(state().cells.find((x) => x.group === "PromoBanner")!.pngBase64!, "base64"));

      // S8: edit the new parameter's value in the PromoBanner cell. Only the preview changes, never the screen.
      {
        const homeBefore = read(home);
        const cell = state().cells.find((x) => x.group === "PromoBanner")!;
        const cursorA = c.historyState.cursor;
        const t0 = Date.now();
        await c.handleWebviewMessage({ kind: "selectWidget", runtimeId: cell.rootId });
        await c.handleWebviewMessage({
          kind: "applyOperation",
          operation: { type: "setPreviewArgument", widgetId: cell.rootId, name: "title", value: { kind: "string", value: "Two for one" } },
        });
        await until(() => c.historyState.cursor === cursorA + 1 || /→ (applied (?!ok)|error)/.test(c.messageTrace.at(-1) ?? ""), 90_000);
        assert.strictEqual(c.historyState.cursor, cursorA + 1, `preview argument applied: ${c.messageTrace.at(-1)}`);
        assert.ok(read(promoPreviews).includes("PromoBanner(title: 'Two for one')"), "the preview passes the new title");
        assert.strictEqual(read(home), homeBefore, "home_screen.dart is untouched by a preview argument");
        await until(() => state().cells.some((x) => x.group === "PromoBanner" && x.frameId !== cell.frameId && !!x.pngBase64), 60_000);
        timings.push(`preview argument: ${Date.now() - t0} ms`);
        log(`preview argument — ${c.historyState.labels[cursorA]} — ${Date.now() - t0} ms`);
        fs.writeFileSync(path.join(evidence, "07f-cell-promo-banner-argument.png"), Buffer.from(state().cells.find((x) => x.group === "PromoBanner")!.pngBase64!, "base64"));
      }

      // The running app looks the same: the banner title is still the old text.
      await c.handleWebviewMessage({ kind: "command", command: "closeComponentCanvas" });
      await until(() => c.componentCanvas.mode === "app" && !!c.widgetRecords.find((r) => r.widgetType === "PromoBanner"), 30_000);
      const appTitle = c.widgetRecords.find((r) => r.widgetType === "Text" && r.parentRuntimeId && r.source && samePath(r.source.file, home) && r.source.line === lineOf(home, "Text(title,"));
      assert.ok(appTitle, "the banner title in the running app");
      const p = await c.companionClient!.request("inspector.properties", { runtimeId: appTitle.runtimeId });
      const text = p.properties.map((q) => `${q.name}=${q.value}`).join("; ");
      log(`app banner title: ${text.slice(0, 200)}`);
      assert.ok(text.includes("Buy one, get one free"), `the app still shows the old title: ${text.slice(0, 200)}`);
      await settle(800);
      await shot("07f-app-after-parameter");
    }

    // ---- Opt-in tap check (FC_TAP_CHECK=N): open the product screen N times and go back, counting dropped taps.
    if (Number(process.env.FC_TAP_CHECK ?? 0) > 0) {
      const refreshTree = async () => {
        const n = c.stats.autoRefreshes + c.stats.refreshes;
        await c.handleWebviewMessage({ kind: "command", command: "refresh" });
        await until(() => c.stats.autoRefreshes + c.stats.refreshes > n, 20_000);
      };
      const onDetail = () => all(detail, "Text", lineOf(detail, "Text(d.name")).length > 0;
      let dropped = 0;
      const rounds = Number(process.env.FC_TAP_CHECK);
      for (let i = 0; i < rounds; i++) {
        await refreshTree();
        await tap(c.widgetRecords.find((r) => r.widgetType === "DrinkCard")!);
        await settle(1200);
        await refreshTree();
        if (!onDetail()) {
          dropped++;
          log(`[tap check] round ${i + 1}: tap dropped`);
          continue;
        }
        await c.companionClient!.request("inspector.tap", { x: 28, y: 28 });
        await settle(1200);
        await refreshTree();
        assert.ok(!onDetail(), `[tap check] round ${i + 1}: back to the home screen`);
      }
      log(`[tap check] ${dropped} of ${rounds} card taps dropped`);
    }

    // ---- 8. Into the product screen (navigation on the device), then a theme-driven value.
    const firstCard = c.widgetRecords.find((r) => r.widgetType === "DrinkCard")!;
    const refreshes = c.stats.autoRefreshes + c.stats.refreshes;
    log(`tapping DrinkCard ${firstCard.runtimeId}: rect ${JSON.stringify(c.lastLayout?.rects[firstCard.runtimeId]?.box)}, view ${JSON.stringify(c.lastLayout?.view)}, layout age ${c.lastLayout ? "set" : "none"}`);
    await tap(firstCard);
    await settle(1500);
    await shot("04-after-card-tap");
    await c.handleWebviewMessage({ kind: "command", command: "refresh" });
    await until(() => c.stats.autoRefreshes + c.stats.refreshes > refreshes, 20_000);
    await until(() => all(detail, "Text", lineOf(detail, "Text(d.name")).length === 1, 20_000);
    await shot("04-detail-before");
    const divider = one(detail, "Divider", lineOf(detail, "Divider(height: 32)"));
    await apply("divider height", { type: "setDimension", widgetId: divider.runtimeId, dimension: "height", value: 24 });
    assert.ok(read(detail).includes("Divider(height: 24)"), "divider height in source");
    const heroIcon = one(detail, "Icon", lineOf(detail, "Icon(Icons.local_cafe"));
    await apply("icon size", { type: "setDimension", widgetId: heroIcon.runtimeId, dimension: "width", value: 72 });
    assert.ok(read(detail).includes("Icon(Icons.local_cafe, size: 72"), "icon size in source");
    const name = one(detail, "Text", lineOf(detail, "Text(d.name"));
    await apply("product name font", { type: "setTextStyle", widgetId: name.runtimeId, fontSize: 28 });
    const hero = one(detail, "Container", lineOf(detail, "height: 220", -1));
    await apply("hero height", { type: "setSize", widgetId: hero.runtimeId, height: 180 });
    const cta = c.widgetRecords.find((r) => r.widgetType === "FilledButton" && samePath(r.source?.file ?? "", detail));
    log(`CTA FilledButton: ${cta ? `${cta.editKind}, ops ${cta.supportedOperations.join(", ") || "none"}` : "not in tree"}`);
    await checkpoint("detail-cta", cta?.runtimeId);
    // ---- S3: colour tokens. The CTA's background is BrewColors.caramel.
    assert.ok(cta && cta.supportedOperations.includes("setColor"), "CTA takes setColor");
    const tokenList = await c.companionClient!.request("engine.tokens", { file: detail });
    assert.ok(tokenList.ok, "tokens listed");
    log(`tokens: ${tokenList.tokens.map((t) => `${t.name}=${t.value}`).join(", ")}`);
    assert.ok(tokenList.tokens.some((t) => t.name === "BrewColors.espresso"), "BrewColors.espresso listed");
    // Editing caramel's value changes theme.dart only, after a preview saying how many places use it.
    {
      const before = read(detail);
      const cursor = c.historyState.cursor;
      const lastId = c.lastPreview?.id ?? 0;
      const t0 = Date.now();
      await c.handleWebviewMessage({ kind: "applyOperation", operation: { type: "setTokenValue", widgetId: cta.runtimeId, token: "BrewColors.caramel", value: "#FFB0602F" } });
      await until(() => (c.lastPreview?.id ?? 0) > lastId, 30_000);
      const preview = c.lastPreview!;
      assert.ok(preview.result.ok, `token value preview: ${JSON.stringify(preview.result)}`);
      assert.ok(/used in \d+ places?$/.test(preview.label), `label: ${preview.label}`);
      assert.strictEqual(read(theme), originals.get(theme), "nothing written before the preview is applied");
      const refreshes = c.stats.refreshes;
      await c.handleWebviewMessage({ kind: "applyPreview", previewId: preview.id });
      await until(() => c.historyState.cursor === cursor + 1 && c.stats.refreshes > refreshes, 90_000);
      await settle();
      assert.ok(read(theme).includes("Color(0xFFB0602F)"), "caramel value in theme.dart");
      assert.strictEqual(read(detail), before, "detail_screen.dart untouched");
      timings.push(`token value: ${Date.now() - t0} ms`);
      log(`token value — ${preview.label} — ${Date.now() - t0} ms`);
    }
    await shot("05a-caramel-edited");
    // Runtime ids change with each reload: look the CTA up again.
    const ctaNow = c.widgetRecords.find((r) => r.widgetType === "FilledButton" && samePath(r.source?.file ?? "", detail));
    assert.ok(ctaNow, "CTA after the token reload");
    await apply("CTA token", { type: "setColor", widgetId: ctaNow.runtimeId, property: "backgroundColor", token: "BrewColors.espresso" });
    assert.ok(read(detail).includes("backgroundColor: BrewColors.espresso"), "CTA background is the espresso token");
    await settle(800);
    await shot("05-detail-edited");

    // ---- 9. Preview before applying: a diff first, nothing written until Apply.
    const sizeTitle = one(detail, "Text", lineOf(detail, "Text('Size'"));
    const beforePreview = read(detail);
    await c.handleWebviewMessage({ kind: "previewOperation", operation: { type: "setTextStyle", widgetId: sizeTitle.runtimeId, fontSize: 18 } });
    await until(() => c.lastPreview?.label.includes("Text") === true, 30_000);
    const preview = c.lastPreview!;
    assert.ok(preview.result.ok, JSON.stringify(preview.result));
    assert.strictEqual(read(detail), beforePreview, "a preview writes nothing");
    log(`preview ${preview.id}: ${preview.label}, ${preview.result.ok ? preview.result.changedLines : 0} line(s)`);
    const cursor = c.historyState.cursor;
    await c.handleWebviewMessage({ kind: "applyPreview", previewId: preview.id });
    await until(() => c.historyState.cursor === cursor + 1, 90_000);
    assert.ok(read(detail).includes("Text('Size', style: TextStyle(fontSize: 18"), "the previewed diff was applied as shown");

    // ---- 10. Undo the whole session; every file is back byte for byte.
    const edits = c.historyState.cursor;
    log(`history: ${c.historyState.labels.join(" | ")}`);
    // First in one go, from the end to before the first edit and back: one reload each way.
    {
      const session = [...originals.keys()].map(read);
      const ids = (c as unknown as { history: { id: number }[] }).history.map((h) => h.id);
      for (const [what, entryId, side, cursor] of [["back", ids[0], "before", 0], ["forward", ids[edits - 1], "after", edits]] as const) {
        const tj = Date.now();
        await c.handleWebviewMessage({ kind: "historyJump", entryId, side });
        log(`jumped ${edits} steps ${what} in ${Date.now() - tj} ms`);
        timings.push(`jump of ${edits} steps ${what}: ${Date.now() - tj} ms`);
        assert.strictEqual(c.historyState.cursor, cursor, `jump ${what}`);
        const now = [...originals.keys()].map(read);
        assert.deepStrictEqual(now, side === "before" ? [...originals.values()] : session, `every file after the jump ${what}`);
        await settle(1500);
      }
    }
    const tu = Date.now();
    for (let i = 0; i < edits; i++) {
      const at = c.historyState.cursor;
      await c.handleWebviewMessage({ kind: "command", command: "undo" });
      await until(() => c.historyState.cursor === at - 1, 90_000);
    }
    log(`undid ${edits} edits in ${Date.now() - tu} ms`);
    for (const [f, text] of originals) assert.strictEqual(read(f), text, `${path.basename(f)} restored`);
    assert.ok(!fs.existsSync(promoPreviews), "undo removed the PromoBanner preview file");
    await settle(1500);
    await shot("06-after-undo");

    fs.writeFileSync(
      path.join(evidence, "brew_report.json"),
      JSON.stringify({ device, date: new Date().toISOString(), edits, timings, refusals: codes, history: c.historyState.labels }, null, 2),
    );
    log("Brew session passed");
  });
});
