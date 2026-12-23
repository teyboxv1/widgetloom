import { useEditor } from "../store";

/**
 * After one of the project's components is inserted, its first text value is
 * ready to type over (UX-022). The panel asks for it once the component is
 * selected and its code has been read.
 */
let wanted: string | undefined;

export function focusWhenInserted(className: string): void {
  wanted = className;
}

/** True once, for the component that was just inserted. */
export function takeInserted(className: string): boolean {
  if (wanted !== className) return false;
  wanted = undefined;
  return true;
}

// Refused, discarded, or something else is selected: a component picked later must not take the keyboard.
useEditor.subscribe((now, before) => {
  if (!wanted || now.busy || now.preview || (!before.busy && !before.preview)) return;
  if (now.status?.tone === "error" || now.records[now.selection?.runtimeId ?? ""]?.widgetType !== wanted) wanted = undefined;
});
