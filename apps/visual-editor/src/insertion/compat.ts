import type { ChildAnchor, InsertKind, ProjectComponent, WidgetRecord, WrapKind } from "@widgetloom/protocol";
import { readOnlyReason } from "../context-menu/actions";
import { blockNote, placeIndex, placesOf, unknownReason, type FileLists } from "./positions";

/**
 * The engine's placement rules (`structure.dart` `_checkWrapContext`,
 * `_checkInsertTemplate`), checked early so an option the engine would refuse
 * is shown disabled with the same reason instead of failing after Apply.
 * The engine still decides: it reads the source ancestor, and these read the
 * running tree's parent, which is the same widget in ordinary code.
 */
const flexParents = new Set(["Row", "Column", "Flex"]);
const stackParents = new Set(["Stack"]);

export type InsertPosition = "before" | "after" | "inside";

export interface InsertTarget {
  /** The widget whose `children:` list gets the new entry. */
  parent: WidgetRecord;
  /** Position to show; what one `for` makes counts as one. */
  index: number;
  /** Positions in the parent now. */
  count: number;
  /** Where it goes, by the widget next to it. */
  anchor: ChildAnchor;
  /** Said when the place is next to a whole block, not only this widget. */
  note?: string;
}

/**
 * Where [position] inserts relative to [record], or why it can't. [known] is
 * the source's `children:` lists; without them only the running tree is used.
 */
export function insertTarget(
  record: WidgetRecord,
  records: Record<string, WidgetRecord>,
  position: InsertPosition,
  known?: FileLists,
): { target: InsertTarget; reason?: undefined } | { target?: undefined; reason: string } {
  const readOnly = readOnlyReason(record);
  if (position === "inside") {
    if (readOnly) return { reason: readOnly };
    if (!record.supportedOperations.includes("insertWidget")) return { reason: `A ${record.widgetType} doesn't hold a list of widgets. Insert before or after it, or wrap it in a Row or Column.` };
    const p = placesOf(record, records, known);
    if (p.reason) return { reason: p.reason };
    return { target: { parent: record, index: p.total, count: p.total, anchor: { side: "end" } } };
  }
  const parent = record.parentRuntimeId ? records[record.parentRuntimeId] : undefined;
  if (!parent) return { reason: "This is the outermost widget, so nothing can go next to it. Insert inside it instead." };
  // Inserting next to an inspect-only widget would edit code shared by its other instances.
  if (readOnly) return { reason: readOnly };
  if (!parent.supportedOperations.includes("insertWidget")) return { reason: `The ${parent.widgetType} around it has no list to add to. Wrap this ${record.widgetType} in a Row or Column first.` };
  const p = placesOf(parent, records, known);
  if (p.reason) return { reason: p.reason };
  const place = p.places[placeIndex(p, record.runtimeId)];
  if (!place) return { reason: "The widget on screen no longer matches the code. Press Refresh, then try again." };
  if (place.unknown) return { reason: unknownReason(record, parent) };
  return {
    target: {
      parent,
      index: position === "before" ? place.rank : place.rank + 1,
      count: p.total,
      anchor: { side: position, widgetId: record.runtimeId },
      note: blockNote(place, record.widgetType, position),
    },
  };
}

/** Templates that belong in a Scaffold slot (`insert_templates.dart` `slot`). */
export const scaffoldSlots: Partial<Record<InsertKind, string>> = {
  FloatingActionButton: "floatingActionButton",
  NavigationBar: "bottomNavigationBar",
};

/** Templates that need a bounded width (`needsWidth`): Expanded in a Row, refused in a Flex. */
const needsWidth = new Set<InsertKind>(["TextField", "ListTile", "ExpansionTile", "TabBar"]);

const article = (template: InsertKind) => (template === "TabBar" ? "Tabs" : `A ${template}`);

const scaffoldOnly = "A Scaffold only takes a FloatingActionButton or a NavigationBar here. Select a Column or another widget inside it, then insert there.";

/**
 * Why [template] can't go into [parent], or undefined.
 * [materialImport] is the engine's reading of the parent's file; undefined
 * when it is not known (older companion, another file), and then not checked.
 * Not mirrored (the engine still refuses): a const children list for
 * templates with callbacks, a horizontal ListView, a Scaffold slot that is
 * already taken.
 */
export function insertReason(template: InsertKind, parent: WidgetRecord, materialImport?: boolean): string | undefined {
  const slot = scaffoldSlots[template];
  if (parent.widgetType === "Scaffold") {
    if (!slot) return scaffoldOnly;
  } else if (slot) {
    return `${article(template)} belongs to the whole screen, not in a ${parent.widgetType}. Select the Scaffold and insert it there.`;
  }
  if (template === "Spacer" && !flexParents.has(parent.widgetType)) {
    return `A Spacer only works inside a Row, Column or Flex, not in a ${parent.widgetType}. Insert a SizedBox instead.`;
  }
  if (needsWidth.has(template)) {
    if (parent.widgetType === "Flex") return `${article(template)} ${template === "TabBar" ? "need" : "needs"} a set width, and this Flex may not give one. Insert into a Column instead.`;
    if (template === "TabBar" && parent.widgetType === "Row") return "Tabs need the full width, which a Row doesn't give. Insert them into a Column instead.";
  }
  if (materialImport === false) return "This file doesn't use Flutter's material widgets. Import `package:flutter/material.dart` at the top of the file first.";
  return undefined;
}

/** Why [component] can't go into [parent], or undefined (the engine's `insertComponent` checks). */
export function componentReason(component: ProjectComponent, parent: WidgetRecord): string | undefined {
  if (component.reason) return component.reason;
  if (parent.widgetType === "Scaffold") return scaffoldOnly;
  return undefined;
}

/** Why [record] can't be wrapped in [wrapper], or undefined. */
export function wrapReason(wrapper: WrapKind, record: WidgetRecord, records: Record<string, WidgetRecord>): string | undefined {
  const parent = record.parentRuntimeId ? records[record.parentRuntimeId] : undefined;
  if ((wrapper === "Expanded" || wrapper === "Flexible") && !(parent && flexParents.has(parent.widgetType))) {
    return `${wrapper} only works directly inside a Row, Column or Flex. Wrap this widget in a Row or Column first.`;
  }
  if (wrapper === "Positioned" && !(parent && stackParents.has(parent.widgetType))) {
    return "Positioned only works directly inside a Stack. Wrap this widget in a Stack first.";
  }
  return undefined;
}
