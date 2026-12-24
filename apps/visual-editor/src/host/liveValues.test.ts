// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import { rec, startHost } from "./hostHarness";

let started: Awaited<ReturnType<typeof startHost>>;
afterEach(() => started?.host.dispose());

const value = (v: number) => ({ runtimeId: "w", kind: "opacity", value: v });
const send = (...values: unknown[]) => started.host.handleWebviewMessage({ kind: "liveValues", values });
const live = () => started.requests.filter((r) => r.method === "inspector.live").map((r) => (r.params as { values: { value: number }[] }).values.map((v) => v.value));

it("only the latest values go to an app that is still drawing the ones before", async () => {
  let release = () => {};
  const drawing = new Promise<void>((r) => (release = r));
  started = await startHost("Column()\n", [rec({ runtimeId: "w", widgetType: "Column" })], {
    "inspector.live": async (p: never) => {
      await drawing;
      return { shown: (p as { values: unknown[] }).values.length, elapsedMs: 1 };
    },
  });
  await send();
  expect(live(), "nothing was shown, so nothing goes back").toEqual([]);
  for (const v of [0.9, 0.8, 0.7]) await send(value(v));
  release();
  await expect.poll(live).toEqual([[0.9], [0.7]]);
  await send();
  await expect.poll(live).toEqual([[0.9], [0.7], []]);
});

it("values the app was too slow to answer for still go back", async () => {
  started = await startHost("Column()\n", [rec({ runtimeId: "w", widgetType: "Column" })], {
    "inspector.live": () => {
      throw new Error("no answer");
    },
  });
  await send(value(0.5));
  await expect.poll(live).toEqual([[0.5]]);
  await send();
  await expect.poll(live).toEqual([[0.5], []]);
});

it("Chrome's pictures replace screenshots during a change, and one sharp one follows", async () => {
  started = await startHost("Column()\n", [rec({ runtimeId: "w", widgetType: "Column" })], {});
  const shots = () => started.requests.filter((r) => r.method === "inspector.screenshot").length;
  const before = shots();
  started.notify("app.picture", { jpegBase64: "j", logicalWidth: 400, logicalHeight: 800 });
  started.notify("app.frame");
  expect(started.last("frame")).toMatchObject({ frame: { pngBase64: "j", jpeg: true, logicalWidth: 400 } });
  await new Promise((r) => setTimeout(r, 30));
  expect(shots()).toBe(before);
  started.notify("app.pictureEnd");
  await expect.poll(shots).toBe(before + 1);
  await expect.poll(() => (started.last("frame") as unknown as { frame: object }).frame).toMatchObject({ pngBase64: "x" });
});

it("while a change is written the picture stays, and bad values are refused", async () => {
  started = await startHost("Column()\n", [rec({ runtimeId: "w", widgetType: "Column" })], {});
  Object.assign(started.host, { applying: true });
  started.notify("app.picture", { jpegBase64: "j", logicalWidth: 1, logicalHeight: 1 });
  expect(started.last("frame")).toBeUndefined();
  for (const bad of [value(2), { ...value(1), kind: "size" }, { ...value(1), runtimeId: "a');x(" }]) await send(bad);
  expect(live()).toEqual([]);
});
