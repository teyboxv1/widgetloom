import { CANVAS_MARGIN, CELL_LABEL, type ComponentCanvasState } from "@widgetloom/protocol";
import { cn } from "@/lib/utils";

/**
 * The component canvas picture (Phase 7 S5): one screenshot per `@Preview`
 * cell, at the place the host gave it on the canvas surface, with the cell's
 * name above it and group headings. Scaled with the view like the app frame.
 */
export function CellsLayer({ state, scale, selectedCellId }: { state: ComponentCanvasState; scale: number; selectedCellId?: string }) {
  return (
    <div aria-label="Preview cells" className="absolute inset-0">
      {state.groups.map((g) => (
        <div
          key={`g:${g.name}`}
          className="absolute truncate text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
          style={{ left: CANVAS_MARGIN * scale, top: g.top * scale, right: 8 }}
        >
          {g.name}
        </div>
      ))}
      {state.cells.map((c) => {
        const [x, y, w, h] = c.rect;
        const tags = [
          c.size && `size ${c.size.replace(/^Size\(|\)$/g, "").replace(/\.0\b/g, "")}`,
          c.brightness?.replace("Brightness.", ""),
          c.textScaleFactor && `text ×${c.textScaleFactor}`,
        ].filter(Boolean);
        return (
          <div key={c.id} data-cell={c.id}>
            <div
              className={cn(
                "absolute flex items-baseline gap-1.5 truncate text-[11px]",
                selectedCellId === c.id ? "text-foreground" : "text-muted-foreground",
              )}
              style={{
                left: x * scale,
                top: (y - CELL_LABEL + 3) * scale,
                maxWidth: Math.max(w * scale, 120),
              }}
              title={c.name}
            >
              <span className="truncate font-medium">{c.name}</span>
              {tags.length > 0 && <span className="shrink-0 opacity-70">{tags.join(" · ")}</span>}
            </div>
            {c.overflow && (
              <div
                className="pointer-events-none absolute z-10 rounded-sm bg-warning px-1.5 text-[11px] leading-[18px] font-medium whitespace-nowrap text-background"
                style={{ left: x * scale, top: (y + h) * scale + 4 }}
              >
                Overflows by {c.overflow} px
              </div>
            )}
            {c.pngBase64 ? (
              <img
                key={c.frameId}
                alt={`Preview ${c.name}`}
                draggable={false}
                src={`data:image/png;base64,${c.pngBase64}`}
                className="absolute outline outline-1 outline-border"
                style={{
                  left: x * scale,
                  top: y * scale,
                  width: w * scale,
                  height: h * scale,
                }}
              />
            ) : (
              <div
                className="absolute flex items-center justify-center bg-muted text-[11px] text-muted-foreground outline outline-1 outline-border"
                style={{
                  left: x * scale,
                  top: y * scale,
                  width: w * scale,
                  height: h * scale,
                }}
              >
                No picture
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
