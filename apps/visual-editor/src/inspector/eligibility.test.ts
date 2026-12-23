import { describe, expect, it } from "vitest";
import type { SourceInfo } from "./eligibility";
import { canvasMove, canvasPadding, canvasPositionedResize, canvasResize } from "./eligibility";

const base = {
  seq: 1,
  runtimeId: "pad",
  ok: true as const,
  file: "a.dart",
  sourceSha256: "abc",
  elapsedMs: 4,
  status: "resolved" as const,
  target: {
    widgetType: "Padding",
    libraryUri: "package:flutter/widgets.dart",
    offset: 1,
    end: 20,
    line: 3,
    column: 5,
    constContext: false,
  },
  operations: ["setPadding"],
  unavailable: [],
};

const literal: SourceInfo = {
  ...base,
  properties: [{ name: "padding", state: "literal", present: true, edges: { left: 12, top: 12, right: 12, bottom: 12 }, directional: false, editableBy: "setPadding" }],
};

const directional: SourceInfo = {
  ...base,
  properties: [{ name: "padding", state: "literal", present: true, edges: { left: 8, top: 2, right: 4, bottom: 1 }, directional: true, editableBy: "setPadding" }],
};

describe("canvas eligibility from source inspection", () => {
  it("hides handles until inspection resolves, including a runtime-looking value", () => {
    expect(canvasPadding("idle", undefined, "pad", "ltr")).toBe("hide");
    expect(canvasPadding("loading", undefined, "pad", "ltr")).toBe("hide");
    expect(canvasPadding("stale", literal, "pad", "ltr")).toBe("hide");
    expect(canvasPadding("failed", undefined, "pad", "ltr")).toBe("hide");
    expect(canvasPadding("resolved", literal, "pad", "ltr")).toEqual({
      edges: { left: 12, top: 12, right: 12, bottom: 12 },
      directional: false,
    });
  });

  it("drags directional padding only when this widget's direction is known", () => {
    expect(canvasPadding("resolved", directional, "pad", "ltr")).toMatchObject({ directional: true, edges: { left: 8, right: 4 } });
    expect(canvasPadding("resolved", directional, "pad", "rtl")).toMatchObject({ directional: true, edges: { left: 8, right: 4 } });
    expect(canvasPadding("resolved", directional, "pad", "unavailable")).toBe("hide");
    expect(canvasPadding("resolved", directional, "pad", undefined)).toBe("hide");
  });

  it("hides a variable and a blocked resize", () => {
    const variable: SourceInfo = { ...base, properties: [{ name: "padding", state: "variable", present: true, text: "pagePadding" }] };
    expect(canvasPadding("resolved", variable, "pad", "ltr")).toBe("hide");
    const positioned: SourceInfo = {
      ...base,
      runtimeId: "pos",
      properties: [
        { name: "left", state: "variable", present: true, text: "x" },
        { name: "top", state: "literal", present: true, number: 0, editableBy: "setPosition" },
      ],
    };
    expect(canvasMove("resolved", positioned, "pos")).toBe(false);
    expect(canvasMove("loading", positioned, "pos")).toBe(false);
    const blocked: SourceInfo = {
      ...base,
      runtimeId: "box",
      properties: [],
      unavailable: [{ operation: "setDimension", reason: "SizedBox.expand is not editable" }],
    };
    expect(canvasResize("resolved", blocked, "box")).toEqual({ width: false, height: false });
    expect(canvasResize("resolved", { ...blocked, unavailable: [{ operation: "setSize", reason: "named" }] }, "box")).toEqual({ width: false, height: false });
    expect(canvasResize("loading", undefined, "box")).toEqual({ width: false, height: false });
  });

  it("resize is decided per axis", () => {
    const box = (height: Extract<SourceInfo, { ok: true }>["properties"][number]): SourceInfo => ({
      ...base,
      runtimeId: "box",
      properties: [{ name: "width", state: "literal", present: true, number: 64, editableBy: "setDimension" }, height],
    });
    // A variable height hides only the height handle (and the corner).
    expect(canvasResize("resolved", box({ name: "height", state: "variable", present: true, text: "side" }), "box")).toEqual({ width: true, height: false });
    // An absent height can be inserted by a drag.
    expect(canvasResize("resolved", box({ name: "height", state: "absent", present: false }), "box")).toEqual({ width: true, height: true });
    expect(canvasResize("resolved", box({ name: "height", state: "expression", present: true, text: "a + b" }), "box")).toEqual({ width: true, height: false });
  });

  it("Positioned resize needs literal arguments and an offset on the axis", () => {
    type Prop = Extract<SourceInfo, { ok: true }>["properties"][number];
    const lit = (name: string, number: number): Prop => ({ name, state: "literal", present: true, number, editableBy: "setPosition" });
    const pos = (...properties: Prop[]): Extract<SourceInfo, { ok: true }> => ({ ...base, runtimeId: "pos", properties });
    expect(canvasPositionedResize("resolved", pos(lit("left", 16), lit("top", 8)), "pos")).toEqual({ width: true, height: true, values: { left: 16, top: 8 } });
    // No vertical offset: the Stack's alignment places it, so height stays off.
    expect(canvasPositionedResize("resolved", pos(lit("left", 0)), "pos")).toMatchObject({ width: true, height: false });
    // A variable on an axis turns only that axis off.
    expect(
      canvasPositionedResize("resolved", pos(lit("left", 0), lit("top", 0), { name: "height", state: "variable", present: true, text: "h" }), "pos"),
    ).toMatchObject({ width: true, height: false });
    expect(canvasPositionedResize("loading", pos(lit("left", 0)), "pos")).toMatchObject({ width: false, height: false });
    expect(
      canvasPositionedResize("resolved", { ...pos(lit("left", 0)), unavailable: [{ operation: "setPosition", reason: "named" }] }, "pos"),
    ).toMatchObject({ width: false, height: false });
  });
});

