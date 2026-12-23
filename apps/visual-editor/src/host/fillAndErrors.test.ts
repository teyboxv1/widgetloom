// @vitest-environment node
import { fileURLToPath } from "node:url";
import type { FillFacts, FillOption, FlexPlace } from "@widgetloom/protocol";
import { parseWebviewToHost } from "@widgetloom/protocol";
import { beforeAll, expect, it } from "vitest";

const load = (name: string) => import(/* @vite-ignore */ fileURLToPath(new URL(`../../../vscode-extension/src/${name}.ts`, import.meta.url)));
let fillOption: (f: (FillFacts | null)[], place: FlexPlace | undefined, axis: "width" | "height", type: string) => FillOption;
beforeAll(async () => void ({ fillOption } = await load("fill")));

const free: FillFacts = { width: true, height: true };
const inRow: FillFacts = { width: false, height: true, flexAxis: "width", flexBounded: true };
const inScroller: FillFacts = { ...inRow, flexBounded: false };
const row: FlexPlace = { parent: "Row", axis: "width" };

it.each<[string, (FillFacts | null)[], FlexPlace | undefined, "width" | "height", string | RegExp]>([
  ["outside a flex", [free], undefined, "width", "size"],
  ["along a Row with a limit", [inRow], row, "width", "expand"],
  ["across it", [inRow], row, "height", "size"],
  ["already in Expanded or Flexible", [{ ...inRow, width: true }], { ...row, inside: "Expanded", plain: true }, "width", "size"],
  ["a Row that scrolls sideways", [inScroller], row, "width", /no width limit here/],
  ["a height in a ListView", [{ width: true, height: false }], undefined, "height", /no height limit here/],
  ["built by a helper: the Row is elsewhere", [inRow], undefined, "width", /written in another part of the code/],
  ["another widget in between", [inRow], { ...row, through: "Opacity" }, "width", /Wrap the Opacity in Expanded/],
  ["the same widget in different places", [inRow, free], row, "width", /on screen in 2 places/],
  ["the same widget in like places", [inRow, inRow], row, "width", "expand"],
  ["no answer, in a Row", [null], row, "width", /didn't say how much room/],
  ["no answer, elsewhere", [null], undefined, "width", "size"],
  ["no answer, already in Expanded", [null], { ...row, inside: "Expanded", plain: true }, "width", "size"],
  ["a Flex whose direction is not written", [inRow], { parent: "Flex" }, "width", /direction of this Flex/],
])("Fill %s", (_, facts, place, axis, want) => {
  const o = fillOption(facts, place, axis, "Container");
  if (typeof want === "string") expect(o.how).toBe(want);
  else expect(o).toEqual({ how: "none", reason: expect.stringMatching(want) });
});

it("only the host can ask for an Expanded", () => {
  const operation = { type: "setDimension", widgetId: "a", dimension: "width", value: "infinity" };
  const parses = (o: object) => parseWebviewToHost({ kind: "applyOperation", operation: o }).ok;
  expect(parses(operation)).toBe(true);
  expect(parses({ ...operation, expand: true })).toBe(false);
});
