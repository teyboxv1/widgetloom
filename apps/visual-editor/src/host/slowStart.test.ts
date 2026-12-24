// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import { MAIN, rec, startHost, type Host } from "./hostHarness";

let started: Awaited<ReturnType<typeof startHost>>;
afterEach(() => started?.host.dispose());

type Inside = Host & { firstRefresh(): Promise<void>; savedFiles: Set<string>; connection: { mode: string; busy?: string; starting?: unknown } };
const inside = () => started.host as Inside;
const count = (method: string) => started.requests.filter((r) => r.method === method).length;
const column = rec({ runtimeId: "w", widgetType: "Column" });

it("an app that is slow to answer at the start is asked again, and says so", async () => {
  started = await startHost("Column()\n", [column], {});
  const answer = started.replies["inspector.tree"];
  let slow = 2;
  started.replies["inspector.tree"] = (p) => {
    if (slow-- > 0) throw new Error("the app did not answer within 30 s");
    return answer(p);
  };
  await inside().firstRefresh();
  const states = started.posted.flatMap((m) => (m.kind === "connection" ? [m.state] : []));
  expect(states[0]).toMatchObject({ mode: "launched", starting: { step: expect.stringContaining("slow to answer") } });
  expect(states.at(-1)).toEqual({ mode: "launched", deviceId: "chrome" });
  expect(started.last("widgetTree")).toBeTruthy();
});

it("an app that stops while it is asked again is not waited for", async () => {
  started = await startHost("Column()\n", [column], {});
  started.replies["inspector.tree"] = () => {
    throw new Error("the app did not answer within 30 s");
  };
  const waiting = inside().firstRefresh();
  const asked = count("inspector.tree");
  started.notify("session.exited", { exitCode: 0 });
  await expect(waiting).rejects.toThrow(/did not answer/);
  expect(count("inspector.tree")).toBeLessThanOrEqual(asked + 1);
  expect(inside().connection.mode).toBe("none");
});

it("Refresh reloads an app started here once after code was saved in the editor", async () => {
  started = await startHost("Column()\n", [column], {});
  const refresh = () => started.host.handleWebviewMessage({ kind: "command", command: "refresh" });
  await refresh();
  expect(count("session.hotReload")).toBe(0);
  inside().savedFiles.add(MAIN);
  await refresh();
  expect(count("session.hotReload")).toBe(1);
  await refresh();
  expect(count("session.hotReload")).toBe(1);
});

it("a reload that fails is tried again by the next Refresh", async () => {
  started = await startHost("Column()\n", [column], {});
  const reload = started.replies["session.hotReload"];
  started.replies["session.hotReload"] = () => {
    throw new Error("a syntax error");
  };
  inside().savedFiles.add(MAIN);
  await started.host.handleWebviewMessage({ kind: "command", command: "refresh" });
  expect(started.last("reloaded")).toMatchObject({ error: "a syntax error" });
  started.replies["session.hotReload"] = reload;
  await started.host.handleWebviewMessage({ kind: "command", command: "refresh" });
  expect(count("session.hotReload")).toBe(2);
  expect(inside().savedFiles.size).toBe(0);
});
