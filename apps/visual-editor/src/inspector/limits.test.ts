import { parseWebviewToHost } from "@widgetloom/protocol";
import { expect, it } from "vitest";
import { COUNT, LENGTH, NAME_LENGTH, POSITIVE, SIGNED, TEXT_LENGTH, TEXT_SCALE, argbOf, colorProblem, colorValue, cssColor, numberProblem, textProblem, type Limit } from "./limits";

const accepted = (operation: object) => parseWebviewToHost({ kind: "applyOperation", operation: { widgetId: "w", ...operation } }).ok;
const EDGES = { left: 0, top: 0, right: 0, bottom: 0 };
const SHADOW = { color: "#33000000", blur: 1, x: 0, y: 0, spread: 0 };
const TRY = ["-100001", "-100000", "-1", "-0.5", "0", "0.5", "1", "1.5", "10", "10.5", "1000", "1001", "100000", "100001"];

/** Every numeric field: what the panel lets through is exactly what the host takes. */
it.each<[string, Limit, (n: number) => object]>([
  ["gap", LENGTH, (value) => ({ type: "setSpacing", value })],
  ["padding", LENGTH, (left) => ({ type: "setPadding", value: { ...EDGES, left } })],
  ["margin", LENGTH, (left) => ({ type: "setMargin", value: { ...EDGES, left } })],
  ["width", LENGTH, (value) => ({ type: "setDimension", dimension: "width", value })],
  ["position", SIGNED, (left) => ({ type: "setPosition", left })],
  ["flex", COUNT, (flex) => ({ type: "setFlex", flex })],
  ["font size", POSITIVE, (fontSize) => ({ type: "setTextStyle", fontSize })],
  ["line height", POSITIVE, (lineHeight) => ({ type: "setTextStyle", lineHeight })],
  ["max lines", COUNT, (maxLines) => ({ type: "setTextLayout", maxLines })],
  ["shadow blur", LENGTH, (blur) => ({ type: "setShadow", value: { ...SHADOW, blur } })],
  ["shadow x", SIGNED, (x) => ({ type: "setShadow", value: { ...SHADOW, x } })],
  ["shadow spread", SIGNED, (spread) => ({ type: "setShadow", value: { ...SHADOW, spread } })],
  ["text scale", TEXT_SCALE, (textScaleFactor) => ({ type: "setPreviewOptions", textScaleFactor })],
  ["cell size", POSITIVE, (width) => ({ type: "setPreviewOptions", size: { width, height: 10 } })],
])("%s: the panel and the host agree on the limits", (_, limit, op) => {
  const results = TRY.map((t) => [t, accepted(op(Number(t)))]);
  expect(TRY.map((t) => [t, numberProblem(t, limit) === undefined])).toEqual(results);
  expect(results.some(([, ok]) => ok) && results.some(([, ok]) => !ok)).toBe(true);
});

it("names and texts have the host's limits", () => {
  const name = (n: number) => accepted({ type: "setPreviewOptions", name: "x".repeat(n) });
  expect([name(NAME_LENGTH), name(NAME_LENGTH + 1)]).toEqual([true, false]);
  const text = (n: number) => accepted({ type: "setText", value: "x".repeat(n) });
  expect([text(TEXT_LENGTH), text(TEXT_LENGTH + 1)]).toEqual([true, false]);
  expect([textProblem("x".repeat(TEXT_LENGTH)), textProblem("x".repeat(TEXT_LENGTH + 1))]).toEqual([undefined, "Use at most 10000 characters. This text has 10001."]);
});

it.each<[string, Limit, string]>([
  ["-5", LENGTH, "Use a number from 0."],
  ["", LENGTH, "Use a number from 0."],
  ["abc", LENGTH, "Use a number from 0."],
  ["0x10", LENGTH, "Use a number from 0."],
  ["Infinity", LENGTH, "Use a number from 0."],
  ["200000", LENGTH, "Use a number from 0 to 100000."],
  ["1,5", LENGTH, "Write decimals with a point, like 1.5."],
  ["0", POSITIVE, "Use a number above 0."],
  ["abc", SIGNED, "Use a number."],
  ["1.5", COUNT, "Use a whole number from 1 to 1000."],
  ["11", TEXT_SCALE, "Use a number above 0, up to 10."],
])("%j says %3$s", (text, limit, message) => expect(numberProblem(text, limit)).toBe(message));

it("colours", () => {
  for (const good of ["#C67C4E", "#80c67c4e", "C67C4E", "80C67c4e", " #c67c4e "]) {
    expect(colorProblem(good)).toBeUndefined();
    // Whatever the field takes is sent in the one form the host takes.
    expect(accepted({ type: "setColor", property: "color", value: colorValue(good) })).toBe(true);
    expect(accepted({ type: "setTokenValue", token: "Brew.caramel", value: argbOf(good) })).toBe(true);
  }
  expect([colorValue("c67c4e"), argbOf("c67c4e"), argbOf("#80c67c4e")]).toEqual(["#C67C4E", "#FFC67C4E", "#80C67C4E"]);
  // Dart writes how solid it is first, CSS last.
  expect(cssColor("#80C67C4E")).toBe("#C67C4E80");
  for (const bad of ["", "#C67C4", "##C67C4E", "#12345", "#GGGGGG", "red"]) expect(colorProblem(bad)).toMatch(/^Use a colour like #C67C4E/);
});
