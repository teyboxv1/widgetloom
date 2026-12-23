import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Rect } from "../geometry";
import type { CanvasActions } from "./CanvasViewport";
import { MAX_SCALE, MIN_SCALE } from "./transform";

export function ZoomControls({
  scale,
  fit,
  actions,
  selectionRect,
}: {
  scale: number;
  fit: boolean;
  actions: CanvasActions;
  selectionRect?: Rect;
}) {
  return (
    <div role="group" aria-label="Zoom" className="flex h-9 items-center gap-0.5 rounded-lg border border-border-strong bg-panel px-1 shadow-popover">
      <IconButton icon="remove" label="Zoom out" shortcut="-" align="end" side="top" disabled={scale <= MIN_SCALE} onClick={() => actions.step(-1)} />
      <Tooltip align="end" side="top" content={<>Zoom to 100%<span className="ml-1.5 text-muted-foreground">Shift+0</span></>}>
        <button
          type="button"
          aria-label={`Zoom ${Math.round(scale * 100)}%, set to 100%`}
          className="h-7 w-12 cursor-pointer rounded-md text-center text-[13px] font-medium tabular-nums hover:bg-accent"
          onClick={() => actions.zoomTo(1)}
        >
          {Math.round(scale * 100)}%
        </button>
      </Tooltip>
      <IconButton icon="add" label="Zoom in" shortcut="=" align="end" side="top" disabled={scale >= MAX_SCALE} onClick={() => actions.step(1)} />
      <div aria-hidden className="mx-0.5 h-4 w-px bg-border" />
      <IconButton
        icon="screen-full"
        label="Fit to panel"
        tooltip={fit ? "Fits the panel (follows resizing)" : "Fit to panel"}
        shortcut="Shift+1"
        pressed={fit}
        align="end"
        side="top"
        onClick={actions.fit}
      />
      <IconButton
        icon="target"
        label="Zoom to selection"
        tooltip={selectionRect ? "Zoom to selection" : "Select a widget to zoom to it"}
        shortcut="Shift+2"
        align="end"
        side="top"
        className={cn(!selectionRect && "opacity-40")}
        disabled={!selectionRect}
        onClick={() => selectionRect && actions.zoomToRect(selectionRect)}
      />
    </div>
  );
}
