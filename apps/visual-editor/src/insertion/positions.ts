import {
  blockItemReason,
  childListAt,
  childLocations,
  isBlock,
  mapChildren,
  noListReason,
  type ChildAnchor,
  type ChildEntry,
  type ChildList,
  type HostToWebview,
  type ImplementedOperation,
  type WidgetRecord,
} from "@widgetloom/protocol";
import type { Rect, Slot } from "../geometry";

/**
 * Where widgets can go in a parent's list, as the editor counts it: one place
 * per entry of the source list, so everything one `for` makes is one place.
 * The engine decides again from the source; this knows its answer before the
 * user confirms.
 */

type Records = Record<string, WidgetRecord>;
type SourceInfo = Extract<HostToWebview, { kind: "sourceInfo" }>;

/** The `children:` lists of one file, from the last source inspection. */
export interface FileLists {
  file: string;
  lists: ChildList[];
}

/** The lists the current inspection knows. Undefined while it loads, and with an older companion. */
export function fileLists(info: SourceInfo | undefined, records: Records): FileLists | undefined {
  const file = info?.ok && info.childLists ? records[info.runtimeId]?.source?.file : undefined;
  return file && info?.ok ? { file, lists: info.childLists! } : undefined;
}

export interface Place {
  /** 0-based position to show. */
  rank: number;
  /** The widgets on screen, in order; several when one block makes them. */
  ids: string[];
  /** Undefined when the source was not read, or this widget's entry can't be told. */
  kind?: ChildEntry["kind"];
  /** Nothing can be put next to it: its entry can't be told. */
  unknown?: boolean;
}

export interface Places {
  /** On-screen places, in source order. */
  places: Place[];
  /** Places to count: [places] and widgets a lazy list has not built. Blocks that show nothing don't count. */
  total: number;
  /** Why nothing can be placed in or moved within this parent. */
  reason?: string;
}

const listParents = (r: WidgetRecord) => r.supportedOperations.includes("reorderChild");
const plural = (n: number, name: string) => `${n} ${name}${n === 1 || name.endsWith("s") ? "" : "s"}`;

export function placesOf(parent: WidgetRecord, records: Records, known?: FileLists): Places {
  const read = known && parent.source && known.file === parent.source.file ? known : undefined;
  const list = read && childListAt(read.lists, parent.source!);
  if (read && !list?.entries && listParents(parent)) {
    return { ...onScreen(parent, records), reason: noListReason(parent.widgetType, list, "Change it in the code.") };
  }
  const entries = list?.entries;
  if (!entries) return onScreen(parent, records);
  const mapped = mapChildren(entries, childLocations(parent, (id) => records[id]));
  if (!mapped) {
    return { ...onScreen(parent, records), reason: `The ${parent.widgetType} on screen no longer matches the code. Restart the app, then try again.` };
  }
  const places: (Place & { entry?: number })[] = [];
  parent.children.forEach((id, i) => {
    const entry = mapped[i];
    const last = places[places.length - 1];
    if (entry !== undefined && last?.entry === entry) last.ids.push(id);
    else places.push({ rank: places.length, ids: [id], entry, kind: entry === undefined ? undefined : entries[entry].kind, unknown: entry === undefined });
  });
  if (places.some((p) => p.unknown)) return { places, total: places.length };
  const shown = new Set(places.map((p) => p.entry));
  const counted = entries.map((e, k) => k).filter((k) => shown.has(k) || !isBlock(entries[k].kind));
  return { places: places.map((p) => ({ ...p, rank: counted.indexOf(p.entry!) })), total: counted.length };
}

/** Without the source: one place per widget, except copies the same constructor call made side by side. */
function onScreen(parent: WidgetRecord, records: Records): Places {
  const places: Place[] = [];
  let last: WidgetRecord | undefined;
  for (const id of parent.children) {
    const r: WidgetRecord | undefined = records[id];
    const s = r?.source;
    const t = last?.source;
    if (s && t && (r.repeatCount ?? 1) > 1 && s.file === t.file && s.line === t.line && s.column === t.column) places[places.length - 1].ids.push(id);
    else places.push({ rank: places.length, ids: [id] });
    last = r;
  }
  return { places, total: places.length };
}

export const placeIndex = (p: Places, id: string) => p.places.findIndex((x) => x.ids.includes(id));

/** Why [record] can't be moved by itself, out of its place or within it. */
export function moveReason(record: WidgetRecord, parent: WidgetRecord, records: Records, known?: FileLists): string | undefined {
  if (!listParents(parent)) return undefined;
  const p = placesOf(parent, records, known);
  if (p.reason) return p.reason;
  const place = p.places[placeIndex(p, record.runtimeId)];
  if (!place) return undefined;
  if (place.kind && isBlock(place.kind)) return blockItemReason(record.widgetType, place.kind);
  if (place.unknown || place.kind === "expression") return `This ${record.widgetType} is built by a helper or another part of the code. Move it in the code.`;
  if (place.ids.length > 1) return `The same code makes these ${plural(place.ids.length, record.widgetType)}, so one can't be moved by itself. Move the widgets around them instead.`;
  return undefined;
}

export type Step = { anchor: ChildAnchor; rank: number; reason?: undefined } | { anchor?: undefined; rank?: undefined; reason: string };

/**
 * Moving [record] to on-screen place [to] of [parent]: past everything in
 * between, blocks as a whole. Same rules as the engine, with the reason when
 * it can't.
 */
export function moveTo(record: WidgetRecord, parent: WidgetRecord, records: Records, to: number, known?: FileLists): Step {
  const blocked = moveReason(record, parent, records, known);
  if (blocked) return { reason: blocked };
  const p = placesOf(parent, records, known);
  const from = placeIndex(p, record.runtimeId);
  if (from < 0) return { reason: "This widget is no longer in its parent" };
  const stack = parent.widgetType === "Stack";
  const hidden = "The next widget is not on screen. Scroll the app to it, then move this one.";
  if (to < 0) return { reason: p.places[0].rank > 0 ? hidden : stack ? "Already at the back" : "Already first" };
  if (to >= p.places.length) return { reason: p.places[p.places.length - 1].rank < p.total - 1 ? hidden : stack ? "Already in front" : "Already last" };
  const place = p.places[to];
  if (place.unknown) return { reason: unknownReason(records[place.ids[0]], parent) };
  return { rank: place.rank, anchor: to < from ? { side: "before", widgetId: place.ids[0] } : { side: "after", widgetId: place.ids[place.ids.length - 1] } };
}

export function unknownReason(neighbour: WidgetRecord | undefined, parent: WidgetRecord): string {
  return `The ${neighbour?.widgetType ?? "widget"} next to this spot is built in another part of the code, so its place in this ${parent.widgetType} is not known. Pick a spot next to a different widget.`;
}

/** "ListView shows this first / after the drinks": what a place next to a block really means. */
export function blockNote(place: Place, name: string, side: "before" | "after"): string | undefined {
  if (place.ids.length < 2 && !(place.kind && isBlock(place.kind))) return undefined;
  const maker = place.kind === "for" ? "A `for` loop" : place.kind === "if" ? "An `if`" : "The same code";
  return place.ids.length > 1
    ? `${maker} makes these ${plural(place.ids.length, name)}, so this goes ${side} all of them.`
    : `${maker} makes this ${name}, so this goes ${side} everything it makes.`;
}

/**
 * Slots for the canvas: one per place, with the box around everything a block
 * shows, so a drop inside it snaps to its nearer edge and the line is drawn
 * there. Widgets that are not on screen keep a slot without a box. [exclude]
 * is the dragged widget.
 */
export function placeSlots(p: Places, rectOf: (id: string) => Rect | undefined, exclude?: string): Slot[] {
  const self = exclude === undefined ? undefined : p.places[placeIndex(p, exclude)];
  const slots: Slot[] = Array.from({ length: p.total - (self ? 1 : 0) }, (_, index) => ({ index, rect: undefined }));
  for (const place of p.places) {
    if (place === self) continue;
    const index = self && place.rank > self.rank ? place.rank - 1 : place.rank;
    slots[index] = { index, rect: union(place.ids.map(rectOf)) };
  }
  return slots;
}

function union(rects: (Rect | undefined)[]): Rect | undefined {
  const all = rects.filter((r): r is Rect => !!r);
  if (!all.length) return undefined;
  const x = Math.min(...all.map((r) => r.x));
  const y = Math.min(...all.map((r) => r.y));
  return { x, y, w: Math.max(...all.map((r) => r.x + r.w)) - x, h: Math.max(...all.map((r) => r.y + r.h)) - y };
}

/** The place at [rank] of the list without [exclude], when it is on screen. */
function placeAt(p: Places, rank: number, exclude?: string): Place | undefined {
  const self = exclude === undefined ? undefined : p.places[placeIndex(p, exclude)];
  return p.places.find((x) => x !== self && (self && x.rank > self.rank ? x.rank - 1 : x.rank) === rank);
}

/** The anchor of gap [index] (between slots `index - 1` and `index` of [placeSlots]). */
export function gapAnchor(p: Places, index: number, exclude?: string): ChildAnchor {
  const before = placeAt(p, index - 1, exclude);
  const after = placeAt(p, index, exclude);
  const self = exclude === undefined ? undefined : p.places[placeIndex(p, exclude)];
  // A widget moved up goes right before the one it lands on; anything else right after the one it follows.
  const next = after && !after.unknown && (!before || before.unknown || (self && index < self.rank));
  if (next) return { side: "before", widgetId: after.ids[0] };
  if (before) return { side: "after", widgetId: before.ids[before.ids.length - 1] };
  if (after) return { side: "before", widgetId: after.ids[0] };
  return { side: "end" };
}

/** A canvas drop counts in slots; this names the widget next to it, which is what the engine goes by. */
export function anchored(op: ImplementedOperation, records: Records, known?: FileLists): ImplementedOperation {
  if (op.type !== "reorderChild" && op.type !== "moveWidget") return op;
  const parent = records[op.type === "reorderChild" ? op.parentWidgetId : op.newParentWidgetId];
  if (!parent || op.anchor) return op;
  return { ...op, anchor: gapAnchor(placesOf(parent, records, known), op.targetIndex, op.type === "reorderChild" ? op.widgetId : undefined) };
}

/** "After Text" / "Before DrinkCard" / "After 3 DrinkCards" for gap [index]. */
export function gapText(p: Places, records: Records, index: number, exclude?: string): string {
  const name = (place: Place) => {
    const type = records[place.ids[0]]?.widgetType ?? "widget";
    return place.ids.length > 1 ? plural(place.ids.length, type) : type;
  };
  const before = placeAt(p, index - 1, exclude);
  if (before) return `After ${name(before)}`;
  const after = placeAt(p, index, exclude);
  return after ? `Before ${name(after)}` : "Only child";
}
