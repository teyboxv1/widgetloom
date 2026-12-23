/**
 * Every keyboard shortcut of the editor, in one place. The sheet (?) lists them from here, and the
 * key handlers match with [matches], so a key and its documentation cannot drift apart.
 * Entries without `match` are contextual (handled where the context lives) and listed for reference.
 */
export type ShortcutGroup = "Tools" | "Select" | "Edit" | "View" | "Code review";

export interface Shortcut {
  id: string;
  group: ShortcutGroup;
  /** As shown: keys separated by " · " are alternatives. */
  keys: string;
  label: string;
  match?(e: KeyboardEvent): boolean;
}

const plain = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey;
const code = (c: string, shift = false) => (e: KeyboardEvent) => plain(e) && e.code === c && e.shiftKey === shift;

export const shortcuts: Shortcut[] = [
  { id: "tool.select", group: "Tools", keys: "V", label: "Select tool", match: code("KeyV") },
  { id: "tool.pan", group: "Tools", keys: "H", label: "Pan tool", match: code("KeyH") },
  { id: "tool.interact", group: "Tools", keys: "Shift+V", label: "Interact: clicks become taps in the app", match: code("KeyV", true) },
  { id: "tool.spacePan", group: "Tools", keys: "Space+drag · middle drag", label: "Pan while held" },

  { id: "select.click", group: "Select", keys: "Click · Alt+click", label: "Select · the next widget under the pointer" },
  { id: "select.child", group: "Select", keys: "Enter · Shift+Enter", label: "Select the first child · the parent" },
  { id: "select.layers", group: "Select", keys: "↑ ↓ ← → (Layers)", label: "Move through the tree · collapse and expand" },
  { id: "select.range", group: "Select", keys: "Shift+click · Shift+↑ · Shift+↓ (Layers)", label: "Select several in the same parent" },
  { id: "select.toggle", group: "Select", keys: "Ctrl+click · Ctrl+Space (Layers)", label: "Add one to the selection, or take it out" },
  { id: "select.clear", group: "Select", keys: "Esc", label: "Discard the code under review, then deselect" },

  {
    id: "edit.insert",
    group: "Edit",
    keys: "I · /",
    label: "Insert or wrap (palette)",
    match: (e) => plain(e) && !e.shiftKey && (e.key === "i" || e.key === "I" || e.key === "/"),
  },
  { id: "edit.text", group: "Edit", keys: "Double-click · Enter (on a text)", label: "Type over the text on the canvas" },
  { id: "edit.apply", group: "Edit", keys: "Enter (in a field)", label: "Apply all changes in the panel" },
  { id: "edit.newline", group: "Edit", keys: "Shift+Enter (in Text)", label: "New line" },
  { id: "edit.reset", group: "Edit", keys: "Esc (in a field)", label: "Back to the value in the code" },
  { id: "edit.nudge", group: "Edit", keys: "Arrows · Shift+arrows", label: "Nudge a positioned widget 1 · 10 px" },
  { id: "edit.reorder", group: "Edit", keys: "Alt+↑ · Alt+↓ (Layers)", label: "Move up · down among siblings" },
  { id: "edit.drag", group: "Edit", keys: "Drag · Esc while dragging", label: "Move between parents · cancel the move" },
  { id: "edit.delete", group: "Edit", keys: "Delete", label: "Delete the selected widget, or all selected ones" },
  { id: "edit.menu", group: "Edit", keys: "Shift+F10 · Menu", label: "Widget menu" },
  { id: "edit.undo", group: "Edit", keys: "Ctrl+Z · Ctrl+Shift+Z", label: "Undo · redo" },
  { id: "edit.source", group: "Edit", keys: "F12", label: "Open the source" },

  { id: "view.fit", group: "View", keys: "F · Shift+1", label: "Fit the screen", match: (e) => code("KeyF")(e) || code("Digit1", true)(e) },
  { id: "view.selection", group: "View", keys: "Shift+F · Shift+2", label: "Zoom to the selection", match: (e) => code("KeyF", true)(e) || code("Digit2", true)(e) },
  { id: "view.actual", group: "View", keys: "Shift+0", label: "Zoom to 100%", match: code("Digit0", true) },
  {
    id: "view.zoomIn",
    group: "View",
    keys: "= · Ctrl+wheel",
    label: "Zoom in",
    match: (e) => plain(e) && (e.code === "Equal" || e.code === "NumpadAdd"),
  },
  {
    id: "view.zoomOut",
    group: "View",
    keys: "− · Ctrl+wheel",
    label: "Zoom out",
    match: (e) => plain(e) && (e.code === "Minus" || e.code === "NumpadSubtract"),
  },
  { id: "view.sidebar", group: "View", keys: "Alt+1", label: "Show or hide the sidebar", match: (e) => e.altKey && !e.ctrlKey && !e.metaKey && e.code === "Digit1" },
  { id: "view.inspector", group: "View", keys: "Alt+2", label: "Show or hide the properties panel", match: (e) => e.altKey && !e.ctrlKey && !e.metaKey && e.code === "Digit2" },
  // Free in VS Code, which owns F6 and most Alt+letter keys; with Alt it also works from inside a field.
  {
    id: "view.nextPane",
    group: "View",
    keys: "Alt+J · Shift+Alt+J",
    label: "Jump to the next · previous of Layers, canvas and Design",
    match: (e) => e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyJ",
  },
  { id: "view.shortcuts", group: "View", keys: "?", label: "This list", match: (e) => plain(e) && e.key === "?" },

  { id: "preview.apply", group: "Code review", keys: "Enter", label: "Apply the code under review" },
  { id: "preview.discard", group: "Code review", keys: "Esc", label: "Discard it, and the values it was made from" },
];

const byId = new Map(shortcuts.map((s) => [s.id, s]));

/** True when [e] is the key of shortcut [id]. */
export function matches(id: string, e: KeyboardEvent): boolean {
  return !!byId.get(id)?.match?.(e);
}

/** The keys of [id], for tooltips ("Select (V)"). */
export const keysOf = (id: string) => byId.get(id)?.keys ?? "";

export const shortcutGroups: ShortcutGroup[] = ["Tools", "Select", "Edit", "View", "Code review"];

/** Shortcuts whose keys or label contain every word of [query]. */
export function searchShortcuts(query: string): Shortcut[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return shortcuts.filter((s) => words.every((w) => `${s.keys} ${s.label} ${s.group}`.toLowerCase().includes(w)));
}
