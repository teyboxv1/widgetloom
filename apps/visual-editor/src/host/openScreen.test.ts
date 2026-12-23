// @vitest-environment node
/** UX-005 through the extension host's real controller: what a click in the Screens list does to the app, and says. */
import type { HostToWebview, ProjectScreenInfo } from "@widgetloom/protocol";
import { parseWebviewToHost } from "@widgetloom/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN, rec, startHost } from "./hostHarness";
import { documents, shown, writes } from "./vscodeStub";

const at = (line: number) => ({ file: MAIN, line, column: 1 });
const tree = [
  rec({ runtimeId: "shell", widgetType: "HomeShell", children: ["home", "cart"], source: at(1) }),
  rec({ runtimeId: "home", widgetType: "HomeScreen", parentRuntimeId: "shell", source: at(2) }),
  rec({ runtimeId: "cart", widgetType: "CartScreen", parentRuntimeId: "shell", source: at(3) }),
];
type Screen = ProjectScreenInfo & { file: string };
const screenOf = (name: string, more: Partial<ProjectScreenInfo> = {}): Screen =>
  ({ id: `component:lib/main.dart#${name}`, name, file: MAIN, relPath: "lib/main.dart", line: 1, column: 1, reasons: ["tab"], ...more }) as Screen;
const screens = [
  screenOf("HomeScreen"),
  screenOf("CartScreen", { needs: ["cart"] }),
  screenOf("DetailScreen", { reasons: ["scaffold", "route"], needs: ["drink", "cart"], opensFrom: [{ widget: "HomeScreen", tap: "DrinkCard" }] }),
  screenOf("LoginScreen", { reasons: ["scaffold"] }),
];
const components = ["HomeShell", "DrinkCard", ...screens.map((s) => s.name)].map((name) => ({ ...screenOf(name), kind: "stateless", uses: 1 }));

const visible = { box: [0, 0, 400, 800], visible: [0, 0, 400, 800] };
const hidden = { ...visible, painted: false };

let h: Awaited<ReturnType<typeof startHost>>;
let rects: Record<string, unknown>;
/** Answer of `inspector.tabRoute`, and what a tap there does. */
let route: unknown;
let onTap: () => void;

async function click(name: string): Promise<{ showing: boolean; text: string } | undefined> {
  h.posted.length = h.requests.length = 0;
  let done = false;
  void h.host.handleWebviewMessage({ kind: "openScreen", symbolId: `component:lib/main.dart#${name}` }).then(() => (done = true));
  for (let i = 0; i < 1000 && !done; i++) await vi.advanceTimersByTimeAsync(20);
  expect(done).toBe(true);
  return h.last("screenOpened") as never;
}
const asked = (method: string) => h.requests.filter((r) => r.method === method);
const selected = () => h.posted.filter((m: HostToWebview) => m.kind === "selection").map((m) => (m as { runtimeId: string }).runtimeId);

beforeEach(async () => {
  vi.useFakeTimers();
  shown.length = 0;
  rects = { shell: visible, home: visible, cart: hidden };
  route = { x: 300, y: 780 };
  onTap = () => (rects = { shell: visible, home: hidden, cart: visible });
  h = await startHost("a\nb\nc\n", tree, {
    "inspector.rects": () => ({ rects, devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800, elapsedMs: 1, app: h?.app.state }),
    "inspector.tabRoute": () => route,
    "inspector.tap": () => (onTap(), null),
  });
  Object.assign(h.host, { symbols: { ok: true, packageName: "brew", screens, components, colors: [], colorSchemeRoles: [], fileCount: 1, elapsedMs: 1 } });
  h.app.state.frames = true;
});
afterEach(() => {
  h.host.dispose();
  vi.useRealTimers();
});

describe("a click in the Screens list", () => {
  it("taps the tab that belongs to the screen, checks that it shows, and selects it", async () => {
    expect(await click("CartScreen")).toMatchObject({ showing: true, text: "Now showing CartScreen." });
    expect(asked("inspector.tabRoute")[0].params).toMatchObject({ runtimeId: "cart", className: "CartScreen", own: expect.arrayContaining(["HomeShell", "DrinkCard"]) });
    expect(asked("inspector.tap").map((r) => r.params)).toEqual([{ x: 300, y: 780 }]);
    expect(selected()).toEqual(["cart"]);
    expect(shown).toHaveLength(1);
    // Nothing is written to get there.
    expect(writes).toHaveLength(0);
    expect(documents.size).toBe(1);
  });

  it("doesn't tap when the screen is already showing", async () => {
    expect(await click("HomeScreen")).toMatchObject({ showing: true, text: "HomeScreen is already showing." });
    expect(asked("inspector.tap")).toHaveLength(0);
    expect(selected()).toEqual(["home"]);
  });

  it("waits for a page that slides in", async () => {
    onTap = () => {
      rects = { shell: visible, home: visible, cart: { box: [0, 0, 400, 800], visible: [0, 0, 20, 800] } };
      setTimeout(() => (rects = { shell: visible, home: hidden, cart: visible }), 700);
    };
    expect(await click("CartScreen")).toMatchObject({ showing: true });
    expect((h.posted.filter((m) => m.kind === "layout").at(-1) as never as { rects: typeof rects }).rects.cart).toEqual(visible);
    expect(asked("inspector.tap")).toHaveLength(1);
  });

  it("says so when the tap did not bring it up, and selects nothing", async () => {
    onTap = () => {};
    const result = await click("CartScreen");
    expect(result).toMatchObject({ showing: false, text: "Tapped the tab for CartScreen, but the app did not show it. Press Shift+V to use the app and go to it there." });
    expect(selected()).toEqual([]);
  });

  it("explains how to reach a screen that needs data, without tapping", async () => {
    route = { why: "noTabs" };
    expect(await click("DetailScreen")).toMatchObject({
      showing: false,
      text: "DetailScreen needs a drink, so it can't open by itself. Press Shift+V to use the app, then tap a DrinkCard on HomeScreen.",
    });
    expect(asked("inspector.tap")).toHaveLength(0);
    expect(shown).toHaveLength(1);
    expect((await click("LoginScreen"))!.text).toContain("LoginScreen is not open in the app");
  });

  it("names the route that covers the tabs", async () => {
    const detail = rec({ runtimeId: "detail", widgetType: "DetailScreen", source: at(1) });
    h.replies["inspector.tree"] = () => ({ rootIds: ["shell", "detail"], records: [...tree, detail], elapsedMs: 1 });
    rects = { shell: hidden, home: hidden, cart: hidden, detail: visible };
    route = { why: "route" };
    expect((await click("CartScreen"))!.text).toBe("DetailScreen is open on top of CartScreen. Press Shift+V to use the app, go back in it, then click CartScreen here again.");
    expect(asked("inspector.tap")).toHaveLength(0);
  });

  it.each([
    ["overlay", /a dialog or a menu/],
    ["offscreen", /scrolled out of view/],
    ["disabled", /turned off the tab/],
    ["hidden", /hiding CartScreen/],
    ["unsure", /no tab for it that can be tapped safely/],
  ])("never taps on %s", async (why, text) => {
    route = { why };
    expect((await click("CartScreen"))!.text).toMatch(text);
    expect(asked("inspector.tap")).toHaveLength(0);
  });

  it("opens only the source without a running app, on the component canvas, or while the app draws nothing", async () => {
    const app = h.host as unknown as { canvasMode: string; runtime: unknown };
    app.canvasMode = "components";
    expect((await click("CartScreen"))!.text).toContain("choose Back to main canvas");
    app.canvasMode = "app";
    h.app.state.frames = false;
    expect((await click("CartScreen"))!.text).toContain("Bring its window to the front");
    h.app.state.frames = true;
    Object.assign(h.host, { connection: { mode: "launched", deviceId: "chrome", deviceSelect: true } });
    expect((await click("CartScreen"))!.text).toContain("Select on device is on");
    Object.assign(h.host, { connection: { mode: "none" } });
    expect((await click("CartScreen"))!.text).toBe("Opened the code of CartScreen. Start your app to see the screen itself.");
    expect(shown).toHaveLength(4);
    expect(h.requests).toHaveLength(0);
  });

  it("the last click wins", async () => {
    const taps: unknown[] = [];
    onTap = () => taps.push(1);
    const first = h.host.handleWebviewMessage({ kind: "openScreen", symbolId: screens[1].id });
    const second = h.host.handleWebviewMessage({ kind: "openScreen", symbolId: screens[0].id });
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all([first, second]);
    expect(taps).toHaveLength(0);
    expect(h.posted.filter((m) => m.kind === "screenOpened")).toMatchObject([{ symbolId: screens[0].id, showing: true }]);
  });

  it("leaves a widget selected that was clicked while the screen was opening", async () => {
    onTap = () => {
      rects = { shell: visible, home: hidden, cart: visible };
      void h.host.handleWebviewMessage({ kind: "selectWidget", runtimeId: "shell" });
    };
    expect(await click("CartScreen")).toMatchObject({ showing: true });
    expect(new Set(selected())).toEqual(new Set(["shell"]));
  });

  it("never taps while an undo is writing files", async () => {
    Object.assign(h.host, { historyRun: new Promise(() => {}) });
    expect((await click("CartScreen"))!.text).toContain("A change is still being applied");
    expect(asked("inspector.tap")).toHaveLength(0);
  });

  it("only takes an id from the index", async () => {
    expect(parseWebviewToHost({ kind: "openScreen", symbolId: "../x" }).ok).toBe(false);
    expect(parseWebviewToHost({ kind: "openScreen", symbolId: screens[0].id }).ok).toBe(true);
    await click("GoneScreen");
    expect(h.last("error")!.message).toContain("not in your code any more");
    expect(asked("inspector.tap")).toHaveLength(0);
  });
});
