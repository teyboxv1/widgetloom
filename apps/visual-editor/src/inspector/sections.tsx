import type React from "react";
import {
  colorArguments,
  crossAxisAlignments,
  fontWeights,
  mainAxisAlignments,
  type AlignmentValue,
  type ColorProperty,
  type EdgeValues,
  type FontWeightName,
  type ImplementedOperation,
  type SourceProperty,
  type WidgetProperty,
  type WidgetRecord,
} from "@widgetloom/protocol";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fileLists, moveReason, moveTo, placeIndex, placesOf } from "../insertion/positions";
import { parseColor } from "../liveValues";
import { useEditor } from "../store";
import { NumberField, ReadOnlyValue, ValueBadge, typedProblem } from "./fields";
import { LENGTH, POSITIVE, SIGNED, argbOf, colorValue, num, numberProblem } from "./limits";
import { FieldNote } from "./valueField";
import { useDraft, usePending } from "./pending";
import { AlignGrid, Segmented } from "./controls";
import { GapSection, SpacerNote } from "./layoutSections";
import { ColorField, TokenChip, TokenValueEditor, colorDraftValid, sameDraft, type ColorDraft } from "./tokens";
import { alignmentName, fontWeightName, fromSource, inherited, short, withCode, type Classified } from "./values";

/** Sections the user folded, by title; remembered while the webview lives (and across reloads where storage works). */
const folded = new Set<string>(readFolded());
function readFolded(): string[] {
  try {
    return JSON.parse(globalThis.localStorage?.getItem("fc.inspector.folded") ?? "[]") as string[];
  } catch {
    return [];
  }
}

export function Block({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  const [open, setOpen] = useState(() => !folded.has(title));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) folded.delete(title);
    else folded.add(title);
    try {
      globalThis.localStorage?.setItem("fc.inspector.folded", JSON.stringify([...folded]));
    } catch {
      // Storage may be unavailable in the webview; the in-memory set still works.
    }
  };
  return (
    <section className="border-t border-border px-4 pt-1 pb-3 first:border-t-0">
      <h3 className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-[13px] font-semibold text-foreground"
        >
          <span aria-hidden className={cn("codicon codicon-chevron-down text-[12px]! text-muted-foreground transition-transform", !open && "-rotate-90")} />
          {title}
        </button>
        {action}
      </h3>
      {/* Folded controls stay mounted: a change typed in them can still be applied. */}
      <div hidden={!open} className="mt-1 space-y-2">{children}</div>
      {!open && <div className="-mb-2" />}
    </section>
  );
}

const show = (n: number | undefined) => (n === undefined ? "" : String(n));

/** What a draft was typed over: the source reading of its argument. */
export const readingOf = (p: SourceProperty | undefined) => `${p?.state}:${p?.text ?? ""}:${p?.enumValue ?? ""}:${p?.number ?? ""}`;
const sameEdges = (a: EdgeValues, b: EdgeValues) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;

export function property(properties: WidgetProperty[] | undefined, name: string) {
  return properties?.find((p) => p.name === name);
}

function phaseNote(phase: string): string {
  switch (phase) {
    case "stale":
      return "The code changed and is being read again. Wait a moment.";
    case "failed":
      return "The code could not be read, so this can't be changed. Press Refresh to try again.";
    case "unresolved":
      return "The code could not be read, so this can't be changed. Press Refresh to try again.";
    case "idle":
      return "The code has not been read yet. Wait a moment.";
    default:
      return "The code is being read. Wait a moment.";
  }
}

/** The engine's reading of [name]. Pending and failed readings cannot produce an operation. */
export function useSourceProperty(name: string): { failed?: string; property?: SourceProperty; pending: boolean } {
  const phase = useEditor((s) => s.sourcePhase);
  const info = useEditor((s) => (s.sourceInfo && s.sourceInfo.runtimeId === s.selection?.runtimeId ? s.sourceInfo : undefined));
  if (phase === "failed" || phase === "unresolved") {
    return { pending: false, failed: info && !info.ok ? info.error.message : phaseNote(phase) };
  }
  if (phase !== "resolved") {
    return { pending: true, failed: phaseNote(phase) };
  }
  if (!info) return { pending: true, failed: phaseNote("loading") };
  if (!info.ok) return { pending: false, failed: info.error.message };
  return { pending: false, property: info.properties.find((p) => p.name === name) };
}

export function sourceClassified(source: { pending: boolean; failed?: string; property?: SourceProperty }): Classified {
  if (source.pending) {
    return { kind: "pending", isDefault: false, note: source.failed ?? phaseNote("loading"), editable: false, proven: false };
  }
  if (source.failed) return { kind: "unresolved", isDefault: false, note: source.failed, editable: false, proven: true };
  if (source.property) return fromSource(source.property);
  return { kind: "unsupported", isDefault: false, note: "Widgetloom can't change this here. Change it in the code.", editable: false, proven: true };
}

/** Runtime "absent" can still insert. A source reading can insert only when the engine named an operation. */
export const canInsert = (c: Classified) => c.editable || (!c.proven && c.kind === "absent");

/**
 * Spacing: Container margin and padding as one box model. Each ring is
 * edited in place: linked, it is one "All" value; unlinked, four values sit
 * on the ring's edges. Each ring is still its own operation (setMargin /
 * setPadding) with its own pending row.
 */
export function SpacingSection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  // Select the stable store value; a Set built inside the selector is new on every read and re-renders forever.
  const info = useEditor((s) => s.sourceInfo);
  const blocked = new Set(info?.ok && info.runtimeId === record.runtimeId ? info.unavailable.map((u) => u.operation) : []);
  const textDirection = useEditor((s) => s.selection?.textDirection);
  const hasMargin = record.supportedOperations.includes("setMargin") && !blocked.has("setMargin");
  const hasPadding = record.supportedOperations.includes("setPadding") && !blocked.has("setPadding");
  const margin = useInsets(record, properties, "margin", hasMargin);
  const padding = useInsets(record, properties, "padding", hasPadding);
  const directionalUnknown = hasPadding && padding.inspected?.directional && textDirection !== "ltr" && textDirection !== "rtl";
  if (!hasMargin && !hasPadding) return null;
  return (
    <>
      {hasPadding && (
        <Block title="Padding" action={padding.editable ? <LinkSides ring={padding} /> : undefined}>
          <InsetsEditor ring={padding} />
          {directionalUnknown && (
            <p className="text-[11px] text-muted-foreground" title="The running text direction for this widget could not be read, so a drag could move the wrong edge. Start and End here follow the source.">
              Canvas handles off: text direction unknown.
            </p>
          )}
        </Block>
      )}
      {hasMargin && (
        <Block title="Margin" action={margin.editable ? <LinkSides ring={margin} /> : undefined}>
          <InsetsEditor ring={margin} />
        </Block>
      )}
    </>
  );
}

/** One value for every side, or a field per side. Pressed means linked. */
function LinkSides({ ring }: { ring: Insets }) {
  return (
    <button
      type="button"
      aria-pressed={ring.linked}
      aria-label={`Link ${ring.name} sides`}
      title={ring.linked ? "Sides linked: one value for all. Click to edit each side." : "Sides independent. Click to use one value for all."}
      className={cn(
        "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md hover:bg-accent",
        ring.linked ? "text-muted-foreground" : "bg-selected text-selected-foreground",
      )}
      onClick={ring.toggleLink}
    >
      <span className={cn("codicon text-[14px]!", ring.linked ? "codicon-screen-full" : "codicon-screen-normal")} aria-hidden />
    </button>
  );
}

/** Slider + number when linked; four fields when not; the source text when it is not a literal. */
function InsetsEditor({ ring }: { ring: Insets }) {
  if (!ring.editable) {
    return ring.readOnlyText !== undefined ? <ReadOnlyValue label={ring.label} text={ring.readOnlyText} value={ring.classified} /> : null;
  }
  const sideName = (side: Side) => (side === "left" ? (ring.directional ? "start" : "left") : side === "right" ? (ring.directional ? "end" : "right") : side);
  if (ring.linked) {
    const n = Number(ring.draft.top);
    const value = Number.isFinite(n) ? Math.max(0, n) : 0;
    const id = `${ring.name}-all`;
    const problem = ring.uniform ? typedProblem(ring.draft.top, ring.live.top, LENGTH) : numberProblem(ring.draft.top, LENGTH);
    return (
      <div className="space-y-1">
      <div className="flex items-center gap-3">
        <input
          type="range"
          aria-label={`${ring.label} slider`}
          min={0}
          max={Math.max(48, Math.ceil(value / 8) * 8 * 2)}
          step={1}
          value={value}
          onChange={(e) => ring.setAll(e.target.value)}
          className="fc-range min-w-0 flex-1"
          style={{ "--fc-fill": `${(value / Math.max(48, Math.ceil(value / 8) * 8 * 2)) * 100}%` } as React.CSSProperties}
        />
        <div className="w-[84px] shrink-0">
          <NumberField
            id={id}
            label="All"
            caption={<span aria-hidden className="codicon codicon-arrow-both text-[13px]!" />}
            ariaLabel={`${ring.label} all sides`}
            value={ring.draft.top}
            live={ring.live.top}
            required={!ring.uniform}
            limit={LENGTH}
            onRestore={ring.restore}
            noteBelow
            onChange={ring.setAll}
          />
        </div>
        {ring.directional && <ValueBadge value={{ ...ring.classified, kind: "directional" }} />}
      </div>
      <FieldNote id={id} text={problem} />
      </div>
    );
  }
  const order: Side[] = ["top", "right", "bottom", "left"];
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-4 gap-1.5">
        {order.map((side) => (
          <label key={side} className="flex flex-col items-center gap-1">
            <NumberField
              compact
              id={`${ring.name}-${sideName(side)}`}
              label={sideName(side)}
              ariaLabel={`${ring.label} ${sideName(side)}`}
              value={ring.draft[side]}
              live={ring.live[side]}
              limit={LENGTH}
              noteBelow
              placeholder={ring.absent ? "0" : undefined}
              onChange={(v) => ring.setSide(side, v)}
            />
            <span className="text-[11px] text-muted-foreground capitalize">{sideName(side)}</span>
          </label>
        ))}
      </div>
      {order.map((side) => (
        <FieldNote key={side} id={`${ring.name}-${sideName(side)}`} text={typedProblem(ring.draft[side], ring.live[side], LENGTH)} />
      ))}
      {ring.directional && <ValueBadge value={{ ...ring.classified, kind: "directional" }} />}
    </div>
  );
}

type Side = keyof EdgeValues;

interface Insets {
  name: "padding" | "margin";
  label: string;
  classified: Classified;
  inspected?: SourceProperty;
  /** Read-only text (an expression, variable, theme value…). */
  readOnlyText?: string;
  editable: boolean;
  directional: boolean;
  draft: Record<Side, string>;
  /** The source's own values, as the fields show them. */
  live: Record<Side, string>;
  /** Nothing is written for it yet: a side left empty is 0. */
  absent: boolean;
  /** The source has the same value on every side. */
  uniform: boolean;
  linked: boolean;
  setSide(side: Side, next: string): void;
  setAll(next: string): void;
  /** Every side as in the source. */
  restore(): void;
  toggleLink(): void;
}

/** One EdgeInsets argument's draft, link state and pending operation. */
function useInsets(record: WidgetRecord, properties: WidgetProperty[] | undefined, name: "padding" | "margin", enabled: boolean): Insets {
  const label = name === "padding" ? "Padding" : "Margin";
  const raw = property(properties, name);
  const source = useSourceProperty(name);
  const inspected = source.property;
  const parsed = inspected?.state === "literal" && inspected.edges
    ? { directional: !!inspected.directional, edges: inspected.edges }
    : undefined;
  const classified = sourceClassified(source);
  const liveKey = inspected ? `src:${inspected.state}:${inspected.text ?? ""}:${JSON.stringify(inspected.edges ?? null)}` : (raw?.value ?? "");
  const id = name === "padding" ? "spacing" : "margin";
  const [draft, setDraft, live] = useDraft(id, liveKey, () => ({
    top: show(parsed?.edges.top),
    right: show(parsed?.edges.right),
    bottom: show(parsed?.edges.bottom),
    left: show(parsed?.edges.left),
  }));
  const uniform = (e: EdgeValues) => e.left === e.top && e.top === e.right && e.right === e.bottom;
  const liveUniform = !parsed || uniform(parsed.edges);
  const [linked, setLinked] = useDraft(`${id}.linked`, liveKey, () => liveUniform);

  const absent = inspected?.state === "absent";
  const typed = Object.values(draft).some((v) => v.trim() !== "");
  const side = (text: string) => (absent && typed && text.trim() === "" ? 0 : num(text, LENGTH));
  const values = { top: side(draft.top), right: side(draft.right), bottom: side(draft.bottom), left: side(draft.left) };
  const complete = (Object.values(values) as (number | undefined)[]).every((v) => v !== undefined);
  const value = values as EdgeValues;
  const editable = enabled && classified.editable && (!!parsed || absent);
  const changed = editable && complete && (!parsed || !sameEdges(value, parsed.edges));
  usePending(
    id,
    label,
    changed ? { type: name === "padding" ? "setPadding" : "setMargin", widgetId: record.runtimeId, value } : undefined,
  );
  return {
    name,
    label,
    classified,
    inspected,
    readOnlyText: editable ? undefined : (inspected?.text ?? raw?.value),
    editable,
    directional: !!parsed?.directional,
    draft,
    live,
    absent,
    uniform: liveUniform,
    linked,
    setSide: (side, next) => setDraft((now) => ({ ...now, [side]: next })),
    setAll: (next) => setDraft({ top: next, right: next, bottom: next, left: next }),
    restore: () => {
      setDraft(live);
      // Sides that differ in the source can't be shown as one value.
      if (!liveUniform) setLinked(false);
    },
    toggleLink: () => {
      const next = !linked;
      setLinked(next);
      // Linking starts from the value on the start (left) edge, as the canvas handles do.
      if (next) setDraft({ top: draft.left, right: draft.left, bottom: draft.left, left: draft.left });
    },
  };
}

export function SizeSection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  const type = record.widgetType;
  // An IconButton's icon is square: one number, written as iconSize.
  if (type === "IconButton") {
    return (
      <Block title="Dimensions">
        <DimensionEditor record={record} dimension="width" sourceName="size" label="Icon size" />
      </Block>
    );
  }
  const fill = type === "Container" || type === "SizedBox";
  return (
    <Block title="Dimensions">
      {type !== "Divider" && <DimensionEditor record={record} properties={properties} dimension="width" fill={fill} />}
      <DimensionEditor record={record} properties={properties} dimension="height" fill={fill} />
    </Block>
  );
}

function DimensionEditor({ record, properties, dimension, sourceName, label, fill }: {
  record: WidgetRecord;
  properties?: WidgetProperty[];
  dimension: "width" | "height";
  /** The source property, when it isn't named like the dimension (IconButton's `size`). */
  sourceName?: string;
  label?: string;
  /** Offer "Fill" (double.infinity). */
  fill?: boolean;
}) {
  const raw = sourceName ? undefined : property(properties, dimension);
  const source = useSourceProperty(sourceName ?? dimension);
  const inspected = source.property;
  const classified = sourceClassified(source);
  const info = useEditor((s) => (fill && s.sourceInfo?.ok && s.sourceInfo.runtimeId === record.runtimeId ? s.sourceInfo : undefined));
  const flex = info?.flex?.axis === dimension ? info.flex : undefined;
  // Inside Expanded the Row or Column decides this size, whatever the widget says.
  const expanded = flex?.inside === "Expanded";
  const locked = expanded && !flex.plain ? `The Expanded around this ${record.widgetType} sets its ${dimension}. Select the Expanded to change it.` : undefined;
  const option = info?.fill?.[dimension];
  const cantFill = option?.how === "none" ? option.reason : undefined;
  const isFill = expanded || inspected?.enumValue === "infinity";
  const liveKey = `${inspected ? readingOf(inspected) : (raw?.value ?? "")}${expanded ? " in Expanded" : ""}`;
  const liveText =
    !isFill && (classified.editable || classified.kind === "absent")
      ? (inspected?.number !== undefined ? String(inspected.number) : raw && raw.value !== "null" ? raw.value : "")
      : "";
  const [text, setText] = useDraft(`size-${dimension}`, liveKey, () => liveText);
  const measured = useEditor((s) => (s.selection?.runtimeId === record.runtimeId ? s.selection.size?.[dimension] : undefined));
  type Mode = "fixed" | "hug" | "fill";
  const liveMode: Mode = isFill ? "fill" : !inspected || inspected.present ? "fixed" : "hug";
  const [mode, setMode] = useDraft<Mode>(`size-${dimension}.mode`, liveKey, () => (fill ? liveMode : "fixed"));
  const canSet = canInsert(classified);
  const live = isFill
    ? undefined
    : inspected?.state === "literal" && inspected.number !== undefined
      ? inspected.number
      : canSet && raw && raw.value !== "null" ? Number(raw.value) : undefined;
  const n = num(text, LENGTH);
  const name = label ?? (dimension === "width" ? "Width" : "Height");
  const operation: ImplementedOperation | undefined = !canSet
    ? undefined
    : mode === "fill"
      ? isFill ? undefined : { type: "setDimension", widgetId: record.runtimeId, dimension, value: "infinity" }
      : mode === "hug"
        ? liveMode === "hug" ? undefined : { type: "setDimension", widgetId: record.runtimeId, dimension, value: "hug" }
        : n !== undefined && (liveMode !== "fixed" || n !== live) ? { type: "setDimension", widgetId: record.runtimeId, dimension, value: n } : undefined;
  usePending(`size-${dimension}`, `${name.toLowerCase()} ${mode === "fixed" ? n ?? "" : mode}`, operation);
  if (!canSet) return <ReadOnlyValue label={name} text={inspected?.text ?? raw?.value} value={classified} />;
  const caption = label ? undefined : dimension === "width" ? "W" : "H";
  // Fixed starts from the size it has now; back on the mode in the source, there is nothing to write.
  const chooseMode = (next: Mode) => {
    setMode(next);
    if (next === liveMode) setText(liveText);
    else if (next === "fixed" && text === "" && measured !== undefined) setText(short(measured));
  };
  // An IconButton is larger than its icon.
  const now = sourceName ? undefined : measured;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <NumberField
            id={`size-${dimension}`}
            label={name}
            caption={caption && <span className="text-[13px] font-medium">{caption}</span>}
            value={mode === "fixed" ? text : ""}
            live={mode === "fixed" ? liveText : ""}
            required={!!fill && mode === "fixed" && liveMode !== "fixed"}
            limit={LENGTH}
            onRestore={() => {
              setText(liveText);
              setMode(fill ? liveMode : "fixed");
            }}
            placeholder={mode === "fixed" ? (now === undefined ? "default" : fill ? `now ${short(now)}` : inherited(short(now))) : mode === "fill" ? "Fill" : "Hug"}
            disabled={mode !== "fixed"}
            from={now}
            onChange={setText}
          />
        </div>
        {fill && (
          <Segmented<Mode>
            label={`${name} mode`}
            value={mode}
            options={["fixed", "hug", "fill"]}
            onChange={chooseMode}
            titles={{
              fixed: `A number of logical pixels${expanded ? ". Takes the Expanded around it away" : ""}`,
              hug: `No size in the source: as big as its content${expanded ? ". Takes the Expanded around it away" : ""}`,
              fill:
                expanded || option?.how === "expand"
                  ? `Expanded: takes the space left in the ${flex?.parent ?? "Row or Column"}`
                  : "double.infinity: as wide (or tall) as the parent allows",
            }}
            disabled={{
              ...(locked ? { fixed: locked, hug: locked } : {}),
              ...(cantFill && !isFill ? { fill: cantFill } : {}),
            }}
          />
        )}
        {classified.kind !== "literal" && classified.kind !== "absent" && <ValueBadge value={classified} />}
      </div>
      {fill && (locked ?? (isFill ? undefined : cantFill)) && (
        <p className="text-[11px] text-muted-foreground">{locked ?? `Fill is not available: ${cantFill}`}</p>
      )}
    </div>
  );
}

const positionSides = ["left", "top", "right", "bottom"] as const;

export function PositionSection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  const info = useEditor((s) => (s.sourceInfo && s.sourceInfo.runtimeId === s.selection?.runtimeId ? s.sourceInfo : undefined));
  const present = positionSides.filter((side) => {
    const src = info?.ok ? info.properties.find((p) => p.name === side) : undefined;
    if (src) return src.present;
    const raw = property(properties, side);
    return !!raw && raw.value !== "null";
  });
  return (
    <Block title="Position">
      {present.length === 0 && <p className="text-[11px] text-muted-foreground">No anchors are set. New ones aren't added here, so a Positioned can't end up with left, right and width together.</p>}
      {info && !info.ok && <p className="text-[11px] text-muted-foreground">{info.error.message}</p>}
      {present.map((side) => (
        <PositionEditor key={side} record={record} side={side} text={property(properties, side)?.value ?? ""} />
      ))}
    </Block>
  );
}

function PositionEditor({ record, side, text }: { record: WidgetRecord; side: (typeof positionSides)[number]; text: string }) {
  const source = useSourceProperty(side);
  const inspected = source.property;
  const classified = sourceClassified(source);
  const liveText = inspected?.number !== undefined ? String(inspected.number) : text;
  const [draft, setDraft] = useDraft(`position-${side}`, inspected ? readingOf(inspected) : text, () => liveText);
  const live = Number(liveText);
  const n = num(draft, SIGNED);
  const changed = classified.editable && n !== undefined && n !== live;
  const op: ImplementedOperation | undefined = changed ? { type: "setPosition", widgetId: record.runtimeId, [side]: n } : undefined;
  usePending(`position-${side}`, `${side} ${n ?? ""}`, op);
  if (!classified.editable) return <ReadOnlyValue label={side} text={inspected?.text ?? text} value={classified} />;
  return (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">
        <NumberField id={`pos-${side}`} label={side[0].toUpperCase() + side.slice(1)} value={draft} live={liveText} limit={SIGNED} onChange={setDraft} />
      </div>
      <ValueBadge value={classified} />
    </div>
  );
}

export function AlignmentSection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  const main = useAxis(record, properties, "main");
  const cross = useAxis(record, properties, "cross");
  const showGrid = main.canSet && cross.canSet;
  const gap = record.supportedOperations.includes("setSpacing");
  const packed = main.value || main.live;
  return (
    <Block title={gap ? "Alignment & gap" : "Alignment"}>
      <div className="flex items-start gap-3">
        {showGrid && (
          <AlignGrid
            label="Alignment grid"
            horizontal={record.widgetType === "Row"}
            main={main.value || main.live}
            cross={cross.value || cross.live}
            onChange={(m, c) => {
              main.setValue(m);
              cross.setValue(c);
            }}
          />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          {main.canSet && (
            <Segmented<"packed" | "spaced">
              label="Distribution"
              value={packed === "spaceBetween" ? "spaced" : packed && ["start", "center", "end"].includes(packed) ? "packed" : undefined}
              options={["packed", "spaced"]}
              onChange={(v) => main.setValue(v === "spaced" ? "spaceBetween" : "start")}
              titles={{ packed: "Children together (mainAxisAlignment start)", spaced: "Space between children (mainAxisAlignment spaceBetween)" }}
            />
          )}
          {gap && <GapSection record={record} bare />}
        </div>
      </div>
      {gap && <SpacerNote record={record} />}
      <div className="space-y-1.5">
        <AxisEditor record={record} axis="main" state={main} />
        <AxisEditor record={record} axis="cross" state={cross} />
      </div>
    </Block>
  );
}

function useAxis(record: WidgetRecord, properties: WidgetProperty[] | undefined, axis: "main" | "cross") {
  const name = axis === "main" ? "mainAxisAlignment" : "crossAxisAlignment";
  const raw = property(properties, name);
  const source = useSourceProperty(name);
  const inspected = source.property;
  const classified = sourceClassified(source);
  const options = axis === "main" ? mainAxisAlignments : crossAxisAlignments;
  const canSet = canInsert(classified);
  const live = (inspected?.enumValue as AlignmentValue | undefined) ?? alignmentName(raw?.value);
  const [value, setValue] = useDraft<AlignmentValue | "">(
    `align-${axis}`,
    inspected ? `src:${inspected.state}:${inspected.enumValue ?? ""}` : (raw?.value ?? ""),
    () => (live && (options as readonly string[]).includes(live) ? live : ""),
  );
  const changed = canSet && value !== "" && value !== live;
  usePending(
    `align-${axis}`,
    `${axis} ${value}`,
    changed ? { type: "setAlignment", widgetId: record.runtimeId, axis, value } : undefined,
  );
  return { raw, inspected, classified, options, canSet, live, value, setValue };
}

function AxisEditor({ record, axis, state }: { record: WidgetRecord; axis: "main" | "cross"; state: ReturnType<typeof useAxis> }) {
  const { raw, inspected, classified, options, canSet, value, setValue } = state;
  const caption = axis === "main" ? (record.widgetType === "Row" ? "Main · horizontal" : "Main · vertical") : record.widgetType === "Row" ? "Cross · vertical" : "Cross · horizontal";
  if (!canSet) return <ReadOnlyValue label={caption} text={inspected?.text ?? raw?.value} value={classified} />;
  return (
    <label className="flex items-center gap-2 text-[13px]" title={caption}>
      <span className="w-16 shrink-0 text-muted-foreground">{axis === "main" ? "Main" : "Cross"}</span>
      <Select
        aria-label={caption}
        value={value}
        onChange={(e) => setValue(e.target.value as AlignmentValue)}
      >
        {value === "" && <option value="">not set</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
      {classified.kind !== "literal" && classified.kind !== "absent" && <ValueBadge value={classified} />}
    </label>
  );
}

export function TypographySection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  const painted = useEditor((s) => (s.selection?.runtimeId === record.runtimeId ? s.selection.text : undefined));
  const sizeRaw = property(properties, "size");
  const weightRaw = property(properties, "weight");
  const sizeSource = useSourceProperty("fontSize");
  const weightSource = useSourceProperty("fontWeight");
  const sizeClass = sourceClassified(sizeSource);
  const weightClass = sourceClassified(weightSource);
  const liveSize = sizeSource.property?.number ?? (sizeClass.editable ? Number(sizeRaw?.value) : undefined);
  const liveWeight = (weightSource.property?.enumValue as FontWeightName | undefined) ?? fontWeightName(weightRaw?.value);
  // What the app paints with: shown for what is not written here, never put in a draft.
  const nowWeight = fontWeightName(painted?.fontWeight);
  const [size, setSize, sizeText] = useDraft("typography.size", readingOf(sizeSource.property), () => (liveSize !== undefined && Number.isFinite(liveSize) ? String(liveSize) : ""));
  const [weight, setWeight] = useDraft<FontWeightName | "">("typography.weight", readingOf(weightSource.property), () => liveWeight ?? "");
  const sizeCan = canInsert(sizeClass);
  const weightCan = canInsert(weightClass);
  const heightSource = useSourceProperty("height");
  const heightClass = sourceClassified(heightSource);
  const heightCan = heightSource.property !== undefined && canInsert(heightClass);
  const liveHeight = heightSource.property?.number;
  const [lineHeight, setLineHeight, heightText] = useDraft("typography.height", readingOf(heightSource.property), () => (liveHeight !== undefined ? String(liveHeight) : ""));
  const fontSize = num(size, POSITIVE);
  const lh = num(lineHeight, POSITIVE);
  const sizeChanged = sizeCan && fontSize !== undefined && fontSize !== liveSize;
  const weightChanged = weightCan && weight !== "" && weight !== liveWeight;
  const heightChanged = heightCan && lh !== undefined && lh !== liveHeight;
  usePending("typography", "Text style", sizeChanged || weightChanged || heightChanged ? {
    type: "setTextStyle",
    widgetId: record.runtimeId,
    ...(sizeChanged ? { fontSize } : {}),
    ...(weightChanged ? { fontWeight: weight } : {}),
    ...(heightChanged ? { lineHeight: lh } : {}),
  } : undefined);

  return (
    <Block title="Typography">
      {sizeCan ? (
        <NumberField id="font-size" label="Size" value={size} live={sizeText} limit={POSITIVE} placeholder={inherited(painted && short(painted.fontSize)) ?? "not set"} from={painted?.fontSize} onChange={setSize} />
      ) : (
        <ReadOnlyValue label="Size" text={withCode(painted && short(painted.fontSize), sizeSource.property?.text) ?? sizeRaw?.value} value={sizeClass} />
      )}
      {weightCan ? (
        <label className="flex items-center gap-1.5 text-xs">
          <span className="w-14 shrink-0 text-muted-foreground">Weight</span>
          <Select aria-label="Weight" value={weight} onChange={(e) => setWeight(e.target.value as FontWeightName | "")} className={cn("h-6 text-xs", weight === "" && "text-faint")}>
            {(liveWeight === undefined || weight === "") && <option value="">{inherited(nowWeight) ?? "not set"}</option>}
            {fontWeights.map((w) => (
              <option key={w} value={w}>{w}</option>
            ))}
          </Select>
        </label>
      ) : (
        <ReadOnlyValue label="Weight" text={withCode(nowWeight, weightSource.property?.text) ?? weightRaw?.value} value={weightClass} />
      )}
      {heightSource.property === undefined ? null : heightCan ? (
        <NumberField id="line-height" label="Line height" value={lineHeight} live={heightText} limit={POSITIVE} placeholder={inherited(painted?.height === undefined ? undefined : short(painted.height)) ?? "font default"} from={painted?.height} onChange={setLineHeight} />
      ) : (
        <ReadOnlyValue label="Line height" text={heightSource.property?.text} value={heightClass} />
      )}
    </Block>
  );
}

const colorLabel: Record<string, string> = { color: "Color", backgroundColor: "Background", foregroundColor: "Foreground" };

export function AppearanceSection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  const available = colorArguments[record.widgetType.split("<")[0]] ?? {};
  const keys = Object.keys(available) as ColorProperty[];
  return (
    <Block title="Fill">
      {keys.map((key) => (
        <ColorEditor key={key} record={record} properties={properties} property={key} sourceName={available[key] ?? key} />
      ))}
    </Block>
  );
}

function ColorEditor({ record, properties, property: colorProperty, sourceName }: { record: WidgetRecord; properties?: WidgetProperty[]; property: ColorProperty; sourceName: string }) {
  const raw = property(properties, sourceName) ?? property(properties, colorProperty);
  const source = useSourceProperty(sourceName);
  const inspected = source.property;
  const classified = sourceClassified(source);
  const tokens = useEditor((s) => s.tokens);
  const label = colorLabel[sourceName] ?? colorLabel[colorProperty] ?? colorProperty;
  const painted = useEditor((s) => (s.selection?.runtimeId === record.runtimeId ? s.selection.text?.color : undefined));
  // The source first: for a button's style or a decoration the app's own description of the widget has no colour.
  const written = inspected?.color && (inspected.color.startsWith("#FF") ? `#${inspected.color.slice(3)}` : inspected.color);
  const live = written || parseColor(raw?.value);
  // Phase 7 S3: a package token is shown and written by name.
  const liveToken = inspected?.state === "token" ? inspected.token?.name : undefined;
  const liveDraft: ColorDraft = liveToken ? { token: liveToken } : { hex: live ?? "" };
  const [draft, setDraft] = useDraft<ColorDraft>(`color-${colorProperty}`, inspected ? readingOf(inspected) : (raw?.value ?? ""), () => liveDraft, (d) => sameDraft(d, liveDraft));
  const can = canInsert(classified);
  const changed = can && colorDraftValid(draft) && !sameDraft(draft, liveDraft);
  usePending(
    `color-${colorProperty}`,
    `${colorLabel[colorProperty] ?? colorProperty} ${draft.token ?? draft.hex}`,
    changed
      ? { type: "setColor", widgetId: record.runtimeId, property: colorProperty, ...(draft.token ? { token: draft.token } : { value: colorValue(draft.hex!)! }) }
      : undefined,
  );
  const tokenInfo = liveToken ? (tokens.find((t) => t.name === liveToken) ?? inspected?.token) : undefined;
  const [tokenValue, setTokenValue, tokenLive] = useDraft(`token-${colorProperty}`, `tv:${liveToken ?? ""}:${tokenInfo?.value ?? ""}`, () => tokenInfo?.value ?? "");
  const tokenValueChanged = !!liveToken && !!tokenInfo?.value && !!argbOf(tokenValue) && argbOf(tokenValue) !== argbOf(tokenInfo.value);
  usePending(
    `token-${colorProperty}`,
    `${liveToken} value ${tokenValue}`,
    tokenValueChanged ? { type: "setTokenValue", widgetId: record.runtimeId, token: liveToken!, value: argbOf(tokenValue)! } : undefined,
  );
  if (!can) {
    return (
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        {inspected?.token?.theme ? (
          <>
            <span className="w-14 shrink-0 text-muted-foreground">{label}</span>
            <span className="min-w-0 flex-1">
              <TokenChip token={inspected.token} />
            </span>
            <ValueBadge value={classified} />
          </>
        ) : (
          <ReadOnlyValue label={label} text={inspected?.text ?? raw?.value} value={classified} />
        )}
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <ColorField
        id={`color-${colorProperty}`}
        label={label}
        value={draft}
        live={liveDraft}
        onChange={setDraft}
        onLink={inspected?.color && !liveToken ? (token) => ({ type: "setColor", widgetId: record.runtimeId, property: colorProperty, token }) : undefined}
        now={parseColor(painted)}
        empty={inspected?.present && !live ? inspected.text : undefined}
        trailing={classified.kind === "absent" || classified.kind === "token" ? undefined : <ValueBadge value={classified} />}
      />
      {tokenInfo?.value && draft.token === liveToken && <TokenValueEditor token={tokenInfo} value={tokenValue} live={tokenLive} onChange={setTokenValue} />}
    </div>
  );
}

export function ArrangeSection({ record, parent }: { record: WidgetRecord; parent: WidgetRecord }) {
  const records = useEditor((s) => s.records);
  const known = fileLists(useEditor((s) => s.sourceInfo), records);
  const p = placesOf(parent, records, known);
  const index = placeIndex(p, record.runtimeId);
  const here = p.places[index]?.rank ?? -1;
  // The draft is a position in the source list (what one `for` makes is one): scrolling changes what is on screen, not this.
  const [rank, setRank] = useDraft("arrange", String(here), () => here);
  const drafted = p.places.findIndex((x) => x.rank === rank);
  // Its new neighbour is scrolled away: nothing to anchor to until it is back.
  const target = drafted < 0 ? index : drafted;
  const setTarget = (to: number) => setRank(p.places[to].rank);
  const step = target === index ? undefined : moveTo(record, parent, records, target, known);
  const blocked = index < 0 ? undefined : moveReason(record, parent, records, known);
  usePending(
    "arrange",
    `Move to ${(step?.rank ?? 0) + 1}`,
    index >= 0 && step?.anchor
      ? { type: "reorderChild", parentWidgetId: parent.runtimeId, widgetId: record.runtimeId, targetIndex: step.rank, anchor: step.anchor }
      : undefined,
  );
  if (index < 0) return null;
  const stack = parent.widgetType === "Stack";
  /** Why the draft can't go one further, or undefined. Back to where it is now is always possible. */
  const stop = (to: number) => blocked ?? (to === index ? undefined : moveTo(record, parent, records, to, known).reason);
  const [up, down] = [stop(target - 1), stop(target + 1)];
  const there = p.places[target];
  const name = records[there?.ids[0]]?.widgetType ?? "?";
  // The ends explain themselves; anything else is said below, not only on hover.
  const why = [up, down].find((r) => r && !r.startsWith("Already"));
  return (
    <Block title={stack ? "Order in Stack" : `Order in ${parent.widgetType}`}>
      <div className="flex items-center gap-1">
        <span className="w-14 shrink-0 text-xs text-muted-foreground">{p.places[index].rank + 1} of {p.total}</span>
        <Button size="sm" variant="secondary" aria-label={stack ? "Send backward" : "Move up"} title={up} disabled={!!up} onClick={() => setTarget(target - 1)}>
          {stack ? "Backward" : "Up"}
        </Button>
        <Button size="sm" variant="secondary" aria-label={stack ? "Bring forward" : "Move down"} title={down} disabled={!!down} onClick={() => setTarget(target + 1)}>
          {stack ? "Forward" : "Down"}
        </Button>
        <span className="truncate text-[11px] text-muted-foreground">
          {target === index ? "here" : there && there.ids.length > 1 ? `${target < index ? "before" : "after"} the ${there.ids.length} ${name} widgets` : `where ${name} is`}
        </span>
      </div>
      {why && <p className="text-[11px] text-muted-foreground">{why}</p>}
    </Block>
  );
}

/** One-shot structural edits. They are not drafts: each click writes, the same way the context menu does. */
