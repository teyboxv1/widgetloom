import { CELL_LABEL, cellOf, type ConnectionState, type LayoutRect } from "@widgetloom/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CanvasViewport, useCanvasActions, useSize, useZoomShortcuts } from "../canvas/CanvasViewport";
import { CellsLayer } from "../canvas/CellsLayer";
import { canvasHint } from "../canvas/hints";
import { APP_TITLE, placeActions, tooSmall, type ActionPlace, type LabelFrame } from "../canvas/placement";
import { Surface } from "../canvas/Surface";
import { fitView, logicalSurface } from "../canvas/transform";
import { ZoomControls } from "../canvas/ZoomControls";
import { sameRect, toRect, unionRect } from "../geometry";
import { canvasResize } from "../inspector/eligibility";
import { openDesign } from "../state/panes";
import { notShowingReason, useShowingScreen } from "../state/painted";
import { useView } from "../state/view";
import { useEditor } from "../store";
import { send } from "../vscode";
import { Overlay } from "./Overlay";
import { StudioHeader } from "./StudioHeader";
import { ComponentIcon } from "@/components/ui/component-icon";
import { editComponent, focusCells } from "../state/componentFocus";

const canvasEdits = ["setSize", "setPadding", "setPosition"];

export function Canvas() {
  const frame = useEditor((s) => s.frame);
  const stream = useEditor((s) => s.stream);
  const layout = useEditor((s) => s.layout);
  const records = useEditor((s) => s.records);
  const several = useEditor((s) => s.several);
  // What is about one widget (its buttons, handles, hints) is not there for several.
  const selection = useEditor((s) => (s.several ? undefined : s.selection));
  const components = useEditor((s) => s.components);
  const connection = useEditor((s) => s.connection);
  const stale = useEditor((s) => s.stalePicture);
  const appConnected = connection.mode !== "none";
  const cellsMode = components.open;
  const connected = appConnected || cellsMode;
  const tool = useView((s) => s.tool);
  const canvas = useView((s) => s.canvas);
  const setScale = useView((s) => s.setScale);
  const strip = useView((s) => s.strip);
  const designOpen = useView((s) => (s.narrow ? s.drawer === "right" : !s.panels.right.collapsed));
  const [viewportRef, size] = useSize<HTMLDivElement>();
  const [spacePan, setSpacePan] = useState(false);
  const onSpacePan = useCallback((held: boolean) => setSpacePan(held), []);

  const live = stream.status === "live" && !!stream.displayWidth && !!stream.displayHeight;
  // The device display in logical pixels; Flutter's view starts at its top-left corner (edge to edge).
  const dpr = layout?.view?.devicePixelRatio ?? (frame && stream.displayWidth ? stream.displayWidth / frame.logicalWidth : 1);
  const surface = cellsMode
    ? components.cells.length > 0
      ? components.surface
      : undefined
    : connection.starting
      ? undefined // The picture of the last run would hide what the start is at.
    : live
      ? logicalSurface({ w: stream.displayWidth!, h: stream.displayHeight! }, dpr)
      : frame
        ? { w: frame.logicalWidth, h: frame.logicalHeight }
        : undefined;
  const view = canvas.fit ? (surface && size.w > 0 ? fitView(size, surface) : { scale: 1, tx: 0, ty: 0 }) : canvas.view;
  const actions = useCanvasActions(view, size, surface);

  const selectedId = selection?.runtimeId;
  const selected = selectedId ? records[selectedId] : undefined;
  const notShowing = useEditor((s) => notShowingReason(s, s.several?.[0] ?? s.selection?.runtimeId));
  const selectedLayout = selectedId && !notShowing ? layout?.rects[selectedId] : undefined;
  const selectionRect = several && !notShowing
    ? unionRect(several.flatMap((id) => (layout?.rects[id] ? [toRect(layout.rects[id].box)] : [])))
    : selectedLayout && toRect(selectedLayout.box);
  useZoomShortcuts(actions, selectionRect);
  useEffect(() => setScale(view.scale), [view.scale, setScale]);

  const parent = selected?.parentRuntimeId ? records[selected.parentRuntimeId] : undefined;
  const resizable = useEditor((s) => {
    if (!selected?.editable || !selected.supportedOperations.includes("setSize")) return false;
    const axes = canvasResize(s.sourcePhase, s.sourceInfo, selected.runtimeId);
    return axes.width || axes.height;
  });
  const toolHint = canvasHint({
    tool,
    spacePan,
    hasWidgets: Object.keys(records).length > 0,
    selected,
    several: several?.length,
    clipped: !!selectedLayout && !sameRect(toRect(selectedLayout.box), toRect(selectedLayout.visible)),
    hasHandles:
      !!selected?.editable &&
      (selected.supportedOperations.some((op) => canvasEdits.includes(op)) || !!parent?.supportedOperations.includes("reorderChild")),
    tooSmall: !!selectionRect && resizable && tooSmall(selectionRect, view.scale),
  });
  // The selection has no outline on this screen: say where it is.
  const hint = notShowing && tool === "select" && !spacePan ? ({ text: notShowing, tone: "warning" } as const) : toolHint;
  const liveOn = stream.status === "live" || stream.status === "starting";
  const artboard = useShowingScreen();
  useEffect(() => {
    if (cellsMode && components.cells.length) focusCells();
  }, [cellsMode, components.cells]);
  const editTarget = !cellsMode && tool === "select" && selected?.editKind === "custom" && selectedLayout ? selected : undefined;
  const actionNames = [...(editTarget ? [`Edit ${editTarget.widgetType}`] : []), ...(!designOpen && tool === "select" && selected ? [EDIT_PROPERTIES] : [])];
  const place = actionNames.length && surface && size.w > 0
    ? selectedLayout
      ? placeActions(seenRect(selectedLayout), actionSize(actionNames), view, size, surface, strip)
      : ({ kind: "controls" } as const)
    : undefined;
  const actionButtons = selected && place && (
    <SelectionActions names={actionNames} place={place} edit={editTarget?.widgetType} widgetType={selected.widgetType} />
  );
  const selectedCellId = cellsMode ? cellOf(records, selectedId)?.runtimeId : undefined;

  const labelFrame: LabelFrame | undefined = surface && {
    view,
    viewport: size,
    surface,
    inset: strip,
    taken: place?.kind === "beside" ? place.side : undefined,
    keep: [
      ...(cellsMode ? cellTitles(components.cells, view.scale) : []),
      ...(place?.kind === "above" || place?.kind === "below"
        ? [{ x: place.x - view.tx - actionSize(actionNames).row.w, y: place.y - view.ty, ...actionSize(actionNames).row }]
        : []),
    ],
  };

  return (
    <div className="flex h-full flex-col">
      {cellsMode && <StudioHeader />}
      <CanvasViewport viewportRef={viewportRef} view={view} actions={actions} onSpacePan={onSpacePan}>
        {!surface ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
            {cellsMode ? (
              <ComponentPlaceholder state={components} />
            ) : connected && !connection.starting ? (
              "Waiting for a frame from the app…"
            ) : connection.busy ? (
              <StartingApp state={connection} />
            ) : (
              "Start your app (or connect to one that is already running) to see it here."
            )}
          </div>
        ) : (
          size.w > 0 && (
            <>
              {!cellsMode && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute flex items-end justify-between gap-3 pb-2 text-[13px] text-muted-foreground"
                  style={{ left: view.tx, top: view.ty - APP_TITLE, width: surface.w * view.scale, height: APP_TITLE }}
                >
                  <span className="truncate">{artboard ?? ""}</span>
                  <span className="shrink-0 tabular-nums">
                    {Math.round(surface.w)} × {Math.round(surface.h)}
                  </span>
                </div>
              )}
              <Surface view={view} size={surface} live={!cellsMode && live} frame={cellsMode ? undefined : frame} board={cellsMode}>
                {cellsMode && <CellsLayer state={components} scale={view.scale} selectedCellId={selectedCellId} />}
                {tool !== "interact" ? <Overlay scale={view.scale} frame={labelFrame} /> : !cellsMode && <InteractLayer scale={view.scale} />}
              </Surface>
            </>
          )
        )}
        {selectionRect && place?.kind === "beside" && place.level && (
          <div
            aria-hidden
            className="pointer-events-none absolute z-10 h-px bg-focus"
            style={{
              top: view.ty + (selectionRect.y + selectionRect.h / 2) * view.scale,
              ...(place.side === "left"
                ? { left: place.x, width: view.tx + selectionRect.x * view.scale - place.x }
                : { left: view.tx + (selectionRect.x + selectionRect.w) * view.scale, width: place.x - view.tx - (selectionRect.x + selectionRect.w) * view.scale }),
            }}
          />
        )}
        {place?.kind !== "controls" && actionButtons}
        {connected && stale && (
          <div
            role="alert"
            className="absolute inset-x-4 top-3 z-20 mx-auto flex w-fit max-w-[560px] items-start gap-2 rounded-md border border-warning bg-panel px-3 py-2 text-[12px] text-foreground shadow-popover"
          >
            <span aria-hidden className="codicon codicon-warning mt-px shrink-0 text-warning" />
            <span className="min-w-0">{stale.text}</span>
          </div>
        )}
        {connected && hint && (
          <div
            role="note"
            style={{ bottom: 16 + strip }}
            className={cn(
              "pointer-events-none absolute left-4 z-10 max-w-[max(10rem,calc(100%-20rem))] rounded-md border border-border-strong bg-panel/90 px-2.5 py-1 text-[12px] text-muted-foreground shadow-popover backdrop-blur",
              hint.tone === "warning" && "text-warning",
            )}
          >
            {hint.text}
          </div>
        )}
        {connected && surface && (
          <div className="absolute right-4 z-20 flex flex-wrap-reverse items-center justify-end gap-2" style={{ bottom: 16 + strip }}>
            {place?.kind === "controls" && actionButtons}
            {(stream.status === "unavailable" || stream.status === "error") && stream.status === "error" && (
              <span className="rounded-md bg-panel px-2 py-1 text-[12px] text-warning shadow-popover" title={stream.reason}>
                Video stopped
              </span>
            )}
            {!cellsMode && stream.status !== "unavailable" && !nonAdbDevice(connection.deviceId) && (
              <Button
                size="sm"
                variant={liveOn ? "default" : "secondary"}
                aria-pressed={liveOn}
                title={stream.reason ?? "Stream the device screen (Android, via adb) instead of screenshots"}
                onClick={() => send({ kind: "setLive", enabled: !liveOn })}
                className="h-9 shadow-popover"
              >
                <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", liveOn ? "bg-white" : "bg-muted-foreground")} />
                {stream.status === "starting" ? "Starting…" : "Live"}
              </Button>
            )}
            <ZoomControls scale={view.scale} fit={canvas.fit} actions={actions} selectionRect={selectionRect} />
          </div>
        )}
      </CanvasViewport>
    </div>
  );
}

/** Live video streams over adb: web and desktop targets never have it, so the button is not offered there. */
const nonAdbDevice = (id: string | undefined) => !!id && ["chrome", "edge", "web-server", "windows", "macos", "linux"].includes(id);

const EDIT_PROPERTIES = "Edit properties";

/** The part of a widget that shows, or its box when all of it is scrolled away. */
function seenRect(layout: { box: LayoutRect; visible: LayoutRect }) {
  const seen = toRect(layout.visible);
  return seen.w > 0 && seen.h > 0 ? seen : toRect(layout.box);
}

/** The names above the preview cells, in screen pixels: a label leaves them readable. */
const cellTitles = (cells: { rect: LayoutRect }[], s: number) =>
  cells.map(({ rect: [x, y, w] }) => ({ x: x * s, y: (y - CELL_LABEL) * s, w: Math.max(w * s, 120), h: Math.max(CELL_LABEL * s, 18) }));

/** What the buttons take up, for finding a place: a little more than they do. */
function actionSize(names: string[]) {
  const widths = names.map((n) => n.length * 7.5 + 62);
  const n = names.length;
  return {
    column: { w: Math.max(...widths), h: n * 32 + (n - 1) * 6 },
    row: { w: widths.reduce((a, b) => a + b, 0) + (n - 1) * 6, h: 28 },
  };
}

/**
 * What can be done with the selection from the canvas: "Edit DrinkCard" opens
 * the Component Studio on a custom widget, and "Edit properties" the Design
 * panel while that is closed. Beside the app when they fit there, joined to
 * the selection by a line; never over the selection.
 */
function SelectionActions({ names, place, edit, widgetType }: { names: string[]; place: ActionPlace; edit?: string; widgetType: string }) {
  const beside = place.kind === "beside";
  const look = cn(
    "flex cursor-pointer items-center gap-2 border border-border-strong bg-panel font-medium whitespace-nowrap text-foreground shadow-popover hover:border-focus",
    beside ? "h-8 rounded-lg px-2.5 text-[13px]" : place.kind === "controls" ? "h-9 rounded-lg px-2.5 text-[13px]" : "h-7 rounded-md px-2 text-[12px]",
  );
  return (
    <div
      role="group"
      aria-label={`${widgetType} actions`}
      className={cn(
        "flex gap-1.5",
        beside ? "absolute z-10 -translate-y-1/2 flex-col" : place.kind !== "controls" && "absolute z-10 -translate-x-full",
        beside && (place.side === "left" ? "-translate-x-full items-end" : "items-start"),
      )}
      style={place.kind === "controls" ? undefined : { left: place.x, top: place.y }}
    >
      {edit && (
        <button type="button" onClick={() => editComponent(edit)} title={`Open ${edit} in the Component Studio: its previews, variants and parameters`} className={look}>
          <ComponentIcon size={beside ? undefined : 14} />
          Edit {edit}
          <span aria-hidden className="codicon codicon-arrow-up-right text-[13px]! text-primary" />
        </button>
      )}
      {names.includes(EDIT_PROPERTIES) && (
        <button type="button" onClick={openDesign} title={`Open the Design panel for this ${widgetType}`} className={look}>
          <span aria-hidden className="codicon codicon-settings text-[14px]!" />
          {EDIT_PROPERTIES}
        </button>
      )}
    </div>
  );
}

/** Interact tool: clicks on the app become taps inside it (logical pixels); the overlay is hidden. */
function InteractLayer({ scale }: { scale: number }) {
  return (
    <div
      data-testid="interact-layer"
      className="absolute inset-0 cursor-pointer"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        send({ kind: "tapApp", x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale });
      }}
    />
  );
}

type ComponentState = ReturnType<typeof useEditor.getState>["components"];

export function componentStatusText(state: ComponentState): string {
  switch (state.status) {
    case "starting":
      return "Preparing previews";
    case "error":
      return "The previews are not running";
    case "ready": {
      const n = state.cells.length;
      return n === 1 ? "1 preview" : `${n} previews`;
    }
    default:
      return "";
  }
}

/** Seconds since the start, going on between the host's messages. */
function useElapsed(ms: number | undefined): number {
  const [began, setBegan] = useState(() => Date.now() - (ms ?? 0));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ms !== undefined) setBegan(Date.now() - ms);
  }, [ms]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.round((now - began) / 1000));
}

const duration = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

function Preparing({ state }: { state: ComponentState }) {
  const elapsed = useElapsed(state.elapsedMs);
  return (
    <>
      <span role="status" className="text-[13px] font-medium text-foreground">
        Preparing previews. The first time takes about a minute.
      </span>
      <span>
        {state.detail && `${state.detail} `}
        <span className="tabular-nums">{duration(elapsed)}</span>
      </span>
      <Button size="sm" variant="secondary" onClick={() => send({ kind: "command", command: "cancelComponentCanvas" })}>
        Cancel
      </Button>
      <StartLog lines={state.log} />
    </>
  );
}

/** The app is on its way: what it is at and for how long, so a slow start does not look stuck. */
function StartingApp({ state }: { state: ConnectionState }) {
  const elapsed = useElapsed(state.starting?.elapsedMs);
  return (
    <>
      <span className="flex items-center gap-2 text-[13px] font-medium text-foreground">
        <span aria-hidden className="codicon codicon-loading codicon-modifier-spin text-[14px]!" />
        {state.busy}
      </span>
      <span>
        {state.starting && <span role="status">{state.starting.step}</span>} <span className="tabular-nums">{duration(elapsed)}</span>
      </span>
      {state.starting && <span>The first start takes the longest. Your app appears here when it is ready.</span>}
    </>
  );
}

/** What the tools printed, for whoever wants it. */
function StartLog({ lines }: { lines: string[] | undefined }) {
  if (!lines?.length) return null;
  return (
    <details className="w-full max-w-[560px] text-left">
      <summary className="mx-auto w-fit cursor-pointer">Details</summary>
      <pre className="mt-1.5 max-h-48 overflow-auto rounded-md border border-border bg-panel p-2 font-mono text-[11px] break-words whitespace-pre-wrap select-text">{lines.join("\n")}</pre>
    </details>
  );
}

function ComponentPlaceholder({ state }: { state: ComponentState }) {
  if (state.status === "starting") return <Preparing state={state} />;
  if (state.status === "error")
    return (
      <>
        <span role="alert" className="max-w-[560px] text-[13px] text-warning">
          {state.detail ?? "The previews stopped."}
        </span>
        <Button size="sm" onClick={() => send({ kind: "command", command: "openComponentCanvas" })}>
          Try again
        </Button>
        <StartLog lines={state.log} />
      </>
    );
  if (state.status === "ready")
    return <span>No previews yet. Add a function annotated with @Preview that returns a widget, then save the file.</span>;
  return <span>Open a Flutter project to see its @Preview widgets.</span>;
}
