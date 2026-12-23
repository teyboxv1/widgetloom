import { describe, expect, it } from "vitest";
import { classifyProperty, parseSpacing } from "./values";

describe("spacing values", () => {
  it("reads EdgeInsets literals without treating directional as physical left/right", () => {
    expect(parseSpacing("EdgeInsets.all(12.0)")).toEqual({ directional: false, edges: { left: 12, top: 12, right: 12, bottom: 12 } });
    expect(parseSpacing("EdgeInsets.zero")).toEqual({ directional: false, edges: { left: 0, top: 0, right: 0, bottom: 0 } });
    expect(parseSpacing("EdgeInsets(1.0, 2.0, 3.0, 4.0)")).toEqual({ directional: false, edges: { left: 1, top: 2, right: 3, bottom: 4 } });
    expect(parseSpacing("EdgeInsets.only(left: 4.0, top: 1.0)")?.edges).toEqual({ left: 4, top: 1, right: 0, bottom: 0 });
    expect(parseSpacing("EdgeInsets.symmetric(horizontal: 8.0, vertical: 2.0)")?.edges).toEqual({ left: 8, top: 2, right: 8, bottom: 2 });
  });

  it("keeps EdgeInsetsDirectional as start and end", () => {
    const all = parseSpacing("EdgeInsetsDirectional.all(8.0)");
    expect(all).toMatchObject({ directional: true, edges: { left: 8, right: 8 } });
    const only = parseSpacing("EdgeInsetsDirectional.only(start: 4.0, bottom: 2.0)");
    expect(only).toEqual({ directional: true, edges: { left: 4, top: 0, right: 0, bottom: 2 } });
    expect(parseSpacing("EdgeInsetsDirectional(1.0, 2.0, 3.0, 4.0)")?.edges).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
  });

  it("does not parse expressions, themes or variables", () => {
    for (const text of ["AppSpacing.page", "padding", "Theme.of(context).padding", "EdgeInsets.only(left: gap)"]) {
      expect(parseSpacing(text)).toBeUndefined();
    }
  });
});

describe("property classification", () => {
  it("marks parsed app values, defaults, themes and everything else", () => {
    expect(classifyProperty("padding", "EdgeInsets.all(12.0)")).toMatchObject({ kind: "literal", editable: true });
    expect(classifyProperty("padding", "EdgeInsetsDirectional.all(8.0)")).toMatchObject({ kind: "directional", editable: true });
    expect(classifyProperty("width", "64.0", true)).toMatchObject({ kind: "default", editable: true, isDefault: true });
    expect(classifyProperty("padding", "Theme.of(context).cardTheme.margin")).toMatchObject({ kind: "theme", editable: false });
    expect(classifyProperty("padding", "AppSpacing.page")).toMatchObject({ kind: "expression", editable: false });
    expect(classifyProperty("color", undefined)).toMatchObject({ kind: "absent", editable: false });
    expect(classifyProperty("flex", "2")).toMatchObject({ kind: "expression", editable: false });
  });
});
