import { clipValues, type ClipValue, type ImplementedOperation, type WidgetRecord } from "@widgetloom/protocol";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NumberField, ReadOnlyValue, ValueBadge } from "./fields";
import { LENGTH, SIGNED, colorValue, num } from "./limits";
import { SliderNumber } from "./controls";
import { ColorField, colorDraftValid, sameDraft, type ColorDraft } from "./tokens";
import { useDraft, usePending } from "./pending";
import { Block, canInsert, readingOf, sourceClassified, useSourceProperty } from "./sections";

/** Phase 7 S2: Options (visible, opacity, clip, scroll), Border and Shadow. */

/** Options: behaviour that wraps the widget (scrolling). */
export function OptionsSection({ record, parent }: { record: WidgetRecord; parent?: WidgetRecord }) {
  const scrollParent = parent?.widgetType === "SingleChildScrollView";
  const canScroll = scrollParent ? parent!.supportedOperations.includes("unwrapWidget") : record.supportedOperations.includes("wrapWidget");
  if (!canScroll) return null;
  return (
    <Block title="Options">
      <ScrollEditor record={record} parent={scrollParent ? parent : undefined} />
    </Block>
  );
}

/** Appearance: visible, opacity and clipping. */
export function LookSection({ record }: { record: WidgetRecord }) {
  const ops = new Set(record.supportedOperations);
  return (
    <Block title="Appearance">
      {ops.has("setVisible") && <VisibleEditor record={record} />}
      {ops.has("setOpacity") && <OpacityEditor record={record} />}
      {ops.has("setClip") && <ClipEditor record={record} />}
    </Block>
  );
}

function VisibleEditor({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("visible");
  const classified = sourceClassified(source);
  const p = source.property;
  const can = canInsert(classified) && p !== undefined;
  const live = p?.enumValue !== "false";
  const [on, setOn] = useDraft("visible", readingOf(p), () => live);
  usePending("visible", on ? "Show" : "Hide", can && on !== live ? { type: "setVisible", widgetId: record.runtimeId, visible: on } : undefined);
  if (!can) return <ReadOnlyValue label="Visible" text={p?.text} value={classified} />;
  return (
    <label className="flex min-h-7 items-center gap-2 text-[13px]" title={p?.reason}>
      <span className="w-16 shrink-0 text-muted-foreground">Visible</span>
      <span className="flex-1" />
      {classified.kind !== "default" && <ValueBadge value={classified} />}
      <input type="checkbox" aria-label="Visible" checked={on} onChange={(e) => setOn(e.target.checked)} />
    </label>
  );
}

function OpacityEditor({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("opacity");
  const classified = sourceClassified(source);
  const p = source.property;
  const can = canInsert(classified) && p !== undefined;
  const live = p?.number ?? 1;
  const [value, setValue] = useDraft("opacity", readingOf(p), () => live);
  usePending(
    "opacity",
    `Opacity ${Math.round(value * 100)}%`,
    can && value !== live ? { type: "setOpacity", widgetId: record.runtimeId, value } : undefined,
  );
  if (!can) return <ReadOnlyValue label="Opacity" text={p?.text} value={classified} />;
  return <SliderNumber id="opacity" label="Opacity" value={value} min={0} max={1} step={0.05} onChange={setValue} format={(n) => `${Math.round(n * 100)}%`} />;
}

function ClipEditor({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("clip");
  const classified = sourceClassified(source);
  const p = source.property;
  const can = canInsert(classified) && p !== undefined;
  const live = (p?.enumValue ?? "none") as ClipValue;
  const [value, setValue] = useDraft<ClipValue>("clip", readingOf(p), () => live);
  usePending("clip", `Clip ${value}`, can && value !== live ? { type: "setClip", widgetId: record.runtimeId, value } : undefined);
  if (!can) return <ReadOnlyValue label="Clip" text={p?.text} value={classified} />;
  return (
    <label className="flex items-center gap-2 text-[13px]" title={p?.reason}>
      <span className="w-16 shrink-0 text-muted-foreground">Clip</span>
      <Select aria-label="Clip" value={value} onChange={(e) => setValue(e.target.value as ClipValue)}>
        {clipValues.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
      <ValueBadge value={classified} />
    </label>
  );
}

/** Wraps in a SingleChildScrollView, or unwraps the one around it. */
function ScrollEditor({ record, parent }: { record: WidgetRecord; parent?: WidgetRecord }) {
  const live = parent !== undefined;
  const [on, setOn] = useDraft("scroll", String(live), () => live);
  const operation: ImplementedOperation | undefined =
    on === live ? undefined : on ? { type: "wrapWidget", widgetId: record.runtimeId, wrapper: "SingleChildScrollView" } : { type: "unwrapWidget", widgetId: parent!.runtimeId };
  usePending("scroll", on ? "Make scrollable" : "Remove scroll view", operation);
  return (
    <label className="flex min-h-7 items-center gap-2 text-[13px]" title="Wraps it in a SingleChildScrollView">
      <span className="flex-1 text-muted-foreground">Scrollable</span>
      <input type="checkbox" aria-label="Scrollable" checked={on} onChange={(e) => setOn(e.target.checked)} />
    </label>
  );
}

export function BorderSection({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("border");
  const classified = sourceClassified(source);
  const p = source.property;
  const can = canInsert(classified) && p !== undefined;
  const liveWidth = p?.present ? Number(p.values?.width ?? 1) : 0;
  const liveColor: ColorDraft =
    typeof p?.values?.colorToken === "string" ? { token: p.values.colorToken } : { hex: typeof p?.values?.color === "string" ? p.values.color : "" };
  const [draft, setDraft, live] = useDraft("border", `${readingOf(p)}:${JSON.stringify(p?.values ?? null)}`, () => ({
    width: String(liveWidth),
    color: liveColor.token || liveColor.hex ? liveColor : ({ hex: "#FF000000" } as ColorDraft),
  }));
  const width = num(draft.width, LENGTH);
  const changed = can && width !== undefined && (width !== liveWidth || (width > 0 && !sameDraft(draft.color, liveColor))) && (width === 0 || colorDraftValid(draft.color));
  usePending(
    "border",
    width === 0 ? "Remove border" : `Border ${draft.width} ${draft.color.token ?? draft.color.hex}`,
    changed
      ? { type: "setBorder", widgetId: record.runtimeId, width: width!, ...(width! > 0 && (draft.color.token ? { colorToken: draft.color.token } : { color: colorValue(draft.color.hex!)! })) }
      : undefined,
  );
  if (!can) {
    return (
      <Block title="Border">
        <ReadOnlyValue label="Border" text={p?.text} value={classified} />
      </Block>
    );
  }
  return (
    <Block title="Border">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <NumberField id="border-width" label="Width" value={draft.width} live={live.width} limit={LENGTH} placeholder="0" onChange={(v) => setDraft((now) => ({ ...now, width: v }))} />
        </div>
        <ValueBadge value={classified.kind === "absent" ? { ...classified, note: p?.reason ?? classified.note } : classified} />
      </div>
      {width !== 0 && <ColorField id="border-color" label="Color" value={draft.color} live={live.color} onChange={(c) => setDraft((now) => ({ ...now, color: c }))}
        onLink={p?.present && liveWidth > 0 && liveColor.hex ? (colorToken) => ({ type: "setBorder", widgetId: record.runtimeId, width: liveWidth, colorToken }) : undefined} />}
    </Block>
  );
}

interface ShadowDraft {
  on: boolean;
  color: ColorDraft;
  blur: string;
  x: string;
  y: string;
  spread: string;
}

export function ShadowSection({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("shadow");
  const classified = sourceClassified(source);
  const p = source.property;
  const can = canInsert(classified) && p !== undefined;
  const v = p?.values;
  const live: ShadowDraft = {
    on: !!p?.present,
    color: typeof v?.colorToken === "string" ? { token: v.colorToken } : { hex: typeof v?.color === "string" ? v.color : "#33000000" },
    blur: String(v?.blur ?? 8),
    x: String(v?.x ?? 0),
    y: String(v?.y ?? 2),
    spread: String(v?.spread ?? 0),
  };
  const [d, setD] = useDraft("shadow", `${readingOf(p)}:${JSON.stringify(p?.values ?? null)}`, () => live);
  const n = { blur: num(d.blur, LENGTH), x: num(d.x, SIGNED), y: num(d.y, SIGNED), spread: num(d.spread, SIGNED) };
  const valid = colorDraftValid(d.color) && Object.values(n).every((x) => x !== undefined);
  const same = d.on === live.on && (!d.on || (sameDraft(d.color, live.color) && n.blur === Number(live.blur) && n.x === Number(live.x) && n.y === Number(live.y) && n.spread === Number(live.spread)));
  usePending(
    "shadow",
    d.on ? `Shadow blur ${d.blur}, offset ${d.x}, ${d.y}` : "Remove shadow",
    !can || same || (d.on && !valid)
      ? undefined
      : {
          type: "setShadow",
          widgetId: record.runtimeId,
          value: d.on ? { ...(d.color.token ? { colorToken: d.color.token } : { color: colorValue(d.color.hex!)! }), blur: n.blur!, x: n.x!, y: n.y!, spread: n.spread! } : null,
        },
  );
  if (!can) {
    return (
      <Block title="Shadow">
        <ReadOnlyValue label="Shadow" text={p?.text} value={classified} />
      </Block>
    );
  }
  return (
    <Block title="Shadow">
      <div className="flex items-center gap-1.5">
        <span className="flex-1 text-xs text-muted-foreground">{d.on ? "Drop shadow" : "None"}</span>
        <Button size="sm" variant="secondary" onClick={() => setD((now) => ({ ...now, on: !now.on }))}>
          {d.on ? "Remove" : "Add shadow"}
        </Button>
        <ValueBadge value={classified} />
      </div>
      {d.on && (
        <>
          <ColorField id="shadow-color" label="Color" value={d.color} live={live.color} onChange={(c) => setD((now) => ({ ...now, color: c }))}
            onLink={p?.present && live.color.hex && typeof v?.color === "string"
              ? (colorToken) => ({ type: "setShadow", widgetId: record.runtimeId, value: { colorToken, blur: Number(live.blur), x: Number(live.x), y: Number(live.y), spread: Number(live.spread) } })
              : undefined} />
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField id="shadow-blur" label="Blur" value={d.blur} live={live.blur} limit={LENGTH} onChange={(t) => setD((now) => ({ ...now, blur: t }))} />
            <NumberField id="shadow-spread" label="Spread" value={d.spread} live={live.spread} limit={SIGNED} onChange={(t) => setD((now) => ({ ...now, spread: t }))} />
            <NumberField id="shadow-x" label="X" value={d.x} live={live.x} limit={SIGNED} onChange={(t) => setD((now) => ({ ...now, x: t }))} />
            <NumberField id="shadow-y" label="Y" value={d.y} live={live.y} limit={SIGNED} onChange={(t) => setD((now) => ({ ...now, y: t }))} />
          </div>
        </>
      )}
    </Block>
  );
}
