import { create } from "zustand";
import { componentCanvas } from "../sidebar/model";
import { useEditor } from "../store";
import { send } from "../vscode";

/**
 * Which component the Component Studio should show first. Set by "Edit
 * component" on the canvas and by the Components tab; consumed once the
 * component canvas has cells (see Canvas).
 */
export const useComponentFocus = create<{ name?: string; set(name: string | undefined): void }>((set) => ({
  name: undefined,
  set: (name) => set({ name }),
}));

/** Opens the Component Studio on [name]: starts the component canvas if it is not open yet. */
export function editComponent(name: string): void {
  useComponentFocus.getState().set(name);
  if (!useEditor.getState().components.open) send({ kind: "command", command: "openComponentCanvas" });
  else focusCells();
}

/** Selects the first cell of the focused component, once there is one. */
export function focusCells(): void {
  const name = useComponentFocus.getState().name;
  const { components, select } = useEditor.getState();
  if (!name || !components.open) return;
  const cell = components.cells.find((c) => c.group === name || c.name === name);
  if (!cell) return;
  useComponentFocus.getState().set(undefined);
  select(cell.rootId);
}

// The Components tab opens a component in the Studio when the Studio is already open; otherwise it
// keeps jumping to the source and the instances on screen (starting the previewer takes a while).
componentCanvas.open = (component) => {
  if (!useEditor.getState().components.open) return false;
  editComponent(component.name);
  return true;
};
