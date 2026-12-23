import type { WidgetRecord } from "@widgetloom/protocol";
import type { ImplementedOperation } from "@widgetloom/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { useContextMenu } from "../context-menu/ContextMenu";
import { fileLists } from "../insertion/positions";
import { useHover } from "../state/hover";
import { notShowingReason } from "../state/painted";
import { extendRange, selectRange, toggleSelected } from "../state/several";
import { severalText, useEditor } from "../store";
import { send } from "../vscode";
import { acceptsInside, dragReason, layerDrop, stepMove, type DropZone } from "./dnd";
import { LayerRow } from "./LayerRow";
import { useReveal } from "./reveal";
import { ancestorIds, flattenTree, treeKey } from "./treeModel";
import { useLabels } from "./useLabels";

/**
 * The widget tree: search, collapse, hover shared with the canvas, keyboard
 * navigation (one tab stop, arrows move; WAI-ARIA tree pattern) and the
 * widget context menu.
 */
export function LayersPanel() {
  const rootIds = useEditor((s) => s.rootIds);
  const records = useEditor((s) => s.records);
  const selectedId = useEditor((s) => s.selection?.runtimeId);
  const several = useEditor((s) => s.several);
  const select = useEditor((s) => s.select);
  const hover = useHover((s) => (s.source === "canvas" ? s.id : undefined));
  const setHover = useHover((s) => s.set);
  const showMenu = useContextMenu((s) => s.show);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [editableOnly, setEditableOnly] = useState(false);
  const [focused, setFocused] = useState<string>();
  const [dragId, setDragId] = useState<string>();
  const [drop, setDrop] = useState<{ overId: string; zone: DropZone; reason?: string }>();
  const [moveNote, setMoveNote] = useState<string>();
  const busy = useEditor((s) => s.busy);
  const known = fileLists(useEditor((s) => s.sourceInfo), records);
  const apply = (operation: ImplementedOperation) => useEditor.getState().requestApply(operation);
  const endDrag = () => {
    setDragId(undefined);
    setDrop(undefined);
  };
  const rowEls = useRef(new Map<string, HTMLDivElement>());
  const labels = useLabels();

  // Whatever gets selected (canvas, device, breadcrumb) is revealed in the tree.
  useEffect(() => {
    if (!selectedId) return;
    const hidden = ancestorIds(records, selectedId).filter((id) => collapsed.has(id));
    if (hidden.length) {
      setCollapsed((prev) => {
        const next = new Set(prev);
        for (const id of hidden) next.delete(id);
        return next;
      });
    }
    // Only when the selection or the tree changes: collapsing the selection's parent afterwards is allowed.
  }, [selectedId, records]);

  const rows = useMemo(() => flattenTree(records, rootIds, { collapsed, filter, editableOnly, labels }), [records, rootIds, collapsed, filter, editableOnly, labels]);
  const searching = filter.trim() !== "" || editableOnly;
  const reveal = useReveal({ rowEls, records, selectedId, rows, searching });
  const visible = (id: string | undefined) => !!id && rows.some((r) => r.id === id);
  const tabStop = visible(focused) ? focused : visible(selectedId) ? selectedId : rows[0]?.id;

  const toggle = (id: string) => {
    reveal.userMoved();
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  const focusRow = (id: string) => {
    setFocused(id);
    // The browser would scroll it under the search box, which stays at the top.
    rowEls.current.get(id)?.focus({ preventScroll: true });
    reveal.show(id);
    if (id !== selectedId) reveal.userMoved();
  };
  const openMenu = (id: string, x: number, y: number) => {
    // On one of several: the menu is for all of them.
    if (!several?.includes(id)) select(id);
    showMenu(x, y, id);
  };

  if (rootIds.length === 0) {
    return <p className="px-4 py-3 text-xs text-muted-foreground">The widget tree of your app appears here once it is running.</p>;
  }

  return (
    <div ref={reveal.root} className="flex min-h-full flex-col">
      <div ref={reveal.header} className="sticky top-0 z-10 flex items-center gap-1 bg-panel px-3 pt-0.5 pb-1.5">
        <div className="relative min-w-0 flex-1">
          <span aria-hidden className="codicon codicon-search pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[13px]! text-muted-foreground" />
          <input
            type="search"
            aria-label="Search widgets"
            placeholder="Search widgets, text or files"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filter) {
                e.stopPropagation();
                setFilter("");
              } else if (e.key === "ArrowDown" && rows[0]) {
                e.preventDefault();
                focusRow(rows.find((r) => r.match)?.id ?? rows[0].id);
              }
            }}
            className="h-7 w-full rounded-md border border-input-border bg-input pr-1 pl-7 text-[12px] text-foreground outline-none placeholder:text-faint focus:border-primary"
          />
        </div>
        <IconButton
          icon={editableOnly ? "filter-filled" : "filter"}
          label="Editable only"
          tooltip="Show only widgets you can edit here"
          pressed={editableOnly}
          align="end"
          onClick={() => setEditableOnly(!editableOnly)}
        />
        <IconButton
          icon="collapse-all"
          label="Collapse all"
          align="end"
          disabled={searching}
          onClick={() => {
            reveal.userMoved();
            setCollapsed(new Set(Object.values(records).filter((r) => r.children.length && !rootIds.includes(r.runtimeId)).map((r) => r.runtimeId)));
          }}
        />
      </div>

      <div
        role="tree"
        aria-label="Widget tree"
        aria-multiselectable
        className="flex-1 pb-2 text-[13px]"
        onKeyDown={(e) => {
          const id = (e.target as HTMLElement).closest<HTMLElement>("[role=treeitem]")?.dataset.id;
          if (!id) return;
          const done = () => {
            e.preventDefault();
            e.stopPropagation();
          };
          if (e.key === "Enter" || e.key === " ") {
            done();
            if (e.ctrlKey || e.metaKey) return setMoveNote(toggleSelected(id));
            setMoveNote(undefined);
            return select(id);
          }
          if (e.key === "F12") {
            done();
            return send({ kind: "revealSource", runtimeId: id });
          }
          if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            done();
            const { focus, reason } = extendRange(id, e.key === "ArrowUp" ? -1 : 1, visible);
            setMoveNote(reason);
            if (focus) focusRow(focus);
            return;
          }
          if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            done();
            if (several) return setMoveNote(severalText(several.length));
            const hidden = notShowingReason(useEditor.getState(), id);
            if (hidden) return setMoveNote(hidden);
            const result = busy ? { ok: false as const, reason: "Wait for the current change to finish" } : stepMove(records, id, e.key === "ArrowUp" ? -1 : 1, known);
            if (!result.ok) return setMoveNote(result.reason);
            setMoveNote(undefined);
            if (result.operation) apply(result.operation);
            return;
          }
          if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
            done();
            const r = rowEls.current.get(id)?.getBoundingClientRect();
            return openMenu(id, r ? r.left + 24 : 0, r ? r.bottom : 0);
          }
          const result = treeKey(rows, records, id, e.key);
          if (!result) return;
          done();
          if ("focus" in result) focusRow(result.focus);
          else toggle(result.toggle);
        }}
      >
        {rows.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">No widgets match.</p>}
        {rows.map((row) => (
          <LayerRow
            key={row.id}
            ref={(el) => {
              if (el) rowEls.current.set(row.id, el);
              else rowEls.current.delete(row.id);
            }}
            row={row}
            record={records[row.id]}
            label={labels[row.id]}
            selected={several ? several.includes(row.id) : row.id === selectedId}
            highlighted={row.id === hover}
            tabbable={row.id === tabStop}
            onToggle={() => toggle(row.id)}
            onFocus={() => setFocused(row.id)}
            // Shift would select the text of the rows in between.
            onMouseDown={(e) => {
              if (e.shiftKey) e.preventDefault();
            }}
            onClick={(e) => {
              if (e.shiftKey || e.ctrlKey || e.metaKey) {
                setMoveNote(e.shiftKey ? selectRange(row.id, visible) : toggleSelected(row.id));
                return focusRow(row.id);
              }
              setMoveNote(undefined);
              select(row.id);
            }}
            onDoubleClick={(e) => {
              if (!e.shiftKey && !e.ctrlKey && !e.metaKey) send({ kind: "revealSource", runtimeId: row.id });
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu(row.id, e.clientX, e.clientY);
            }}
            onMouseEnter={() => setHover(row.id, "layers")}
            onMouseLeave={() => setHover(undefined, "layers")}
            draggable={!busy && !dragReason(records[row.id], records)}
            onDragStart={(e) => {
              if (several) {
                e.preventDefault();
                return setMoveNote(severalText(several.length));
              }
              setDragId(row.id);
              e.dataTransfer?.setData("application/x-widgetloom-widget", row.id);
              if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (!dragId) return;
              const zone = zoneAt(e.currentTarget.getBoundingClientRect(), e.clientY, records[row.id]);
              const result = layerDrop(records, dragId, row.id, zone, known);
              setDrop({ overId: row.id, zone, reason: result.ok ? undefined : result.reason });
              // Only a valid target accepts the drop; elsewhere the browser shows "not allowed".
              if (result.ok) e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = result.ok ? "move" : "none";
            }}
            onDragLeave={() => setDrop((d) => (d?.overId === row.id ? undefined : d))}
            onDrop={(e) => {
              e.preventDefault();
              const id = dragId;
              endDrag();
              if (!id || busy) return;
              const result = layerDrop(records, id, row.id, zoneAt(e.currentTarget.getBoundingClientRect(), e.clientY, records[row.id]), known);
              if (result.ok && result.operation) apply(result.operation);
            }}
            onDragEnd={endDrag}
            drop={drop?.overId === row.id && drop.overId !== dragId ? { zone: drop.zone, invalid: !!drop.reason } : undefined}
          />
        ))}
      </div>
      <p ref={reveal.footer} role="status" aria-live="polite" className={drop?.reason || moveNote ? "sticky bottom-0 border-t border-border bg-panel px-3 py-1.5 text-[11px] text-destructive" : "sr-only"}>
        {drop?.reason ?? moveNote ?? ""}
      </p>
    </div>
  );
}

/** Top quarter: before; bottom quarter: after; the middle: inside, for rows that take moved widgets. */
function zoneAt(r: { top: number; height: number }, y: number, record: WidgetRecord | undefined): DropZone {
  const f = (y - r.top) / r.height;
  if (record && acceptsInside(record) && f > 0.25 && f < 0.75) return "inside";
  return f < 0.5 ? "before" : "after";
}
