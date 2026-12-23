import type { EdgeValues } from "@widgetloom/protocol";
import { cn } from "@/lib/utils";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Guide, Point, Rect } from "../geometry";
import type { Side } from "../interactions/machine";

/** CSS box of an app-pixel rect at [s] screen pixels per app pixel. */
export const px = (r: Rect, s: number) => ({ left: r.x * s, top: r.y * s, width: Math.max(0, r.w * s), height: Math.max(0, r.h * s) });
const inset = (r: Rect, e: EdgeValues): Rect => ({ x: r.x + e.left, y: r.y + e.top, w: r.w - e.left - e.right, h: r.h - e.top - e.bottom });
const sides = ["top", "bottom", "left", "right"] as const;

export function HoverLayer({ rect, scale }: { rect?: Rect; scale: number }) {
  if (!rect) return null;
  return <div data-testid="hover-outline" className="pointer-events-none absolute rounded-[3px] border border-focus/70" style={px(rect, scale)} />;
}

/** The selection's parent, faintly: where the selection lives. */
export function ParentLayer({ rect, scale }: { rect?: Rect; scale: number }) {
  if (!rect) return null;
  return <div data-testid="parent-outline" className="pointer-events-none absolute rounded-[3px] border border-dashed border-focus/45" style={px(rect, scale)} />;
}

/** Outline of the visible part of the selection. */
export function SelectionLayer({ visible, scale }: { visible?: Rect; scale: number }) {
  if (!visible) return null;
  return <div data-testid="selection-outline" className="pointer-events-none absolute rounded-[4px] border-2 border-focus" style={px(visible, scale)} />;
}

/** Where the dragged widget will end up. */
export function GhostLayer({ ghost, scale }: { ghost?: Rect; scale: number }) {
  if (!ghost) return null;
  return <div data-testid="drag-ghost" className="pointer-events-none absolute rounded-[4px] border-2 border-dashed border-focus bg-focus/10" style={px(ghost, scale)} />;
}

/** Name and size (or drag readout) above [anchor], or [at] a place on screen that hides nothing. */
export function LabelChip({ anchor, at, label, scale }: { anchor?: Rect; at?: Point; label?: string; scale: number }) {
  const place = at ?? (anchor && { x: anchor.x * scale, y: Math.max(0, anchor.y * scale - 19) });
  if (!label || !place) return null;
  return (
    <div
      data-testid="selection-label"
      className={cn(
        "pointer-events-none absolute z-10 bg-focus px-1.5 py-[3px] text-[11px] leading-none font-medium whitespace-nowrap text-focus-foreground",
        at ? "rounded-[4px]" : "rounded-t-[4px] rounded-br-[4px]",
      )}
      style={{ left: place.x, top: place.y }}
    >
      {label}
    </div>
  );
}

export type ResizeHandle = "width" | "height" | "both";

/** The corner radius handle inside the top-left corner, and the rounded outline while dragging. */
export function RadiusHandle({ box, radius, dragging, scale, onStart }: { box: Rect; radius: number; dragging: boolean; scale: number; onStart(e: ReactPointerEvent): void }) {
  // On the arc of the corner: 0.29·r from each edge, at least a few pixels in so it stays grabbable.
  const at = Math.max(8 / scale, radius * (1 - Math.SQRT1_2));
  return (
    <>
      {dragging && (
        <div data-testid="radius-preview" className="pointer-events-none absolute border-2 border-dashed border-focus" style={{ ...px(box, scale), borderRadius: radius * scale }} />
      )}
      {!dragging && (
        <div
          role="slider"
          aria-label="Corner radius"
          aria-valuenow={radius}
          aria-valuemin={0}
          title={`Corner radius ${radius} — drag inward to round the corners`}
          data-handle="radius"
          className="absolute h-2 w-2 rounded-full border border-focus bg-background"
          style={{ left: (box.x + at) * scale - 4, top: (box.y + at) * scale - 4, cursor: "nwse-resize" }}
          onPointerDown={onStart}
        />
      )}
    </>
  );
}

/** Padding bands, padding edge handles and resize handles of the selection. */
export function HandlesLayer({
  box,
  bands,
  padding,
  paddingFits,
  labels,
  values,
  active,
  resizable,
  scale,
  onPadding,
  onResize,
}: {
  box: Rect;
  /** Physical padding to shade (the live value while dragging). */
  bands?: EdgeValues;
  /** Physical padding handles to show; omitted while dragging. */
  padding?: EdgeValues;
  /** Which of them have room: left and right (x), top and bottom (y). */
  paddingFits?: { x: boolean; y: boolean };
  labels?: Partial<Record<Side, string>>;
  /** Value shown on each physical handle. Defaults to [padding]. */
  values?: Partial<Record<Side, number>>;
  /** Physical edge being dragged. */
  active?: Side;
  /** Axes with a resize handle; the corner needs both. Omitted: no handles. */
  resizable?: { width: boolean; height: boolean };
  scale: number;
  onPadding(side: Side, e: ReactPointerEvent): void;
  onResize(which: ResizeHandle, e: ReactPointerEvent): void;
}) {
  return (
    <>
      {bands && (
        <div className="pointer-events-none absolute" style={px(box, scale)}>
          {sides.map((side) => {
            const inner = inset({ x: 0, y: 0, w: box.w, h: box.h }, bands);
            const zone: Rect =
              side === "top" ? { x: 0, y: 0, w: box.w, h: bands.top }
              : side === "bottom" ? { x: 0, y: box.h - bands.bottom, w: box.w, h: bands.bottom }
              : side === "left" ? { x: 0, y: inner.y, w: bands.left, h: inner.h }
              : { x: box.w - bands.right, y: inner.y, w: bands.right, h: inner.h };
            return <div key={side} className={side === active ? "absolute bg-padding outline outline-1 outline-focus" : "absolute bg-padding"} style={px(zone, scale)} data-padding-edge={side} data-active={side === active ? "true" : undefined} />;
          })}
        </div>
      )}

      {padding &&
        sides.filter((side) => (side === "left" || side === "right" ? paddingFits?.x : paddingFits?.y) ?? true).map((side) => {
          const inner = inset(box, padding);
          const at: Point =
            side === "top" ? { x: inner.x + inner.w / 2, y: inner.y }
            : side === "bottom" ? { x: inner.x + inner.w / 2, y: inner.y + inner.h }
            : side === "left" ? { x: inner.x, y: inner.y + inner.h / 2 }
            : { x: inner.x + inner.w, y: inner.y + inner.h / 2 };
          const vertical = side === "left" || side === "right";
          const name = labels?.[side] ?? side;
          const value = values?.[side] ?? padding[side];
          return (
            <div
              key={side}
              role="slider"
              aria-label={`${name} padding`}
              aria-valuenow={value}
              aria-valuemin={0}
              aria-orientation={vertical ? "horizontal" : "vertical"}
              title={`${name} padding ${value} — drag; Alt: both sides, Shift: all sides`}
              data-handle={`padding-${side}`}
              className="absolute rounded-full border border-background bg-padding-handle"
              style={{
                left: at.x * scale - (vertical ? 3 : 10),
                top: at.y * scale - (vertical ? 10 : 3),
                width: vertical ? 6 : 20,
                height: vertical ? 20 : 6,
                cursor: vertical ? "col-resize" : "row-resize",
              }}
              onPointerDown={(e) => onPadding(side, e)}
            />
          );
        })}

      {resizable &&
        ([
          ["width", box.x + box.w, box.y + box.h / 2, "ew-resize"],
          ["height", box.x + box.w / 2, box.y + box.h, "ns-resize"],
          ["both", box.x + box.w, box.y + box.h, "nwse-resize"],
        ] as const)
          .filter(([which]) => (which === "both" ? resizable.width && resizable.height : resizable[which]))
          .map(([which, x, y, cursor]) => (
          <div
            key={which}
            data-handle={`resize-${which}`}
            title={which === "both" ? "Drag to resize" : `Drag to change ${which}`}
            className="absolute h-[10px] w-[10px] rounded-full border-2 border-focus bg-white shadow-sm"
            style={{ left: x * scale - 5, top: y * scale - 5, cursor }}
            onPointerDown={(e) => onResize(which, e)}
          />
        ))}
    </>
  );
}

/** Snap lines across the whole surface. */
export function GuidesLayer({ guides, scale }: { guides: Guide[]; scale: number }) {
  return (
    <>
      {guides.map((g, i) => (
        <div
          key={i}
          className="pointer-events-none absolute bg-guide"
          style={g.axis === "x" ? { left: g.at * scale, top: 0, width: 1, height: "100%" } : { top: g.at * scale, left: 0, height: 1, width: "100%" }}
        />
      ))}
    </>
  );
}

/** A round "+" at a gap between children; opens the insert palette there (Phase 7 S1). */
export function InsertPlus({ x, y, scale, label, onOpen }: { x: number; y: number; scale: number; label: string; onOpen(anchor: DOMRect): void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-handle="insert-plus"
      className="absolute flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-full border-2 border-white bg-focus text-[14px] leading-none font-semibold text-white shadow-md transition-transform hover:scale-110"
      style={{ left: x * scale - 11, top: y * scale - 11 }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e.currentTarget.getBoundingClientRect());
      }}
    >
      +
    </button>
  );
}

/** The parent a dragged widget will be moved into (Phase 7 S1), with its name on a tab. */
export function DropTargetFrame({ rect, scale, name }: { rect?: Rect; scale: number; name?: string }) {
  if (!rect) return null;
  return (
    <>
      <div data-testid="drop-target" className="pointer-events-none absolute rounded-[4px] border-2 border-focus bg-focus/[0.06]" style={px(rect, scale)} />
      {name && (
        <div
          className="pointer-events-none absolute rounded-t-[4px] bg-focus px-1.5 py-[3px] text-[11px] leading-none font-medium whitespace-nowrap text-focus-foreground"
          style={{ left: rect.x * scale, top: Math.max(0, rect.y * scale - 19) }}
        >
          {name}
        </div>
      )}
    </>
  );
}

/** Where the original sits while it is dragged away: dimmed. */
export function OriginLayer({ rect, scale }: { rect?: Rect; scale: number }) {
  if (!rect) return null;
  return <div data-testid="drag-origin" className="pointer-events-none absolute rounded-[3px] bg-canvas/55" style={px(rect, scale)} />;
}

/** Where a reordered child will land: a blue line with round ends. */
export function DropIndicator({ rect, scale }: { rect?: Rect; scale: number }) {
  if (!rect) return null;
  const box = px(rect, scale);
  const horizontal = box.width >= box.height;
  const thick = 3;
  const line = horizontal
    ? { left: box.left, top: box.top + box.height / 2 - thick / 2, width: box.width, height: thick }
    : { left: box.left + box.width / 2 - thick / 2, top: box.top, width: thick, height: box.height };
  const cap = (x: number, y: number, key: string) => (
    <div key={key} className="pointer-events-none absolute h-[9px] w-[9px] rounded-full border-2 border-focus bg-white" style={{ left: x - 4.5, top: y - 4.5 }} />
  );
  return (
    <>
      <div data-testid="drop-line" className="pointer-events-none absolute rounded-full bg-focus" style={line} />
      {horizontal
        ? [cap(line.left, line.top + thick / 2, "a"), cap(line.left + line.width, line.top + thick / 2, "b")]
        : [cap(line.left + thick / 2, line.top, "a"), cap(line.left + thick / 2, line.top + line.height, "b")]}
    </>
  );
}
