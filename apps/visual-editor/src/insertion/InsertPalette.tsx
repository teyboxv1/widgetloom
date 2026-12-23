import type { ImplementedOperation, WidgetRecord } from "@widgetloom/protocol";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ComponentIcon } from "@/components/ui/component-icon";
import { readOnlyReason } from "../context-menu/actions";
import { useView } from "../state/view";
import { refuseSeveral, useEditor, wantedId } from "../store";
import { send } from "../vscode";
import { componentItems, loadRecent, matches, paletteGroups, paletteItems, rememberRecent, type PaletteItem } from "./catalog";
import { componentReason, insertReason, insertTarget, wrapReason, type InsertPosition } from "./compat";
import { focusWhenInserted } from "./focusInserted";
import { fileLists } from "./positions";
import { usePalette, type Anchor, type InsertPreview } from "./state";

const positions: { id: InsertPosition; label: string }[] = [
  { id: "before", label: "Before" },
  { id: "after", label: "After" },
  { id: "inside", label: "Inside" },
];

/** Screen box of [runtimeId] on the canvas, or a point near the top centre of the window. */
export function selectionAnchor(runtimeId: string): Anchor {
  const overlay = document.querySelector<HTMLElement>("[data-testid=canvas-overlay]")?.getBoundingClientRect();
  const box = useEditor.getState().layout?.rects[runtimeId]?.box;
  const s = useView.getState().scale;
  if (!overlay || !box) {
    const x = window.innerWidth / 2;
    const y = window.innerHeight / 4;
    return { left: x, right: x, top: y, bottom: y };
  }
  const left = overlay.left + box[0] * s;
  const top = overlay.top + box[1] * s;
  return { left, top, right: left + box[2] * s, bottom: top + box[3] * s };
}

/**
 * Where a [w]×[h] palette goes next to [a] without covering it: to the right,
 * else the left, else below, else above; clamped to the window.
 */
export function placeBeside(a: Anchor, w: number, h: number, win: { w: number; h: number }, gap = 8): { x: number; y: number } {
  const clampX = (x: number) => Math.max(4, Math.min(x, win.w - w - 4));
  const clampY = (y: number) => Math.max(4, Math.min(y, win.h - h - 4));
  if (a.right + gap + w <= win.w - 4) return { x: a.right + gap, y: clampY(a.top) };
  if (a.left - gap - w >= 4) return { x: a.left - gap - w, y: clampY(a.top) };
  if (a.bottom + gap + h <= win.h - 4) return { x: clampX(a.left), y: a.bottom + gap };
  if (a.top - gap - h >= 4) return { x: clampX(a.left), y: a.top - gap - h };
  return { x: clampX(a.right + gap), y: clampY(a.top) };
}

/** Opens the palette at the selection, when there is one; [choose] is a palette item id to make active. */
export function openPalette(position?: InsertPosition, query?: string, choose?: string) {
  if (refuseSeveral()) return;
  const id = wantedId(useEditor.getState());
  if (!id) return;
  usePalette.getState().show(id, selectionAnchor(id), position, query, choose);
}

interface Row {
  item: PaletteItem;
  group: string;
  disabled?: string;
  operation?: ImplementedOperation;
  preview?: InsertPreview;
}

/**
 * The insert palette (I or /): search, recents, before / after / inside,
 * standard components, the project's own components, and wrap. The right
 * pane shows the code the highlighted option writes. Every enabled option is one typed operation the engine already
 * implements; options it would refuse are disabled with its reason. Indices
 * follow the latest tree while the palette is open.
 */
export function InsertPalette() {
  const open = usePalette((s) => s.open);
  const record = useEditor((s) => (open ? s.records[open.runtimeId] : undefined));
  // The widget went away (refresh, edit): nothing left to insert next to.
  useEffect(() => {
    if (open && !record) usePalette.getState().close();
  }, [open, record]);
  if (!open || !record) return null;
  return <Palette key={open.runtimeId} record={record} anchor={open.anchor} initial={open.position} initialQuery={open.query} chooseId={open.choose} />;
}

function Palette({ record, anchor, initial, initialQuery = "", chooseId }: { record: WidgetRecord; anchor: Anchor; initial?: InsertPosition; initialQuery?: string; chooseId?: string }) {
  const records = useEditor((s) => s.records);
  const busy = useEditor((s) => s.busy);
  const sourceInfo = useEditor((s) => s.sourceInfo);
  const project = useEditor((s) => s.projectComponents);
  const { close, setPreview } = usePalette.getState();
  const listId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [recent] = useState(loadRecent);
  const known = fileLists(sourceInfo, records);
  const available = (p: InsertPosition) => !insertTarget(record, records, p, known).reason;
  const [position, setPosition] = useState<InsertPosition>(
    // After by default (the wireframe's choice), then inside, then before.
    () => (initial && available(initial) ? initial : (["after", "inside", "before"] as const).find(available) ?? initial ?? "after"),
  );
  // The option chosen with the pointer or the arrow keys; none on opening.
  const [active, setActive] = useState<number>();
  // The row under the pointer, even a disabled one, so the code pane can show why.
  const [hover, setHover] = useState<number | undefined>();
  const items = useMemo(() => [...paletteItems, ...componentItems(project?.components ?? [])], [project]);

  // Opened beside a widget that is not selected (a "+" on the canvas): select it,
  // so its file is inspected and what can't be done is known before inserting.
  useEffect(() => {
    if (useEditor.getState().several || useEditor.getState().selection?.runtimeId !== record.runtimeId) useEditor.getState().select(record.runtimeId);
  }, [record.runtimeId]);

  // The Project group lists the package of this widget's file; ask once per opening.
  useEffect(() => {
    send({ kind: "listComponents", runtimeId: record.runtimeId });
  }, [record.runtimeId]);
  const [pos, setPos] = useState({ x: anchor.right, y: anchor.top });

  const place = insertTarget(record, records, position, known);
  // The engine's import check is per file: only trusted when the receiver is in the inspected file.
  const inspected = sourceInfo?.ok && sourceInfo.runtimeId === record.runtimeId ? sourceInfo : undefined;
  const sameFile = place.target && place.target.parent.source?.file && place.target.parent.source.file === record.source?.file;
  const materialImport = inspected && sameFile ? inspected.materialImport : undefined;
  const busyReason = busy ? "Wait for the current change to finish" : undefined;
  const wrapBlocked = readOnlyReason(record) ?? (record.supportedOperations.includes("wrapWidget") ? undefined : `This ${record.widgetType} can't be wrapped here. Wrap it in the code.`);

  const rowFor = (item: PaletteItem, group: string): Row => {
    if (item.kind === "component") {
      if (!place.target) return { item, group, disabled: place.reason };
      const { parent, index, anchor } = place.target;
      const { className, libraryUri } = item.component;
      return {
        item,
        group,
        disabled: componentReason(item.component, parent) ?? busyReason,
        operation: { type: "insertWidget", parentWidgetId: parent.runtimeId, index, anchor, template: "component", className, libraryUri },
        preview: { kind: "insert", parentId: parent.runtimeId, index, label: className },
      };
    }
    if (item.kind === "insert") {
      if (!place.target) return { item, group, disabled: place.reason };
      const { parent, index, anchor } = place.target;
      const reason = insertReason(item.template, parent, materialImport) ?? busyReason;
      return {
        item,
        group,
        disabled: reason,
        operation: { type: "insertWidget", parentWidgetId: parent.runtimeId, index, anchor, template: item.template },
        preview: { kind: "insert", parentId: parent.runtimeId, index, label: item.label },
      };
    }
    const reason = wrapBlocked ?? wrapReason(item.wrapper, record, records) ?? busyReason;
    return {
      item,
      group,
      disabled: reason,
      operation: { type: "wrapWidget", widgetId: record.runtimeId, wrapper: item.wrapper },
      preview: { kind: "wrap", id: record.runtimeId, wrapper: item.wrapper },
    };
  };

  // Rows (and their indices) derive from the live tree on every render, so a
  // reload that moves siblings while the palette is open is reflected before Apply.
  const rows = useMemo(() => {
    const found = items.filter((i) => matches(i, query));
    const out: Row[] = [];
    if (!query) {
      for (const id of recent) {
        const item = items.find((i) => i.id === id);
        if (item) out.push(rowFor(item, "Recent"));
      }
    }
    for (const group of paletteGroups) {
      for (const item of found.filter((i) => i.group === group)) out.push(rowFor(item, group));
    }
    return out;
    // rowFor reads the values listed here.
  }, [query, recent, position, records, busy, materialImport, record, items, sourceInfo]);

  // Opened with an item chosen (sidebar → Standard): start on it.
  const [chosen] = useState(() => chooseId);
  useEffect(() => {
    if (!chosen) return;
    const at = rows.findIndex((r) => r.item.id === chosen);
    if (at >= 0) setActive(at);
    // Only when the palette opens.
  }, [chosen]);

  const enabled = rows.map((r, i) => (r.disabled ? -1 : i)).filter((i) => i >= 0);
  // A chosen option that is disabled stays shown (with its reason) instead of silently picking another one.
  const picked = active === undefined ? undefined : rows[active];
  const chosenBlocked = !!chosen && picked?.item.id === chosen && !!picked.disabled;
  // Opened to insert: a wrap (often the newest Recent) is never where Enter
  // starts, only what a search or the arrow keys lead to.
  const start = query ? enabled[0] : enabled.find((i) => rows[i].item.kind !== "wrap");
  const current = active !== undefined && picked && !picked.disabled ? active : chosenBlocked ? -1 : (start ?? -1);

  // Keep the canvas preview on the active option.
  useEffect(() => {
    setPreview(current >= 0 ? rows[current].preview : undefined);
  }, [current, rows, setPreview]);
  useEffect(() => () => setPreview(undefined), [setPreview]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos(placeBeside(anchor, r.width, r.height, { w: window.innerWidth, h: window.innerHeight }));
    input.current?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView?.({ block: "nearest" });
  }, [current, listId]);

  const choose = (i: number) => {
    const row = rows[i];
    if (!row || row.disabled || !row.operation) return;
    rememberRecent(row.item.id);
    close();
    if (row.operation.type === "insertWidget" && row.operation.template === "component") focusWhenInserted(row.operation.className);
    useEditor.getState().requestApply(row.operation);
  };

  const shown = rows[hover ?? current];

  const step = (dir: 1 | -1) => {
    setHover(undefined);
    if (!enabled.length) return;
    const at = enabled.indexOf(current);
    setActive(at < 0 && dir < 0 ? enabled.at(-1) : enabled[(at + dir + enabled.length) % enabled.length]);
  };

  return (
    <>
      <div className="fixed inset-0 z-40" aria-hidden onPointerDown={close} />
      <div
        ref={ref}
        role="dialog"
        aria-label={`Insert near ${record.widgetType}`}
        className="fixed z-50 flex max-h-[min(72vh,560px)] w-[720px] max-w-[calc(100vw-8px)] flex-col overflow-hidden rounded-xl border border-border-strong bg-panel text-[13px] text-foreground shadow-popover"
        style={{ left: pos.x, top: pos.y }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4">
          <span aria-hidden className="codicon codicon-search text-[15px]! text-muted-foreground" />
          <input
            ref={input}
            role="combobox"
            aria-label="Search widgets to insert"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
            placeholder="Search widgets or components…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                step(e.key === "ArrowDown" ? 1 : -1);
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(current);
              }
            }}
            className="h-8 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
          />
          <kbd className="rounded border border-border-strong px-1.5 font-mono text-[10px] leading-4 text-muted-foreground">esc</kbd>
        </div>
        <div className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4 text-[12px]">
          <span className="text-muted-foreground">Insert</span>
        <div role="radiogroup" aria-label="Insert position" className="flex h-7 rounded-md border border-input-border bg-input p-0.5">
          {positions.map((p) => {
            const t = insertTarget(record, records, p.id, known);
            const name =
              p.id === "inside" ? `Inside ${record.widgetType} (end)` : `${p.label} ${record.widgetType}`;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-label={p.label}
                aria-checked={position === p.id}
                aria-disabled={!!t.reason || undefined}
                title={t.reason ?? name}
                onClick={() => !t.reason && setPosition(p.id)}
                className={cn(
                  "cursor-pointer rounded-[5px] px-3 font-medium",
                  position === p.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  t.reason && "cursor-not-allowed opacity-40 hover:text-muted-foreground",
                )}
              >
                {p.label}
              </button>
            );
          })}
        </div>
          <span className="truncate text-muted-foreground">{record.widgetType}</span>
          <span className="ml-auto truncate text-muted-foreground">
            {place.target ? (
              <>
                into <span className="font-medium text-foreground">{place.target.parent.widgetType}</span> · position {place.target.index + 1} of {place.target.count + 1}
              </>
            ) : (
              ""
            )}
          </span>
        </div>
        {place.target?.note && <p className="shrink-0 border-b border-border px-4 py-1.5 text-[12px] text-muted-foreground">{place.target.note}</p>}
        <div className="flex min-h-0 flex-1">
        <div id={listId} role="listbox" aria-label="Widgets" className="min-h-0 w-[300px] shrink-0 overflow-y-auto py-1.5 max-[560px]:w-full" onPointerLeave={() => setHover(undefined)}>
          {rows.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Nothing matches “{query}”.</p>}
          {rows.map((row, i) => (
            <div key={`${row.group}-${row.item.id}`}>
              {(i === 0 || rows[i - 1].group !== row.group) && (
                <div role="presentation" className="px-4 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">
                  {row.group}
                </div>
              )}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                aria-disabled={!!row.disabled || undefined}
                title={row.disabled ?? row.item.detail}
                onPointerMove={() => {
                  setHover(i);
                  if (!row.disabled) setActive(i);
                }}
                onClick={() => choose(i)}
                className={cn(
                  "mx-2 flex h-[30px] cursor-pointer items-center gap-2.5 rounded-md px-2",
                  i === current && "fc-active-option bg-selected text-selected-foreground",
                  row.disabled && "cursor-not-allowed opacity-45",
                )}
              >
                {row.item.kind === "component" ? (
                  <ComponentIcon />
                ) : (
                  <span aria-hidden className={`codicon codicon-${row.item.icon} shrink-0 text-[15px]! text-muted-foreground`} />
                )}
                <span className="truncate">{row.item.label}</span>
                <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground">{row.disabled ? "" : row.item.detail}</span>
              </div>
            </div>
          ))}
          {!query && !project && <p className="px-4 py-1 text-[12px] text-muted-foreground">Loading project components…</p>}
          {project?.error && <p className="px-3 py-1 text-[11px] text-muted-foreground" title={project.error}>Project components unavailable: {project.error}</p>}
        </div>
        <section aria-label="Code preview" className="flex min-w-0 flex-1 flex-col border-l border-border bg-canvas/50 max-[560px]:hidden">
          {shown ? (
            <>
              <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-2">
                {shown.item.kind === "component" ? (
                  <ComponentIcon size={20} />
                ) : (
                  <span aria-hidden className={`codicon codicon-${shown.item.icon} shrink-0 text-[18px]! text-muted-foreground`} />
                )}
                <span className="truncate text-[15px] font-semibold">{shown.item.label}</span>
                <span className="ml-auto truncate text-[11px] text-muted-foreground">{shown.group}</span>
              </div>
              <div className="px-4 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">Code it writes</div>
              <pre data-testid="palette-code" className="mx-4 min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-panel px-3 py-2.5 font-mono text-[12px] leading-relaxed whitespace-pre">
                {shown.item.code}
              </pre>
              <p className="px-4 pt-2 text-[12px] leading-snug text-muted-foreground">
                {shown.disabled ?? (shown.item.kind === "component" ? `From ${shown.item.detail}. Required parameters get placeholders to change.` : shown.item.kind === "wrap" ? "Wraps the selected widget." : "Pressing it does nothing until you write what it should do in the code.")}
              </p>
              <div className="flex items-center justify-end gap-2 px-4 py-3">
                <span className="text-[11px] text-muted-foreground">
                  <kbd className="rounded border border-border-strong px-1 font-mono text-[10px]">↵</kbd> to insert
                </span>
                <Button
                  size="sm"
                  disabled={!!shown.disabled || !shown.operation}
                  onClick={() => choose(rows.indexOf(shown))}
                >
                  {shown.item.kind === "wrap" ? "Wrap" : "Insert"}
                </Button>
              </div>
            </>
          ) : (
            <p className="px-4 py-3 text-[12px] text-muted-foreground">Nothing to preview.</p>
          )}
        </section>
        </div>
        {current >= 0 ? null : (
          <p className="border-t border-border px-4 py-2 text-[12px] text-muted-foreground">
            {(chosenBlocked ? `${picked!.item.label}: ${picked!.disabled}` : undefined) ?? place.reason ?? busyReason ?? (enabled.length ? "Nothing can be inserted here. Press ↓ to choose a wrap." : "No option fits here.")}
          </p>
        )}
      </div>
    </>
  );
}
