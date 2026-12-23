/**
 * Pure logic of the component canvas (Phase 7 S5), shared by the extension
 * host and tests: reading `flutter widget-preview start --machine` output,
 * finding preview cells in the previewer's widget tree, and placing them on
 * Widgetloom's own canvas surface.
 */
import type { LayoutRect, PreviewCell, WidgetLayout, WidgetRecord } from "./model";

export type PreviewerEvent =
  | { type: "started"; url: string }
  | { type: "vmService"; wsUri: string }
  | { type: "done" }
  /** The analysis server was not registered with DTD yet (a startup race in Flutter 3.44): retry once. */
  | { type: "lspRace" }
  | { type: "log"; level: string; message: string };

const DEBUG_SERVICE = /Debug service listening on (ws:\/\/[^\s"]+)/;

/** Events in one stdout line of `flutter widget-preview start --machine`. */
export function parsePreviewerLine(line: string): PreviewerEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith("[")) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: PreviewerEvent[] = [];
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) continue;
    const { event, params } = item as { event?: unknown; params?: Record<string, unknown> };
    if (event === "widget_preview.started" && typeof params?.url === "string") {
      out.push({ type: "started", url: params.url });
    } else if (event === "widget_preview.logMessage" && typeof params?.message === "string") {
      const message = params.message;
      const level = typeof params.level === "string" ? params.level : "status";
      // Verbose traces repeat each line with a prefix; the status line is the one to use.
      if (level !== "trace") {
        const ws = DEBUG_SERVICE.exec(message);
        if (ws) out.push({ type: "vmService", wsUri: ws[1].replace(/\/+$/, "") });
        if (message.startsWith("Done loading previews")) out.push({ type: "done" });
        if (message.includes("getFlutterWidgetPreviews") && /Unknown method|method not found/i.test(message)) out.push({ type: "lspRace" });
      }
      out.push({ type: "log", level, message });
    }
  }
  return out;
}

/** The previewer's wrapper around each `@Preview` (`PreviewWidget` in the scaffold). */
export const isPreviewCellRecord = (r: WidgetRecord | undefined): boolean => r?.widgetType === "PreviewWidget";

/** `@Preview(name: "Macchiato")` -> `Macchiato`. */
export function previewNameFromDescription(description: string | undefined): string | undefined {
  const m = /name:\s*"((?:[^"\\]|\\.)*)"/.exec(description ?? "");
  return m ? m[1].replace(/\\"/g, '"') : undefined;
}

/** Cell id -> the cell that contains [runtimeId] (itself included), walking parents. */
export function cellOf(records: Record<string, WidgetRecord> | ReadonlyMap<string, WidgetRecord>, runtimeId: string | undefined): WidgetRecord | undefined {
  const get = (id: string) => (records instanceof Map ? records.get(id) : (records as Record<string, WidgetRecord>)[id]);
  for (let id = runtimeId, guard = 0; id && guard < 10_000; guard++) {
    const r = get(id);
    if (!r) return undefined;
    if (isPreviewCellRecord(r)) return r;
    id = r.parentRuntimeId ?? undefined;
  }
  return undefined;
}

/** Facts about a cell from the previewer's `PreviewWidget` properties. */
export interface CellFacts {
  name?: string;
  group?: string;
  size?: string;
  brightness?: string;
  textScaleFactor?: string;
}

/** Reads `name`, `group`, `size`, `brightness`, `textScaleFactor` from inspector properties ("null" means unset). */
export function cellFactsFromProperties(properties: { name: string; value: string }[] | undefined): CellFacts {
  const facts: CellFacts = {};
  for (const p of properties ?? []) {
    if (p.value === "null" || p.value === "") continue;
    if (p.name === "name" || p.name === "group" || p.name === "size" || p.name === "brightness" || p.name === "textScaleFactor") {
      facts[p.name] = p.value;
    }
  }
  return facts;
}

export const CANVAS_MARGIN = 24;
export const GROUP_HEADER = 28;
export const CELL_LABEL = 22;
export const CELL_GAP = 32;
export const MAX_ROW_WIDTH = 1100;

export interface ComponentLayout {
  cells: Omit<PreviewCell, "frameId" | "pngBase64">[];
  groups: { name: string; top: number }[];
  surface: { w: number; h: number };
  /** Rects of the cells' widgets on the canvas surface. */
  rects: Record<string, WidgetLayout>;
}

const intersect = (a: LayoutRect, b: LayoutRect): LayoutRect => {
  const l = Math.max(a[0], b[0]);
  const t = Math.max(a[1], b[1]);
  const r = Math.min(a[0] + a[2], b[0] + b[2]);
  const btm = Math.min(a[1] + a[3], b[1] + b[3]);
  return r > l && btm > t ? [l, t, r - l, btm - t] : [l, t, 0, 0];
};

/**
 * Places every preview cell on Widgetloom's surface: groups top to bottom
 * (in tree order), cells left to right wrapping at [MAX_ROW_WIDTH], each
 * picture at its natural size with its name above it. Rects of the widgets
 * inside a cell are moved from previewer coordinates into the cell.
 */
export function layoutComponentCanvas(
  records: Record<string, WidgetRecord> | ReadonlyMap<string, WidgetRecord>,
  order: readonly string[],
  rects: Record<string, WidgetLayout>,
  facts: Record<string, CellFacts>,
): ComponentLayout {
  const map: ReadonlyMap<string, WidgetRecord> = records instanceof Map ? records : new Map(Object.entries(records));
  // Cells in tree order: walk from the roots.
  const cellIds: string[] = [];
  const walk = (id: string) => {
    const r = map.get(id);
    if (!r) return;
    if (isPreviewCellRecord(r)) {
      cellIds.push(id);
      return;
    }
    for (const c of r.children) walk(c);
  };
  for (const id of order) walk(id);

  const byGroup = new Map<string, { cell: WidgetRecord; root: WidgetRecord; box: LayoutRect }[]>();
  for (const id of cellIds) {
    const cell = map.get(id)!;
    const root = cell.children.map((c) => map.get(c)).find((r) => r !== undefined);
    const box = root ? rects[root.runtimeId]?.box : undefined;
    if (!root || !box || box[2] <= 0 || box[3] <= 0) continue;
    const group = facts[id]?.group ?? "Default";
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group)!.push({ cell, root, box });
  }

  const cells: ComponentLayout["cells"] = [];
  const groups: ComponentLayout["groups"] = [];
  const out: Record<string, WidgetLayout> = {};
  let y = CANVAS_MARGIN;
  let right = 0;
  for (const [group, members] of byGroup) {
    groups.push({ name: group, top: y });
    y += GROUP_HEADER;
    let x = CANVAS_MARGIN;
    let rowH = 0;
    for (const { cell, root, box } of members) {
      const [, , w, h] = box;
      if (x > CANVAS_MARGIN && x + w > MAX_ROW_WIDTH) {
        y += rowH + CELL_LABEL + CELL_GAP;
        x = CANVAS_MARGIN;
        rowH = 0;
      }
      const rect: LayoutRect = [x, y + CELL_LABEL, w, h];
      const f = facts[cell.runtimeId] ?? {};
      cells.push({
        id: cell.runtimeId,
        rootId: root.runtimeId,
        name: f.name ?? previewNameFromDescription(cell.description) ?? root.widgetType,
        group,
        rect,
        ...(f.brightness ? { brightness: f.brightness } : {}),
        ...(f.size ? { size: f.size } : {}),
        ...(f.textScaleFactor ? { textScaleFactor: f.textScaleFactor } : {}),
      });
      out[cell.runtimeId] = { box: rect, visible: rect };
      const dx = rect[0] - box[0];
      const dy = rect[1] - box[1];
      const move = (id: string) => {
        const r = map.get(id);
        if (!r) return;
        const l = rects[id];
        if (l) {
          const b: LayoutRect = [l.box[0] + dx, l.box[1] + dy, l.box[2], l.box[3]];
          const v: LayoutRect = [l.visible[0] + dx, l.visible[1] + dy, l.visible[2], l.visible[3]];
          const f = l.fills;
          out[id] = { ...l, box: b, visible: intersect(v, rect), ...(Array.isArray(f) ? { fills: [f[0] + dx, f[1] + dy, f[2], f[3]] } : {}) };
        }
        for (const c of r.children) move(c);
      };
      move(root.runtimeId);
      x += w + CELL_GAP;
      rowH = Math.max(rowH, h);
      right = Math.max(right, rect[0] + w);
    }
    y += rowH + CELL_LABEL + CELL_GAP;
  }
  const surface = cells.length === 0 ? { w: 0, h: 0 } : { w: right + CANVAS_MARGIN, h: y - CELL_GAP + CANVAS_MARGIN };
  return { cells, groups, surface, rects: out };
}
