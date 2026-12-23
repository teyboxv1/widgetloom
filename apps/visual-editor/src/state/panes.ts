import { useEffect } from "react";
import { flushSync } from "react-dom";
import { matches } from "../shortcuts/registry";
import { useSidebar } from "../sidebar/model";
import { useView, type Side } from "./view";

/** What Alt+J steps through, in reading order. */
const panes = ["layers", "canvas", "design"] as const;
type Pane = (typeof panes)[number];

const element = (pane: Pane) => document.querySelector<HTMLElement>(pane === "canvas" ? "[data-canvas-viewport]" : `[data-pane=${pane}]`);

/** Where focus lands in [pane]: the current layer, the canvas itself, or the first control of the panel. */
function landing(pane: Pane): HTMLElement | null {
  const el = element(pane);
  if (pane === "canvas" || !el) return el;
  return el.querySelector<HTMLElement>("[role=treeitem][tabindex='0']") ?? el.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled)");
}

/** Opens the panel [side] if it is closed: as a drawer in a small window. */
function show(side: Side): void {
  const { narrow, drawer, panels, setDrawer, togglePanel } = useView.getState();
  if (narrow) {
    if (drawer !== side) setDrawer(side);
  } else if (panels[side].collapsed) togglePanel(side);
}

function go(pane: Pane): boolean {
  // A drawer lies over the canvas and the other side.
  flushSync(() => {
    if (pane === "canvas") useView.getState().setDrawer(undefined);
    else show(pane === "layers" ? "left" : "right");
    if (pane === "layers") useSidebar.getState().setLayersOpen(true);
  });
  const to = landing(pane);
  to?.focus();
  return !!to && document.activeElement === to;
}

/** Opens the Design panel for the selection, with the keyboard focus in it. */
export const openDesign = (): boolean => go("design");

/** Alt+J and Shift+Alt+J move the keyboard focus between Layers, the canvas and the Design panel. */
export function usePaneJump(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog or a menu keeps the focus until it is closed.
      if (!matches("view.nextPane", e) || document.querySelector("[role=dialog], [role=menu]")) return;
      e.preventDefault();
      const step = e.shiftKey ? -1 : 1;
      const from = panes.findIndex((p) => element(p)?.contains(document.activeElement));
      let at = from < 0 ? (step > 0 ? -1 : panes.length) : from;
      // A panel with nothing to focus (no widget is selected) is passed over.
      for (let i = 0; i < panes.length; i++) {
        at = (at + step + panes.length) % panes.length;
        if (go(panes[at])) return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
