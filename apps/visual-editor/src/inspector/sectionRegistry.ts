import type { WidgetRecord } from "@widgetloom/protocol";
import { readOnlyReason } from "../context-menu/actions";

/**
 * Sections the inspector can actually back with an operation the engine
 * implements (`flutter_types.dart`). A section is omitted rather than shown
 * disabled, except Arrange, which follows the context menu: the parent may
 * reorder a child even when that child is inspect-only.
 */
export type SectionId =
  | "content" | "icon" | "position" | "size" | "flex" | "alignment" | "gap" | "align2d" | "spacing"
  | "options" | "look" | "typography" | "textLayout" | "appearance" | "corners" | "border" | "shadow" | "arrange" | "structure";

/**
 * Studio order: content first, then Dimensions, Alignment & gap, Options, Padding and Margin, then the
 * look: Appearance (visible, opacity, clip), Radius, Fill, Border, Shadow, then widget-specific.
 */
const order: SectionId[] = [
  "content", "icon", "position", "size", "flex", "alignment", "gap", "align2d", "options", "spacing",
  "typography", "textLayout", "look", "corners", "appearance", "border", "shadow", "arrange", "structure",
];

const byOp: Partial<Record<SectionId, string>> = {
  content: "setText",
  icon: "setIcon",
  position: "setPosition",
  size: "setDimension",
  flex: "setFlex",
  alignment: "setAlignment",
  gap: "setSpacing",
  align2d: "setAlignment2D",

  typography: "setTextStyle",
  textLayout: "setTextLayout",
  appearance: "setColor",
  corners: "setRadius",
  border: "setBorder",
  shadow: "setShadow",
};

export function operationFor(id: SectionId): string | undefined {
  return byOp[id];
}

export function sectionsFor(record: WidgetRecord, parent?: WidgetRecord): SectionId[] {
  const locked = readOnlyReason(record) !== undefined;
  const ops = new Set(record.supportedOperations);
  const ids = order.filter((id) => {
    const op = byOp[id];
    // An Icon's size is one number; the icon section edits it, not width and height.
    if (id === "size" && record.widgetType === "Icon") return false;
    if (op) return !locked && ops.has(op);
    // One box model for padding and Container margin; each ring checks its own operation.
    if (id === "spacing") return !locked && (ops.has("setPadding") || ops.has("setMargin"));
    if (id === "options") return !locked && (ops.has("wrapWidget") || parent?.widgetType === "SingleChildScrollView");
    if (id === "look") return !locked && (ops.has("setVisible") || ops.has("setOpacity") || ops.has("setClip"));
    if (id === "arrange") return !!parent && parent.supportedOperations.includes("reorderChild") && parent.children.length > 1;
    return !locked;
  });
  // Gap sits inside "Alignment & gap" when the alignment section is shown.
  return ids.includes("alignment") ? ids.filter((id) => id !== "gap") : ids;
}

/** Why this widget has no visual editors, or which supported widget still has no control for one of its ideas. */
export function inspectorNotes(record: WidgetRecord): string[] {
  const reason = readOnlyReason(record);
  if (reason) return [reason];
  const notes: string[] = [];
  if (record.widgetType === "Center") {
    notes.push("A Center always centers. To choose another place, wrap the widget inside it in an Align.");
  }
  return notes;
}
