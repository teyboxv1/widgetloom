import type { WidgetRecord } from "@widgetloom/protocol";
import { describe, expect, it, vi } from "vitest";
import { widgetMenu, type MenuContext, type MenuEntry, type MenuItem } from "./actions";

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
  ...r,
});

function ctx(records: WidgetRecord[], id: string, over: Partial<MenuContext> = {}): MenuContext {
  const map = Object.fromEntries(records.map((r) => [r.runtimeId, r]));
  return {
    record: map[id],
    records: map,
    busy: false,
    history: { entries: [], cursor: 0 },
    select: vi.fn(),
    reveal: vi.fn(),
    apply: vi.fn(),
    command: vi.fn(),
    ...over,
  };
}
const item = (entries: MenuEntry[], id: string) => entries.find((e): e is MenuItem => "id" in e && e.id === id);

const column = rec({ runtimeId: "col", widgetType: "Column", children: ["a", "b"], supportedOperations: ["reorderChild", "insertWidget"] });
const a = rec({ runtimeId: "a", widgetType: "Padding", parentRuntimeId: "col", supportedOperations: ["deleteWidget", "wrapWidget", "unwrapWidget"] });
const b = rec({ runtimeId: "b", widgetType: "Text", parentRuntimeId: "col" });

describe("widget context menu", () => {
  it("says the source is still being checked and still allows delete", () => {
    const menu = widgetMenu(ctx([column, a, b], "a", { sourcePhase: "loading" }));
    expect(item(menu, "source-phase")?.disabled).toMatch(/^The code is being read\. You can still move/);
    expect(item(menu, "delete")?.disabled).toBeUndefined();
    const ready = widgetMenu(ctx([column, a, b], "a", { sourcePhase: "resolved" }));
    expect(item(ready, "source-phase")).toBeUndefined();
  });

  it("enables exactly what the engine supports and runs the matching operation", () => {
    const c = ctx([column, a, b], "a");
    const menu = widgetMenu(c);
    expect(item(menu, "delete")?.disabled).toBeUndefined();
    item(menu, "delete")!.run!();
    expect(c.apply).toHaveBeenCalledWith({ type: "deleteWidget", widgetId: "a" });
    expect(item(menu, "earlier")?.disabled).toBe("Already first");
    item(menu, "later")!.run!();
    expect(c.apply).toHaveBeenCalledWith({ type: "reorderChild", parentWidgetId: "col", widgetId: "a", targetIndex: 1, anchor: { side: "after", widgetId: "b" } });
    const insertBefore = item(menu, "insertBefore")!.children!;
    (insertBefore[0] as MenuItem).run!();
    expect(c.apply).toHaveBeenCalledWith({ type: "insertWidget", parentWidgetId: "col", index: 0, anchor: { side: "before", widgetId: "a" }, template: "Text" });
    expect(item(menu, "insertInside")).toBeUndefined();
  });

  it("explains what is unavailable", () => {
    const menu = widgetMenu(ctx([column, a, b], "b"));
    expect(item(menu, "delete")?.disabled).toBe("This can't be done with a Text. Change it in the code.");
    expect(item(menu, "child")?.disabled).toBe("There is nothing inside this widget.");
    const root = widgetMenu(ctx([column, a, b], "col"));
    expect(item(root, "parent")?.disabled).toBe("This is the outermost widget. Select one inside it.");
    expect(item(root, "insertAfter")?.disabled).toBe("This is the outermost widget, so nothing can go next to it. Insert inside it instead.");
  });

  it("6A: a shared (repeated) widget is editable like any other; a custom one says where to edit it", () => {
    const repeated = rec({ runtimeId: "a", widgetType: "Card", parentRuntimeId: "col", editable: true, editKind: "repeated", repeatCount: 3, supportedOperations: ["deleteWidget"] });
    const menu = widgetMenu(ctx([column, repeated, b], "a"));
    expect(item(menu, "delete")?.disabled).toBeUndefined();
    expect(item(menu, "later")?.disabled).toBeUndefined();
    const custom = rec({ runtimeId: "a", widgetType: "DrinkCard", parentRuntimeId: "col", editable: false, editKind: "custom" });
    const own = widgetMenu(ctx([column, custom, b], "a"));
    expect(item(own, "delete")?.disabled).toMatch(/Choose Edit DrinkCard/);
    expect(item(own, "insertAfter")?.disabled).toMatch(/Choose Edit DrinkCard/);
    expect(item(own, "later")?.disabled).toBeUndefined();
  });

  it("nothing can be changed while an edit is in flight", () => {
    const menu = widgetMenu(ctx([column, a, b], "a", { busy: true, history: { entries: [{ id: 1, label: "Padding → 8", file: "main.dart", line: 3, changedLines: 1 }], cursor: 1 } }));
    for (const id of ["delete", "later", "wrap", "undo"]) expect(item(menu, id)?.disabled).toBe("Wait for the current change to finish");
    expect(item(menu, "source")?.disabled).toBeUndefined();
    expect(item(menu, "undo")?.label).toBe("Undo Padding → 8");
  });

  it("Stack children are layered, so reordering reads as forward / backward", () => {
    const stack = { ...column, widgetType: "Stack" };
    const menu = widgetMenu(ctx([stack, a, b], "b"));
    expect(item(menu, "later")).toMatchObject({ label: "Bring Forward", disabled: "Already in front" });
    expect(item(menu, "earlier")?.label).toBe("Send Backward");
  });

  it("5F: Insert… opens the palette, and the submenus show the engine's placement reasons", () => {
    const palette = vi.fn();
    const stack = rec({ runtimeId: "st", widgetType: "Stack", children: ["a"], supportedOperations: ["insertWidget"] });
    const inStack = { ...a, parentRuntimeId: "st" };
    const menu = widgetMenu(ctx([stack, inStack], "a", { palette }));
    item(menu, "insertPalette")?.run?.();
    expect(palette).toHaveBeenCalled();
    expect(item(item(menu, "insertAfter")!.children!, "insert-Spacer")?.disabled).toMatch(/not in a Stack/);
    expect(item(item(menu, "wrap")!.children!, "wrap-Expanded")?.disabled).toMatch(/Wrap this widget in a Row or Column first/);
    expect(item(item(menu, "wrap")!.children!, "wrap-Positioned")?.disabled).toBeUndefined();
    const noImport = widgetMenu(ctx([stack, inStack], "a", { palette, materialImport: false }));
    expect(item(item(noImport, "insertBefore")!.children!, "insert-Text")?.disabled).toMatch(/material\.dart/);
    expect(item(widgetMenu(ctx([column, a, b], "a")), "insertPalette")).toBeUndefined();
  });
});

