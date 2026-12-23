import { useRef } from "react";
import { cn } from "@/lib/utils";
import { panelLimits, useView, type Side } from "../../state/view";

const KEY_STEP = 16;

/** Drag (or arrow keys) to resize the sidebar on [side]; double-click restores its default width. */
export function Splitter({ side, label }: { side: Side; label: string }) {
  const width = useView((s) => s.panels[side].width);
  const resize = useView((s) => s.resizePanel);
  const start = useRef<{ x: number; width: number }>(undefined);
  const { min, max, initial } = panelLimits[side];
  // The left panel grows when dragged right; the right panel when dragged left.
  const dir = side === "left" ? 1 : -1;

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={cn(
        "relative z-10 w-1 shrink-0 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-sash focus-visible:bg-sash",
        side === "left" ? "-ml-0.5" : "-mr-0.5",
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        start.current = { x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current) resize(side, start.current.width + (e.clientX - start.current.x) * dir);
      }}
      onPointerUp={() => (start.current = undefined)}
      onPointerCancel={() => (start.current = undefined)}
      onDoubleClick={() => resize(side, initial)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        resize(side, width + (e.key === "ArrowRight" ? KEY_STEP : -KEY_STEP) * dir);
      }}
    />
  );
}
