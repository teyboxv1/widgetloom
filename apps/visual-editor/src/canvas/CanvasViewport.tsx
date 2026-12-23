import type React from "react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn, isTyping } from "@/lib/utils";
import type { Rect } from "../geometry";
import { useView } from "../state/view";
import { fitRect, keepVisible, panBy, stepScale, zoomAt, type Size, type View } from "./transform";
import { matches } from "../shortcuts/registry";

/** Wheel zoom per pixel of wheel delta (100 px, one mouse notch, ≈ 18%). */
const WHEEL_ZOOM = 0.002;

export interface CanvasActions {
  pan(dx: number, dy: number): void;
  /** Zoom to [scale] around a viewport point (default: the center). */
  zoomTo(scale: number, anchor?: { x: number; y: number }): void;
  /** Multiplies the current scale, around a viewport point. */
  zoomBy(factor: number, anchor: { x: number; y: number }): void;
  step(dir: 1 | -1): void;
  fit(): void;
  /** Centers [rect] (app pixels), zooming in up to 400%. */
  zoomToRect(rect: Rect): void;
}

export function useSize<T extends HTMLElement>(): [RefObject<T>, Size] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Dot spacing: 20 px at 100%, doubling or halving so the grid never gets denser than 10 px or sparser than 40 px. */
export function dotGap(scale: number): number {
  let gap = 20 * scale;
  while (gap < 10) gap *= 2;
  while (gap > 40) gap /= 2;
  return Math.round(gap * 100) / 100;
}

/** Room around a zoomed-to selection: 48 px, less in a narrow panel so the selection still gets most of it. */
export const selectionPadding = (viewport: Size) => Math.max(8, Math.min(48, Math.min(viewport.w, viewport.h) * 0.08));

/** Every view change goes through here, so the surface can't be panned out of sight. */
export function useCanvasActions(view: View, viewport: Size, surface: Size | undefined): CanvasActions {
  const setCanvasView = useView((s) => s.setCanvasView);
  const fitCanvas = useView((s) => s.fitCanvas);
  // Several wheel/pointer events can arrive before the next render; each builds on the last one's result.
  const current = useRef(view);
  current.current = view;
  const commit = (v: View) => {
    if (!surface) return;
    current.current = keepVisible(v, viewport, surface, undefined, useView.getState().strip);
    setCanvasView(current.current);
  };
  const center = { x: viewport.w / 2, y: viewport.h / 2 };
  return {
    pan: (dx, dy) => commit(panBy(current.current, dx, dy)),
    zoomTo: (scale, anchor = center) => commit(zoomAt(current.current, anchor, scale)),
    zoomBy: (factor, anchor) => commit(zoomAt(current.current, anchor, current.current.scale * factor)),
    step: (dir) => commit(zoomAt(current.current, center, stepScale(current.current.scale, dir))),
    fit: fitCanvas,
    zoomToRect: (rect) => {
      // In the middle of what a strip leaves in sight.
      const seen = { w: viewport.w, h: Math.max(viewport.h / 3, viewport.h - useView.getState().strip) };
      commit(fitRect(seen, rect, { padding: selectionPadding(seen), maxScale: 4 }));
    },
  };
}

/** Shift+1 fit, Shift+2 selection, Shift+0 100%, = and - step. Ctrl+0 / Ctrl+= stay VS Code's. */
export function useZoomShortcuts(actions: CanvasActions, selectionRect: Rect | undefined) {
  const latest = useRef({ actions, selectionRect });
  latest.current = { actions, selectionRect };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const { actions: a, selectionRect: rect } = latest.current;
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (matches("view.fit", e)) run(a.fit);
      else if (matches("view.selection", e) && rect) run(() => a.zoomToRect(rect));
      else if (matches("view.actual", e)) run(() => a.zoomTo(1));
      else if (matches("view.zoomIn", e)) run(() => a.step(1));
      else if (matches("view.zoomOut", e)) run(() => a.step(-1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Space held while the canvas has focus pans temporarily. */
function useSpacePan(viewport: RefObject<HTMLElement>): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || isTyping(e.target) || !viewport.current?.contains(document.activeElement)) return;
      e.preventDefault();
      if (!e.repeat) setHeld(true);
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setHeld(false);
    const blur = () => setHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [viewport]);
  return held;
}

/**
 * The scrollable-feeling workspace around the app surface. Pans with the Pan
 * tool, Space+drag, middle-drag or the wheel; zooms with Ctrl/⌘+wheel or a
 * pinch, anchored at the pointer. Pan gestures are taken in the capture phase
 * so the editing overlay underneath never sees them.
 */
export function CanvasViewport({
  viewportRef,
  view,
  actions,
  onSpacePan,
  children,
}: {
  viewportRef: RefObject<HTMLDivElement>;
  view: View;
  actions: CanvasActions;
  onSpacePan(held: boolean): void;
  children: ReactNode;
}) {
  const tool = useView((s) => s.tool);
  const spacePan = useSpacePan(viewportRef);
  const pan = useRef<{ id: number; x: number; y: number }>(undefined);
  const [panning, setPanning] = useState(false);
  const latest = useRef(actions);
  latest.current = actions;
  const panMode = tool === "pan" || spacePan;

  useEffect(() => onSpacePan(spacePan), [spacePan, onSpacePan]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const a = latest.current;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        a.zoomBy(Math.exp(-e.deltaY * unit * WHEEL_ZOOM), { x: e.clientX - r.left, y: e.clientY - r.top });
      } else if (e.shiftKey && e.deltaX === 0) {
        a.pan(-e.deltaY * unit, 0);
      } else {
        a.pan(-e.deltaX * unit, -e.deltaY * unit);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [viewportRef]);

  const endPan = () => {
    pan.current = undefined;
    setPanning(false);
  };

  return (
    <div
      ref={viewportRef}
      tabIndex={0}
      aria-label="Canvas"
      data-canvas-viewport=""
      className={cn(
        "fc-dot-grid relative min-h-0 flex-1 overflow-hidden",
        panMode && (panning ? "cursor-grabbing" : "cursor-grab"),
      )}
      style={
        {
          "--fc-dot-gap": `${dotGap(view.scale)}px`,
          "--fc-dot-x": `${view.tx}px`,
          "--fc-dot-y": `${view.ty}px`,
        } as React.CSSProperties
      }
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onPointerDownCapture={(e) => {
        if (!(e.button === 1 || (e.button === 0 && panMode))) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.focus({ preventScroll: true });
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic pointer: moves still reach the viewport.
        }
        pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        setPanning(true);
      }}
      onPointerMoveCapture={(e) => {
        const p = pan.current;
        if (!p || p.id !== e.pointerId) return;
        e.stopPropagation();
        latest.current.pan(e.clientX - p.x, e.clientY - p.y);
        p.x = e.clientX;
        p.y = e.clientY;
      }}
      onPointerUpCapture={(e) => {
        if (pan.current?.id !== e.pointerId) return;
        e.stopPropagation();
        endPan();
      }}
      onPointerCancel={endPan}
      onLostPointerCapture={(e) => pan.current?.id === e.pointerId && endPan()}
    >
      {children}
      {/* Above the overlay while panning so its hover and cursor stay out of the way. */}
      {panMode && <div aria-hidden className="absolute inset-0" />}
    </div>
  );
}
