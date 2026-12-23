import { describe, expect, it } from "vitest";
import { canvasHint, type HintInput } from "./hints";

const base: HintInput = { tool: "select", spacePan: false, hasWidgets: true, clipped: false, hasHandles: false };
const padding = { widgetType: "Padding", editable: true, editKind: "editable" as const };

describe("canvas hints", () => {
  it("tool modes come first", () => {
    expect(canvasHint({ ...base, tool: "interact", selected: padding })?.text).toBe("Tap to use your app. Press V to edit.");
    expect(canvasHint({ ...base, tool: "pan" })?.text).toMatch(/^Drag to pan/);
    expect(canvasHint({ ...base, spacePan: true, selected: padding })?.text).toMatch(/^Drag to pan/);
  });

  it("nothing to say before the tree arrives; otherwise how to select", () => {
    expect(canvasHint({ ...base, hasWidgets: false })).toBeUndefined();
    expect(canvasHint(base)?.text).toMatch(/^Click a widget/);
  });

  it("6A: a shared widget says an edit changes all copies; a custom or unsupported one says why it can't be changed", () => {
    expect(canvasHint({ ...base, selected: { widgetType: "Card", editable: true, editKind: "repeated", repeatCount: 12 } })?.text).toMatch(
      /^One place in the code builds these 12 Card widgets .* changes all of them and shows its code first/,
    );
    expect(canvasHint({ ...base, selected: { widgetType: "ProfileTile", editable: false, editKind: "custom" } })?.text).toContain("your own widget");
    expect(
      canvasHint({ ...base, selected: { widgetType: "Icon", editable: false, editKind: "unsupported", unsupportedReason: "built by a package" } })?.text,
    ).toBe("built by a package");
  });

  it("a clipped editable widget says why the handles are missing", () => {
    expect(canvasHint({ ...base, selected: padding, clipped: true })).toEqual({
      text: "Part of this widget is cut off · scroll it fully into view in the app to use the handles",
      tone: "warning",
    });
    expect(canvasHint({ ...base, selected: padding, hasHandles: true })).toBeUndefined();
    expect(canvasHint({ ...base, selected: padding })).toBeUndefined();
  });
});
