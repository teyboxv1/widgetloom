import { create } from "zustand";
import type { View } from "../canvas/transform";
import { loadState, saveState } from "../vscode";

/**
 * `select` edits through the canvas overlay; `pan` drags the canvas;
 * `interact` hides the overlay so the app is seen as is.
 */
export type Tool = "select" | "pan" | "interact";

export type Side = "left" | "right";

interface Panel {
  width: number;
  collapsed: boolean;
}

export const panelLimits: Record<Side, { min: number; max: number; initial: number }> = {
  left: { min: 220, max: 460, initial: 300 },
  right: { min: 280, max: 480, initial: 340 },
};

/** `fit` follows the panel size and the app surface; any pan or zoom switches to a fixed view. */
export type CanvasView = { fit: true } | { fit: false; view: View };

interface Persisted {
  panels: Record<Side, Panel>;
}

/** Below this window width the sidebars become icon rails that open as drawers over the canvas. */
export const NARROW_WIDTH = 1000;

interface ViewState extends Persisted {
  tool: Tool;
  /** Small window: panels are drawers, so the canvas keeps the width. Not persisted. */
  narrow: boolean;
  /** The drawer open in narrow mode. */
  drawer?: Side;
  setNarrow(narrow: boolean): void;
  setDrawer(side: Side | undefined): void;
  canvas: CanvasView;
  /** Scale the canvas currently shows (also in fit mode), for the status bar. */
  scale: number;
  setTool(tool: Tool): void;
  resizePanel(side: Side, width: number): void;
  togglePanel(side: Side): void;
  setCanvasView(view: View): void;
  fitCanvas(): void;
  setScale(scale: number): void;
  /** Height at the bottom of the canvas that the strips floating over it cover. */
  strip: number;
  setStrip(height: number): void;
}

const clamp = (side: Side, width: number) =>
  Math.round(Math.min(panelLimits[side].max, Math.max(panelLimits[side].min, width)));

function restore(): Persisted {
  const fallback: Persisted = {
    panels: {
      left: { width: panelLimits.left.initial, collapsed: false },
      right: { width: panelLimits.right.initial, collapsed: false },
    },
  };
  const saved = (loadState() as { view?: Partial<Persisted> } | undefined)?.view;
  if (!saved?.panels) return fallback;
  const panel = (side: Side): Panel => {
    const p = saved.panels?.[side];
    return typeof p?.width === "number" && typeof p.collapsed === "boolean"
      ? { width: clamp(side, p.width), collapsed: p.collapsed }
      : fallback.panels[side];
  };
  return { panels: { left: panel("left"), right: panel("right") } };
}

/** Layout and tool state of the webview itself; nothing here goes to the host. */
export const useView = create<ViewState>((set) => ({
  ...restore(),
  tool: "select",
  narrow: false,
  setNarrow: (narrow) => set((s) => (s.narrow === narrow ? s : { narrow, drawer: undefined })),
  setDrawer: (drawer) => set({ drawer }),
  canvas: { fit: true },
  scale: 1,
  setTool: (tool) => set({ tool }),
  resizePanel: (side, width) =>
    set((s) => ({ panels: { ...s.panels, [side]: { ...s.panels[side], width: clamp(side, width) } } })),
  // In a small window the toggles open and close the drawers; the saved layout is left alone.
  togglePanel: (side) =>
    set((s) =>
      s.narrow
        ? { drawer: s.drawer === side ? undefined : side }
        : { panels: { ...s.panels, [side]: { ...s.panels[side], collapsed: !s.panels[side].collapsed } } },
    ),
  setCanvasView: (view) => set({ canvas: { fit: false, view } }),
  fitCanvas: () => set({ canvas: { fit: true } }),
  setScale: (scale) => set((s) => (s.scale === scale ? s : { scale })),
  strip: 0,
  setStrip: (strip) => set((s) => (s.strip === strip ? s : { strip })),
}));

useView.subscribe((s, prev) => {
  if (s.panels === prev.panels) return;
  const current = (loadState() as Record<string, unknown> | undefined) ?? {};
  saveState({ ...current, view: { panels: s.panels } });
});
