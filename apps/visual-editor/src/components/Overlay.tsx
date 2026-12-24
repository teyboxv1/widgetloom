import type { WidgetRecord } from "@widgetloom/protocol";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useContextMenu } from "../context-menu/ContextMenu";
import { axisReversed, contains, hitStack, hitTest, isClippedAway, isUnpainted, paintedRects, sameRect, snapTargets, toRect, unionRect, type Point, type Rect } from "../geometry";
import { clickOrder, nextClick, sameRectChain } from "../clickTargets";
import { ancestorIds } from "../layers/treeModel";
import { useHover } from "../state/hover";
import { refuseNotShowing } from "../state/painted";
import { DRAG_START_PX, dragVisuals, isDragging, moveDrag, releaseDrag, reorderAxis, type Drag, type DropTarget, type Offsets } from "../interactions/machine";
import { contentRects, paddingRoom, placeLabel, tooSmall, type LabelFrame } from "../canvas/placement";
import { pointerToApp } from "../canvas/transform";
import { useDrafts, widgetOwner } from "../inspector/drafts";
import { canvasMove, canvasPadding, canvasPositionedResize, canvasRadius, canvasResize } from "../inspector/eligibility";
import { parseNumber, propValue } from "../liveValues";
import { edgeLabel, logicalEdge, physicalEdges, type RuntimeDirection } from "../interactions/padding";
import { plusSpots } from "../insertion/plus";
import { anchored, fileLists, gapText, moveReason, placeIndex, placeSlots, placesOf, type FileLists } from "../insertion/positions";
import { ImpactLayer } from "../theme/ImpactLayer";
import { DropIndicator, DropTargetFrame, GhostLayer, InsertPlus, GuidesLayer, HandlesLayer, HoverLayer, LabelChip, OriginLayer, ParentLayer, RadiusHandle, SelectionLayer, px } from "../overlays/layers";
import { useMoveSummary, type MoveSummary } from "../state/moveSummary";
import { previewVisuals } from "../insertion/preview";
import { usePalette } from "../insertion/state";
import { deleteSeveral } from "../state/several";
import { refuseSeveral, sharedCount, stillSelecting, useEditor, wantedId } from "../store";
import { editText, hasWords } from "../state/textEdit";
import { TextOnCanvas } from "./TextOnCanvas";

/**
 * Where the insert buttons go: by the innermost widget at the pointer, not by
 * what a click selects, so that the gaps of a Row on a card can be reached.
 * Of widgets of the same size the outermost, or the one inside the selected one.
 */
function innermostFirst(chain: string[], selectedId: string | undefined): string {
  const i = selectedId ? chain.indexOf(selectedId) : -1;
  return i > 0 ? chain[i - 1] : chain[chain.length - 1];
}

/** Arrow keys nudge a Positioned; a pause this long commits the burst as one edit. */
export const NUDGE_IDLE_MS = 500;
const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function nearestAncestor(records: Record<string, WidgetRecord>, id: string, type: string): WidgetRecord | undefined {
  for (let p = records[id]?.parentRuntimeId; p; p = records[p]?.parentRuntimeId) {
    if (records[p]?.widgetType === type) return records[p];
  }
  return undefined;
}

/**
 * The gesture lives in a ref (what pointerup reads) and is painted at most
 * once per animation frame, so fast pointer moves don't re-render per event.
 */
function useDrag() {
  const ref = useRef<Drag>(undefined);
  const [painted, setPainted] = useState<Drag>();
  const frame = useRef<number>(undefined);
  const stop = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  };
  useEffect(() => stop, []);
  /** Start and end paint immediately (handles hide/return); moves wait for the next frame. */
  const set = (next: Drag | undefined, defer = false) => {
    ref.current = next;
    if (!defer) {
      stop();
      setPainted(next);
    } else if (frame.current === undefined) {
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined;
        setPainted(ref.current);
      });
    }
  };
  return { ref, painted, set };
}

/** [frame] is the canvas around the picture, for a label that hides nothing. Without it the label is right above the selection. */
export function Overlay({ scale, frame }: { scale: number; frame?: LabelFrame }) {
  const records = useEditor((s) => s.records);
  const insertPreview = usePalette((s) => s.preview);
  const paletteOpen = usePalette((s) => !!s.open);
  const pendingPreview = useEditor((s) => s.preview);
  const applyingPreview = useEditor((s) => s.sending === "apply");
  const allRects = useEditor((s) => s.layout?.rects);
  // Everything below reads these: a widget on a hidden tab or covered route has no rect here.
  const rects = useMemo(() => allRects && paintedRects(allRects), [allRects]);
  // On the component canvas a cell is as big as the component in it, not a screen.
  const view = useEditor((s) => (s.components.open ? undefined : s.layout?.view));
  const several = useEditor((s) => s.several);
  // Handles, dragging and the rest are about one widget: with several there is none.
  const selection = useEditor((s) => (s.several ? undefined : s.selection));
  /** Its colour or opacity is being tried out: shading its padding would show another colour. */
  const looksDrafted = useDrafts((s) => {
    const record = selection && records[selection.runtimeId];
    const items = record ? Object.values(s.owners[widgetOwner(record).key]?.items ?? {}) : [];
    return items.some((i) => i.operation?.type === "setColor" || i.operation?.type === "setOpacity");
  });
  const source = useEditor((s) => s.sourceInfo);
  const sourcePhase = useEditor((s) => s.sourcePhase);
  const busy = useEditor((s) => s.busy);
  const applySequence = useEditor((s) => s.applySequence);
  const setBusy = useEditor((s) => s.setBusy);
  const select = useEditor((s) => s.select);
  const hover = useHover((s) => s.id);
  const hoverSource = useHover((s) => s.source);
  const setSharedHover = useHover((s) => s.set);
  const showMenu = useContextMenu((s) => s.show);
  const { ref: dragRef, painted: drag, set: setDrag } = useDrag();
  const down = useRef<{ p: Point; target?: string; early?: boolean }>(undefined);
  /** The widget that was selected before the last click: a double-click goes inward from the one its first click chose. */
  const beforeClick = useRef<string>(undefined);
  /** The pointer on the canvas, for what does not follow the click target: the insert buttons, and whether a press would drag. */
  const [under, setUnder] = useState<{ insert?: string; first?: string }>();
  const root = useRef<HTMLDivElement>(null);
  /** Arrow-key nudge: returns true when it handled the key. Rebuilt every render. */
  const nudge = useRef<(dx: number, dy: number) => boolean>(() => false);
  const nudgeTimer = useRef<number>(undefined);
  /** Commits a pending nudge burst as one setPosition. */
  const commitNudge = useRef(() => {});
  useEffect(() => () => window.clearTimeout(nudgeTimer.current), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = arrows[e.key];
      const t0 = e.target as HTMLElement | null;
      if (step && !e.ctrlKey && !e.metaKey && !e.altKey && t0?.hasAttribute?.("data-canvas-viewport")) {
        const at = useEditor.getState();
        const moved = at.records[wantedId(at) ?? ""];
        if (moved?.supportedOperations.includes("setPosition") && refuseSeveral()) return e.preventDefault();
        // Moving needs the widget's own offsets, which come with the selection.
        if (moved?.supportedOperations.includes("setPosition") && stillSelecting()) return e.preventDefault();
        if (at.selecting) return;
        if (moved?.supportedOperations.includes("setPosition") && refuseNotShowing(moved.runtimeId)) return e.preventDefault();
        const n = e.shiftKey ? 10 : 1;
        if (nudge.current(step[0] * n, step[1] * n)) e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        if (!dragRef.current) return;
        // Esc first cancels the gesture; only a second Esc deselects (handled by the app).
        e.stopImmediatePropagation();
        setDrag(undefined);
        down.current = undefined;
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !dragRef.current && !busy) {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
        if (useEditor.getState().several) {
          e.preventDefault();
          return deleteSeveral();
        }
        // The widget clicked last, even if the host has not confirmed it yet: never the one before it.
        const id = wantedId(useEditor.getState());
        const rec = id ? useEditor.getState().records[id] : undefined;
        if (!rec?.editable || !rec.supportedOperations.includes("deleteWidget")) return;
        e.preventDefault();
        if (refuseNotShowing(rec.runtimeId)) return;
        useEditor.getState().requestApply({ type: "deleteWidget", widgetId: rec.runtimeId });
      }
    };
    const onBlur = () => {
      if (dragRef.current) setDrag(undefined);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [busy, setBusy]);

  const selectedId = selection?.runtimeId;
  /** Asked for but not selected yet: what is drawn is still about the widget before it, what is clicked is not. */
  const aimedId = useEditor(wantedId);
  const waiting = !several && aimedId !== selectedId;
  const selectedHidden = isUnpainted(records, allRects, selectedId);
  const boxNow = selectedId && rects?.[selectedId] ? toRect(rects[selectedId].box) : undefined;
  useEffect(() => {
    const d = dragRef.current;
    if (!d) return;
    // The app went to another screen mid-gesture: letting go must not edit the one that left.
    if (d.id !== selectedId || selectedHidden || sourcePhase === "stale" || sourcePhase === "failed" || sourcePhase === "unresolved" || sourcePhase === "idle") {
      setDrag(undefined);
      return;
    }
    if (boxNow && (d.kind === "padding" || d.kind === "move" || d.kind === "resize" || d.kind === "radius") && (d.box.x !== boxNow.x || d.box.y !== boxNow.y || d.box.w !== boxNow.w || d.box.h !== boxNow.h)) {
      setDrag(undefined);
      return;
    }
    if (d.kind === "padding") {
      const live = selection?.textDirection;
      const token = d.direction === "physical" ? "physical" : live;
      if (sourcePhase !== "resolved" || d.sourceSeq !== source?.seq || token !== d.direction) setDrag(undefined);
      return;
    }
    if ((d.kind === "move" || d.kind === "resize" || d.kind === "radius") && sourcePhase !== "resolved") setDrag(undefined);
  }, [sourcePhase, selectedId, selectedHidden, source?.seq, selection?.textDirection, boxNow?.x, boxNow?.y, boxNow?.w, boxNow?.h]);

  useMoveSummarySync(drag, records, selection?.runtimeId, fileLists(source, records));
  if (!rects) return <div className="absolute inset-0" title="Waiting for widget positions…" />;
  const known = fileLists(source, records);
  const insertVisuals = previewVisuals(insertPreview, records, rects, scale, known);

  const selected = selectedId ? records[selectedId] : undefined;
  const selectedLayout = selectedId ? rects[selectedId] : undefined;
  const box = selectedLayout && toRect(selectedLayout.box);
  // Scrolled away entirely: no outline or label, which would sit on what is showing instead.
  const outlined = !!selectedLayout && !isClippedAway(selectedLayout);
  const unclipped = selectedLayout && sameRect(toRect(selectedLayout.box), toRect(selectedLayout.visible));
  const canEdit = !!selected?.editable && !!box && !!unclipped && !busy && !waiting;
  const supports = (op: string) => canEdit && selected!.supportedOperations.includes(op);
  const props = selection?.properties;
  const direction = selection?.textDirection;
  const paddingSource = canvasPadding(sourcePhase, source, selectedId, direction);
  const padding =
    supports("setPadding") &&
    (selected!.widgetType === "Padding" || (selected!.widgetType === "Container" && !propValue(props, "margin"))) &&
    paddingSource !== "hide"
      ? paddingSource.edges
      : undefined;
  const paddingDirectional = paddingSource !== "hide" && paddingSource.directional;
  const parent = selected?.parentRuntimeId ? records[selected.parentRuntimeId] : undefined;
  const axis = parent && reorderAxis[parent.widgetType];
  const canReorder = canEdit && !!axis && !!parent?.supportedOperations.includes("reorderChild") && parent.children.length > 1 && !moveReason(selected!, parent, records, known);
  const canMove = supports("setPosition") && canvasMove(sourcePhase, source, selectedId);
  const isPositioned = selected?.widgetType === "Positioned";
  const positionedResize = isPositioned && supports("setPosition") ? canvasPositionedResize(sourcePhase, source, selectedId) : undefined;
  const resizeAxes = positionedResize
    ? { width: positionedResize.width, height: positionedResize.height }
    : !isPositioned && supports("setSize") ? canvasResize(sourcePhase, source, selectedId) : { width: false, height: false };
  // Handles on something this small would be all there is to see of it.
  const small = !!box && tooSmall(box, scale);
  const canResize = !small && (resizeAxes.width || resizeAxes.height);
  const radius = supports("setRadius") && box && !small && box.w >= 24 && box.h >= 24 ? canvasRadius(sourcePhase, source, selectedId) : undefined;

  /** Widgets the selection may be dragged into: they take moved widgets, are laid out, share its file and are not inside it. */
  const dropTargets = (dragId: string): DropTarget[] => {
    const dragged = records[dragId];
    if (!dragged?.source || !dragged.createdByLocalProject) return [];
    if (parent && moveReason(dragged, parent, records, known)) return [];
    const inside = (id: string) => {
      for (let r: typeof dragged | undefined = records[id]; r; r = r.parentRuntimeId ? records[r.parentRuntimeId] : undefined) {
        if (r.runtimeId === dragId) return true;
      }
      return false;
    };
    const out: DropTarget[] = [];
    for (const r of Object.values(records)) {
      if (!r.supportedOperations.includes("moveWidget") || !r.source || r.source.file !== dragged.source.file || inside(r.runtimeId)) continue;
      const rect = rectOf(r.runtimeId);
      if (!rect || rect.w <= 0 || rect.h <= 0) continue;
      const ax = reorderAxis[r.widgetType];
      const p = placesOf(r, records, known);
      if (p.reason) continue;
      const slots = placeSlots(p, rectOf);
      out.push({ id: r.runtimeId, type: r.widgetType, rect, axis: ax, slots, reversed: ax ? axisReversed(r.children.map(rectOf), ax) : false });
    }
    return out;
  };

  const toLogical = (e: { clientX: number; clientY: number }): Point => {
    const r = root.current!.getBoundingClientRect();
    return pointerToApp({ x: r.left, y: r.top }, { x: e.clientX, y: e.clientY }, scale);
  };
  const targetAt = (p: Point) => nextClick(clickOrder(records, rects, p, view), aimedId);
  const hoverAt = (p: Point | undefined) => {
    const order = p ? clickOrder(records, rects, p, view) : [];
    setSharedHover(nextClick(order, aimedId), "canvas");
    const hit = p && hitTest(records, rects, p);
    const insert = hit && innermostFirst(sameRectChain(records, rects, hit), aimedId);
    setUnder((u) => (u?.insert === insert && u?.first === order[0] ? u : { insert, first: order[0] }));
  };
  const rectOf = (id: string | null | undefined) => (id && rects[id] ? toRect(rects[id].box) : undefined);
  const siblingRects = (exclude: string) =>
    (parent?.children ?? []).filter((c) => c !== exclude).map(rectOf).filter((r): r is Rect => !!r);

  const capture = (pointerId: number, on: boolean) => {
    try {
      if (on) root.current?.setPointerCapture(pointerId);
      else root.current?.releasePointerCapture(pointerId);
    } catch {
      // Not an active pointer (replayed test input): moves still bubble to the overlay.
    }
  };

  const startHandle = (e: ReactPointerEvent, next: Drag) => {
    e.stopPropagation();
    capture(e.pointerId, true);
    setDrag(next);
  };

  /** A move gesture for the selected Positioned, starting at [p]. */
  const startMove = (p: Point): Drag | undefined => {
    if (!box || !selectedId) return undefined;
    const stackRecord = nearestAncestor(records, selectedId, "Stack");
    const stack = rectOf(stackRecord?.runtimeId);
    if (!stack) return undefined;
    const from: Offsets = {};
    for (const side of ["left", "top", "right", "bottom"] as const) {
      const v = parseNumber(propValue(props, side));
      if (v !== undefined) from[side] = v;
    }
    const others = (stackRecord?.children ?? [])
      .filter((c) => c !== selectedId)
      .map(rectOf)
      .filter((r): r is Rect => !!r);
    return {
      kind: "move", id: selectedId, start: p, box, stack, from,
      xs: snapTargets([stack, ...others], "x"), ys: snapTargets([stack, ...others], "y"),
      dx: 0, dy: 0, guides: [], active: false,
    };
  };

  commitNudge.current = () => {
    window.clearTimeout(nudgeTimer.current);
    nudgeTimer.current = undefined;
    const d = dragRef.current;
    if (d?.kind !== "move" || !d.nudge) return;
    setDrag(undefined);
    const release = releaseDrag(d);
    if (release.kind === "sequence") applySequence(release.id, release.ops);
  };

  nudge.current = (dx, dy) => {
    if (!canMove || !box || !selectedId) return false;
    const current = dragRef.current;
    if (current && !(current.kind === "move" && current.nudge)) return false;
    const base = current ?? startMove({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
    if (base?.kind !== "move") return false;
    setDrag({ ...base, dx: base.dx + dx, dy: base.dy + dy, active: true, guides: [], nudge: true });
    window.clearTimeout(nudgeTimer.current);
    nudgeTimer.current = window.setTimeout(() => commitNudge.current(), NUDGE_IDLE_MS);
    return true;
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    // A pending nudge burst is written before a new gesture can replace it.
    if (dragRef.current?.kind === "move" && dragRef.current.nudge) commitNudge.current();
    const p = toLogical(e);
    down.current = { p, target: targetAt(p) };
    capture(e.pointerId, true);
    if (waiting) {
      // A drag from here would move the widget before it.
      down.current.early = true;
      return;
    }
    if (!box || !contains(box, p) || !selectedId) return;
    const move = canMove ? startMove(p) : undefined;
    if (move) {
      setDrag(move);
    } else if (parent && canEdit) {
      const targets = dropTargets(selectedId);
      if (!canReorder && !targets.length) return;
      const along = axis ?? "y";
      const order = placesOf(parent, records, known);
      const index = order.places[placeIndex(order, selectedId)]?.rank ?? 0;
      setDrag({
        kind: "reorder", id: selectedId, parentId: parent.runtimeId, start: p, box, axis: along,
        siblings: placeSlots(order, rectOf, selectedId),
        reversed: axisReversed(parent.children.map(rectOf), along),
        index, target: index,
        delta: 0, active: false, reorderable: canReorder, targets,
      });
    }
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = toLogical(e);
    const current = dragRef.current;
    if (!current) {
      hoverAt(p);
      return;
    }
    setDrag(moveDrag(current, p, e, scale), true);
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    const pressed = down.current;
    down.current = undefined;
    setDrag(undefined);
    capture(e.pointerId, false);
    if (!isDragging(d)) {
      if (!pressed) return;
      const p = toLogical(e);
      beforeClick.current = aimedId;
      if (pressed.early && Math.hypot(p.x - pressed.p.x, p.y - pressed.p.y) * scale > DRAG_START_PX && stillSelecting()) return;
      if (e.altKey) {
        // Alt-click: the next widget under the same point, behind or around the current one.
        const stack = hitStack(records, rects, pressed.p);
        const next = stack[(stack.indexOf(aimedId ?? "") + 1) % stack.length];
        if (next) select(next);
      } else if (pressed.target) {
        select(pressed.target);
      }
      return;
    }
    const release = releaseDrag(d);
    if (release.kind === "sequence") {
      applySequence(release.id, release.ops);
    } else if (release.kind === "operation") {
      useEditor.getState().requestApply(anchored(release.operation, records, known));
    }
  };

  /**
   * Double-click on a text or on a button: type over its words right there.
   * Anywhere else: one level into the selection, toward the widget under the pointer.
   */
  const onDoubleClick = (e: ReactMouseEvent) => {
    const stack = hitStack(records, rects, toLogical(e));
    // The second of the two clicks may have gone on to the next widget here.
    const from = beforeClick.current && stack.includes(beforeClick.current) ? beforeClick.current : aimedId;
    beforeClick.current = undefined;
    if (hasWords(stack[0])) return editText(stack[0]);
    if (!from || !aimedId) return;
    const inside = stack.filter((id) => ancestorIds(records, id).includes(from));
    const child = inside.find((id) => records[id]?.parentRuntimeId === from) ?? inside[inside.length - 1];
    if (child && child !== aimedId) select(child);
    // Nothing further in: back to the one the first click chose.
    else if (!child && from !== aimedId) select(from);
  };

  /** Right-click: the menu for the widget under the pointer (the selection, if it is under it). */
  const onContextMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    const p = toLogical(e);
    // On one of several: the menu for all of them.
    const held = several && hitStack(records, rects, p).find((x) => several.includes(x));
    if (held) return showMenu(e.clientX, e.clientY, held);
    const id = aimedId && hitStack(records, rects, p).includes(aimedId) ? aimedId : targetAt(p);
    if (!id) return;
    select(id);
    showMenu(e.clientX, e.clientY, id);
  };

  /**
   * The browser took the pointer away (touch scroll, window blur, capture lost):
   * drop the gesture without writing anything. After a normal pointerup the
   * drag is already cleared, so the trailing lostpointercapture is a no-op.
   */
  const cancelGesture = () => {
    setDrag(undefined);
    down.current = undefined;
  };

  const hoverRect = hover && hover !== selectedId && !drag ? rectOf(hover) : undefined;
  // Every other widget built by the selected widget's code: a shared edit changes these too.
  const shared = sharedCount(selected);
  const copies = !selectedHidden && shared && selected?.source && !drag
    ? Object.values(records)
        .filter((r) => r.runtimeId !== selectedId && r.source && r.source.file === selected.source!.file && r.source.line === selected.source!.line && r.source.column === selected.source!.column)
        .map((r) => rectOf(r.runtimeId))
        .filter((r): r is Rect => !!r)
    : [];
  const cursor =
    drag?.kind === "move" || drag?.kind === "reorder"
      ? drag.active ? "grabbing" : "default"
      : box && (hover === selectedId || (hoverSource === "canvas" && under?.first === selectedId)) && (canMove || canReorder || (canEdit && !!parent && !!selected?.createdByLocalProject && !moveReason(selected, parent, records, known))) ? "grab" : "default";

  // A "+" at each end of a small button would hide the button.
  const underId = hoverSource === "canvas" ? under?.insert : hover;
  const underBox = rectOf(underId);
  const underSmall = !!underBox && !!records[underId!]?.children.length && tooSmall(underBox, scale);

  const visuals = dragVisuals(drag, scale);
  const reorder = drag?.kind === "reorder" && drag.active ? drag : undefined;
  const intoType = reorder?.into ? records[reorder.into.id]?.widgetType : undefined;

  // Several: each has its outline, and one label is for all.
  const outlines = (several ?? []).flatMap((id) => (rects[id] && !isClippedAway(rects[id]) ? [toRect(rects[id].visible)] : []));
  const group = unionRect(outlines);

  // A previewed edit of this widget is not in the source yet: say so where the eye is.
  const pendingLabel = pendingPreview && pendingPreview.runtimeId === (several ? aimedId : selectedId) && pendingPreview.result.ok && pendingPreview.result.edits.length > 0
    ? `${applyingPreview ? "Applying…" : "Not applied yet"} · ${pendingPreview.label}`
    : undefined;
  const label =
    visuals.label ??
    pendingLabel ??
    (several && `${several.length} widgets`) ??
    (selected && box && outlined
      ? `${selected.widgetType} · ${Math.round(box.w)} × ${Math.round(box.h)}${shared ? ` · ${shared} copies` : selected.editable ? "" : selected.editKind === "custom" ? " · your own widget" : " · can't be changed here"}`
      : undefined);
  const labelled = group ?? (!!selectedLayout && outlined && !drag ? toRect(selectedLayout.visible) : undefined);
  const labelAt = frame && labelled && label ? placeLabel(labelled, label, contentRects(records, rects, several ? aimedId : selectedId), frame) : undefined;
  // While dragging it follows the outline, which is what the eye is on.
  const chip = (!drag && insertVisuals.label) || visuals.dropTarget ? undefined : label;
  const resizeOthers = () => {
    const parentRect = rectOf(parent?.runtimeId);
    return [...(parentRect ? [parentRect] : []), ...siblingRects(selectedId!)];
  };

  return (
    <div
      ref={root}
      className="absolute inset-0 rounded-[inherit] select-none"
      style={{ cursor }}
      data-testid="canvas-overlay"
      data-scale={scale}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancelGesture}
      onLostPointerCapture={cancelGesture}
      onPointerLeave={() => !dragRef.current && hoverAt(undefined)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
      <ImpactLayer rects={rects} scale={scale} />
      <HoverLayer rect={hoverRect} scale={scale} />
      {!drag && !selectedHidden && <ParentLayer rect={rectOf(several ? records[several[0]]?.parentRuntimeId : parent?.runtimeId)} scale={scale} />}
      <OriginLayer rect={reorder?.box} scale={scale} />
      {copies.map((r, i) => (
        <div key={i} data-testid="shared-copy" aria-hidden className="pointer-events-none absolute border border-dashed border-warning" style={px(r, scale)} />
      ))}
      <SelectionLayer visible={outlined ? toRect(selectedLayout.visible) : undefined} scale={scale} />
      {outlines.map((r, i) => <SelectionLayer key={i} visible={r} scale={scale} />)}
      {box && (() => {
        const gesture = drag?.kind === "padding" ? drag : undefined;
        const protocol = gesture?.value ?? padding;
        const directionalNow = gesture ? gesture.directional : paddingDirectional;
        const directionNow: RuntimeDirection | undefined = gesture
          ? gesture.direction === "physical" ? undefined : gesture.direction
          : direction === "ltr" || direction === "rtl" ? direction : undefined;
        const physical = protocol ? physicalEdges(protocol, directionalNow, directionNow) : undefined;
        const sideLabel = (side: "left" | "top" | "right" | "bottom") => edgeLabel(side, directionalNow, directionNow);
        const sideValue = (side: "left" | "top" | "right" | "bottom") => protocol?.[logicalEdge(side, directionalNow, directionNow) ?? side];
        return (
        <HandlesLayer
          box={box}
          bands={!gesture && looksDrafted ? undefined : physical}
          padding={gesture ? undefined : physical}
          paddingFits={physical && paddingRoom(box, physical, scale)}
          labels={physical ? { left: sideLabel("left"), right: sideLabel("right"), top: sideLabel("top"), bottom: sideLabel("bottom") } : undefined}
          values={physical ? { left: sideValue("left"), right: sideValue("right"), top: sideValue("top"), bottom: sideValue("bottom") } : undefined}
          active={gesture?.side}
          resizable={!drag && canResize ? resizeAxes : undefined}
          scale={scale}
          onPadding={(side, e) => {
            if (!padding || !selectedId || !source) return;
            const known = direction === "ltr" || direction === "rtl" ? direction : undefined;
            const logical = logicalEdge(side, paddingDirectional, known);
            if (!logical) return;
            startHandle(e, {
              kind: "padding", id: selectedId, side, logical, directional: paddingDirectional,
              direction: paddingDirectional ? (direction === "rtl" ? "rtl" : "ltr") : "physical",
              sourceSeq: source.seq, start: toLogical(e), box, from: padding, value: padding,
            });
          }}
          onResize={(which, e) => {
            const others = resizeOthers();
            startHandle(e, {
              kind: "resize", id: selectedId!, start: toLogical(e), box,
              width: which !== "height", height: which !== "width",
              xs: snapTargets(others, "x"), ys: snapTargets(others, "y"), rect: box, guides: [],
              positioned: positionedResize?.values,
            });
          }}
        />
        );
      })()}
      {box && selectedId && (drag?.kind === "radius" || (!drag && radius !== undefined)) && (
        <RadiusHandle
          box={box}
          radius={drag?.kind === "radius" ? drag.value : radius!}
          dragging={drag?.kind === "radius"}
          scale={scale}
          onStart={(e) => startHandle(e, { kind: "radius", id: selectedId, start: toLogical(e), box, from: radius!, value: radius! })}
        />
      )}
      {!drag && !busy && !paletteOpen && !several &&
        !underSmall && plusSpots(records, rects, underId, scale, known).map((s) => (
          <InsertPlus
            key={s.key}
            x={s.x}
            y={s.y}
            scale={scale}
            label={s.position === "inside" ? `Insert into ${records[s.recordId]?.widgetType}` : `Insert ${s.position} ${records[s.recordId]?.widgetType}`}
            onOpen={(r) => usePalette.getState().show(s.recordId, { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, s.position)}
          />
        ))}
      <GhostLayer ghost={visuals.ghost} scale={scale} />
      <DropTargetFrame rect={visuals.dropTarget} scale={scale} name={intoType} />
      <DropIndicator rect={visuals.insertion} scale={scale} />
      <GuidesLayer guides={drag?.kind === "resize" || drag?.kind === "move" ? drag.guides : []} scale={scale} />
      {/* A palette preview brings its own label at the same corner; one chip at a time. */}
      {(!frame || !labelled) && <LabelChip anchor={group ?? (box && (visuals.ghost ?? box))} label={chip} scale={scale} />}
      {reorder && visuals.ghost && selected && (
        <div
          data-testid="drag-chip"
          className="pointer-events-none absolute flex items-center gap-1.5 rounded-md border border-border-strong bg-panel px-2 py-1 text-[12px] font-medium text-foreground shadow-popover"
          style={{ left: (visuals.ghost.x + visuals.ghost.w / 2) * scale + 8, top: (visuals.ghost.y + visuals.ghost.h / 2) * scale + 8 }}
        >
          <span aria-hidden className="codicon codicon-gripper text-[13px]! text-muted-foreground" />
          {selected.widgetType}
        </div>
      )}
      {!drag && insertVisuals.line && <DropIndicator rect={insertVisuals.line} scale={scale} />}
      {!drag && insertVisuals.outline && (
        <div data-testid="insert-preview" className="pointer-events-none absolute border-2 border-dashed border-guide" style={px(insertVisuals.outline, scale)} />
      )}
      {!drag && <LabelChip anchor={insertVisuals.anchor} label={insertVisuals.label} scale={scale} />}
      </div>
      {/* Not cut off by the picture: it may be beside it. */}
      {labelAt && <LabelChip at={labelAt} label={chip} scale={scale} />}
      <TextOnCanvas scale={scale} frame={frame} />
    </div>
  );
}

/** Keeps the inspector's Move widget card in step with an active canvas move. */
function useMoveSummarySync(drag: Drag | undefined, records: Record<string, WidgetRecord>, selectedId: string | undefined, known: FileLists | undefined) {
  const reorder = drag?.kind === "reorder" && drag.active ? drag : undefined;
  const selected = selectedId ? records[selectedId] : undefined;
  const summary: MoveSummary | undefined =
    reorder && selected
      ? {
          widget: selected.widgetType,
          from: records[reorder.parentId]?.widgetType ?? "parent",
          to: reorder.into ? records[reorder.into.id]?.widgetType : reorder.reorderable === false ? undefined : records[reorder.parentId]?.widgetType,
          position: reorder.into
            ? gapText(placesOf(records[reorder.into.id], records, known), records, reorder.into.index)
            : reorder.reorderable === false
              ? undefined
              : `Position ${reorder.target + 1} of ${reorder.siblings.length + 1}`,
          note: reorder.into || reorder.reorderable !== false ? undefined : "Drop into a Row, Column or empty box",
        }
      : undefined;
  const key = summary ? JSON.stringify(summary) : "";
  useEffect(() => {
    useMoveSummary.getState().set(key ? (JSON.parse(key) as MoveSummary) : undefined);
  }, [key]);
  useEffect(() => () => useMoveSummary.getState().set(undefined), []);
}
