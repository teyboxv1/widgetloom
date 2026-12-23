import type { WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";
import { widgetMenu, type MenuContext } from "../context-menu/actions";
import { inspectorNotes, sectionsFor } from "./sectionRegistry";

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
  ...r,
});

const column = rec({ runtimeId: "col", widgetType: "Column", children: ["a", "b"], supportedOperations: ["reorderChild", "insertWidget"] });

describe("inspector sections", () => {
  it("shows only the operations the engine lists for that widget", () => {
    const padding = rec({ runtimeId: "a", widgetType: "Padding", parentRuntimeId: "col", supportedOperations: ["setPadding", "deleteWidget", "wrapWidget"] });
    expect(sectionsFor(padding, column)).toEqual(["options", "spacing", "arrange", "structure"]);
    const faded = rec({ runtimeId: "o", widgetType: "Opacity", supportedOperations: ["setOpacity"] });
    expect(sectionsFor(faded)).toEqual(["look", "structure"]);
    const text = rec({ runtimeId: "t", widgetType: "Text", supportedOperations: ["setTextStyle", "setColor", "deleteWidget"] });
    expect(sectionsFor(text)).toEqual(["typography", "appearance", "structure"]);
    const editableText = rec({ runtimeId: "t2", widgetType: "Text", supportedOperations: ["setText", "setTextStyle", "setColor", "deleteWidget"] });
    expect(sectionsFor(editableText)).toEqual(["content", "typography", "appearance", "structure"]);
    const icon = rec({ runtimeId: "i", widgetType: "Icon", supportedOperations: ["setIcon", "setDimension", "setColor", "deleteWidget"] });
    expect(sectionsFor(icon)).toEqual(["icon", "appearance", "structure"]);
    const clip = rec({ runtimeId: "c", widgetType: "ClipRRect", supportedOperations: ["setRadius", "deleteWidget"] });
    expect(sectionsFor(clip)).toEqual(["corners", "structure"]);
    const fullText = rec({ runtimeId: "t3", widgetType: "Text", supportedOperations: ["setText", "setTextStyle", "setTextLayout", "setColor"] });
    expect(sectionsFor(fullText)).toEqual(["content", "typography", "textLayout", "appearance", "structure"]);
    const tile = rec({ runtimeId: "lt", widgetType: "ListTile", supportedOperations: ["setPadding", "deleteWidget"] });
    expect(sectionsFor(tile)).toEqual(["spacing", "structure"]);
    const positioned = rec({ runtimeId: "p", widgetType: "Positioned", supportedOperations: ["setPosition", "deleteWidget"] });
    expect(sectionsFor(positioned)).toEqual(["position", "structure"]);
    const row = rec({ runtimeId: "r", widgetType: "Row", supportedOperations: ["setAlignment", "insertWidget", "reorderChild"] });
    expect(sectionsFor(row)).toEqual(["alignment", "structure"]);
    expect(sectionsFor(rec({ runtimeId: "e", widgetType: "Expanded", supportedOperations: ["deleteWidget", "unwrapWidget"] }))).not.toContain("position");
    expect(inspectorNotes(rec({ runtimeId: "c", widgetType: "Center", supportedOperations: ["deleteWidget"] }))[0]).toMatch(/wrap the widget inside it in an Align/);
  });

  it("5E.4 sections follow their operations", () => {
    const ops = (...o: string[]) => o;
    expect(sectionsFor(rec({ runtimeId: "e", widgetType: "Expanded", supportedOperations: ops("setFlex", "deleteWidget") }))).toEqual(["flex", "structure"]);
    expect(sectionsFor(rec({ runtimeId: "r", widgetType: "Row", supportedOperations: ops("setAlignment", "setSpacing") }))).toEqual(["alignment", "structure"]);
    expect(sectionsFor(rec({ runtimeId: "a", widgetType: "Align", supportedOperations: ops("setAlignment2D") }))).toEqual(["align2d", "structure"]);
    expect(sectionsFor(rec({ runtimeId: "c", widgetType: "Container", supportedOperations: ops("setSize", "setDimension", "setPadding", "setMargin", "setAlignment2D", "setColor") }))).toEqual([
      "size", "align2d", "spacing", "appearance", "structure",
    ]);
    expect(inspectorNotes(rec({ runtimeId: "e", widgetType: "Expanded", supportedOperations: ops("setFlex") }))).toEqual([]);
  });

  it("uses the same reason as the context menu, and still allows the parent to reorder", () => {
    const card = rec({
      runtimeId: "a",
      widgetType: "DrinkCard",
      parentRuntimeId: "col",
      editable: false,
      editKind: "custom",
    });
    expect(sectionsFor(card, column)).toEqual(["arrange"]);
    expect(inspectorNotes(card)[0]).toMatch(/Choose Edit/);
    const menu = widgetMenu({
      record: card,
      records: { col: column, a: card },
      busy: false,
      history: { entries: [], cursor: 0 },
      select: () => {},
      reveal: () => {},
      apply: () => {},
      command: () => {},
    } satisfies MenuContext);
    const item = (id: string) => {
      const found = menu.find((e) => "id" in e && e.id === id);
      if (!found || !("id" in found)) throw new Error(id);
      return found;
    };
    expect(item("delete").disabled).toMatch(/Choose Edit/);
    expect(item("later").disabled).toBeUndefined();
  });

  it("6A: a shared (repeated) widget gets the same sections as a single one", () => {
    const card = rec({ runtimeId: "a", widgetType: "Padding", parentRuntimeId: "col", editKind: "repeated", repeatCount: 3, supportedOperations: ["setPadding", "deleteWidget"] });
    expect(sectionsFor(card, column)).toContain("spacing");
    expect(inspectorNotes(card).join(" ")).toBe("");
  });
});
