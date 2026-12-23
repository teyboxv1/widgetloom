import { alignment2DValues, flexFits, type Alignment2DValue, type FlexFitValue, type SpacerInfo, type WidgetProperty, type WidgetRecord } from "@widgetloom/protocol";
import { useContext } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useEditor } from "../store";
import { dropChange } from "./drafts";
import { NumberField, ReadOnlyValue, ValueBadge } from "./fields";
import { COUNT, LENGTH, num } from "./limits";
import { LockedReason } from "./LockedNotice";
import { DraftContext, useDraft, usePending } from "./pending";
import { Block, canInsert, property, sourceClassified, useSourceProperty } from "./sections";

/** Source key for drafts: what they were typed over. */
const keyOf = (p: { state: string; text?: string; enumValue?: string; number?: number } | undefined, raw?: string) =>
  p ? `src:${p.state}:${p.text ?? ""}:${p.enumValue ?? ""}:${p.number ?? ""}` : (raw ?? "");

/** Expanded / Flexible: the flex factor, and Flexible's fit. One `setFlex` for both. */
export function FlexSection({ record, properties }: { record: WidgetRecord; properties?: WidgetProperty[] }) {
  const flexSource = useSourceProperty("flex");
  const fitSource = useSourceProperty("fit");
  const flexInfo = flexSource.property;
  const fitInfo = fitSource.property;
  const flexClass = sourceClassified(flexSource);
  const fitClass = sourceClassified(fitSource);
  const flexible = record.widgetType === "Flexible";

  // Absent means the constructor default: flex 1, and FlexFit.loose for Flexible.
  const liveFlex = flexInfo?.state === "literal" ? flexInfo.number : flexInfo?.state === "absent" ? 1 : undefined;
  const liveFit = (fitInfo?.state === "literal" ? fitInfo.enumValue : fitInfo?.state === "absent" ? "loose" : undefined) as FlexFitValue | undefined;
  const [flexText, setFlexText, flexLive] = useDraft("flex.factor", keyOf(flexInfo, property(properties, "flex")?.value), () => (liveFlex === undefined ? "" : String(liveFlex)));
  const [fit, setFit] = useDraft<FlexFitValue | "">("flex.fit", keyOf(fitInfo), () => liveFit ?? "");

  const n = num(flexText, COUNT);
  const flexChanged = canInsert(flexClass) && n !== undefined && n !== liveFlex;
  const fitChanged = flexible && canInsert(fitClass) && fit !== "" && fit !== liveFit;
  usePending(
    "flex",
    [flexChanged ? `flex ${n}` : "", fitChanged ? `fit ${fit}` : ""].filter(Boolean).join(", "),
    flexChanged || fitChanged
      ? { type: "setFlex", widgetId: record.runtimeId, ...(flexChanged && { flex: n }), ...(fitChanged && { fit: fit as FlexFitValue }) }
      : undefined,
  );

  return (
    <Block title="Flex">
      {canInsert(flexClass) ? (
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <NumberField id="flex-factor" label="Flex" value={flexText} live={flexLive} limit={COUNT} placeholder="1" onChange={setFlexText} />
          </div>
          <ValueBadge value={flexClass.kind === "absent" ? { ...flexClass, note: "Not set. Flutter uses 1." } : flexClass} />
        </div>
      ) : (
        <ReadOnlyValue label="Flex" text={flexInfo?.text} value={flexClass} />
      )}
      {flexible &&
        (canInsert(fitClass) ? (
          <label className="flex items-center gap-1.5 text-xs">
            <span className="w-28 shrink-0 text-muted-foreground">Fit</span>
            <Select aria-label="Fit" value={fit} onChange={(e) => setFit(e.target.value as FlexFitValue)} className="h-6 text-xs">
              {flexFits.map((f) => (
                <option key={f} value={f}>
                  {f === "tight" ? "tight (fill)" : "loose (up to)"}
                </option>
              ))}
            </Select>
            <ValueBadge value={fitClass} />
          </label>
        ) : (
          <ReadOnlyValue label="Fit" text={fitInfo?.text} value={fitClass} />
        ))}
      {!flexible && <p className="text-[11px] text-muted-foreground">Expanded always fills (FlexFit.tight). Wrap with Flexible to let the child be smaller.</p>}
    </Block>
  );
}

/** What is known about the spacers of the selected Row or Column. */
const useSpacers = (record: WidgetRecord): SpacerInfo | undefined =>
  useEditor((s) => (s.sourceInfo?.ok && s.sourceInfo.runtimeId === record.runtimeId ? s.sourceInfo.spacers : undefined));

/** The distance that spacers make between all the widgets, when it is the same everywhere. */
const evenDistance = (spacers: SpacerInfo) => (spacers.distances.every((d) => d === spacers.distances[0]) ? spacers.distances[0] : undefined);

/**
 * Empty SizedBoxes between the widgets, and the button that replaces them with
 * a gap. What that would move is said here, before anything is written.
 */
export function SpacerNote({ record }: { record: WidgetRecord }) {
  const spacers = useSpacers(record);
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const { owner } = useContext(DraftContext);
  // Spacers only at the start or the end are no gap.
  if (!spacers || (!spacers.refusal && spacers.distances.length === 0)) return null;
  const { count, refusal, value, changes = [] } = spacers;
  const even = evenDistance(spacers);
  return (
    <div className="space-y-1.5 text-[12px] leading-snug">
      <p>
        Spacers found: {count}.{refusal || even === undefined ? "" : ` They make a gap of ${even}.`}
      </p>
      {refusal ? <LockedReason>{refusal}</LockedReason> : changes.map((c) => <LockedReason key={c}>{c}</LockedReason>)}
      {!refusal && value !== undefined && value > 0 && (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          title={`Removes the spacers and sets a gap of ${value}`}
          onClick={() => {
            // What was typed there is answered by this.
            dropChange(owner.key, "gap");
            requestApply({ type: "setSpacing", widgetId: record.runtimeId, value });
          }}
        >
          {even === undefined ? `Make every gap ${value}` : "Convert to gap"}
        </Button>
      )}
    </div>
  );
}

/**
 * Row / Column `spacing:` between children (Flutter 3.27+). With spacers
 * between them it shows the distance they make; a new value replaces them.
 */
export function GapSection({ record, bare }: { record: WidgetRecord; bare?: boolean }) {
  const source = useSourceProperty("spacing");
  const info = source.property;
  const classified = sourceClassified(source);
  const spacers = useSpacers(record);
  const between = spacers && !spacers.refusal && spacers.distances.length > 0 ? spacers : undefined;
  const own = info?.state === "literal" ? info.number : info?.state === "absent" ? 0 : undefined;
  const live = between ? evenDistance(between) : own;
  const mixed = !!between && live === undefined;
  const [text, setText, liveText] = useDraft("gap", `${keyOf(info)}${between ? `|${between.distances.join(",")}` : ""}`, () => (live === undefined ? "" : String(live)));
  const n = num(text, LENGTH);
  const can = canInsert(classified) && !spacers?.refusal;
  const changed = can && n !== undefined && n !== live;
  usePending("gap", `gap ${n ?? ""}`, changed ? { type: "setSpacing", widgetId: record.runtimeId, value: n! } : undefined);
  const name = record.widgetType === "Row" ? "Between (horizontal)" : "Between (vertical)";
  if (bare) {
    return can ? (
      <NumberField
        id="gap"
        label="Gap"
        ariaLabel={name}
        caption={<span className="text-[13px]">Gap</span>}
        value={text}
        live={liveText}
        limit={LENGTH}
        placeholder={mixed ? "Mixed" : "0"}
        onChange={setText}
      />
    ) : (
      <ReadOnlyValue label="Gap" text={spacers?.refusal ? "Spacers" : info?.text} value={classified} />
    );
  }
  return (
    <Block title="Gap">
      {can ? (
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <NumberField id="gap" label={name} value={text} live={liveText} limit={LENGTH} placeholder={mixed ? "Mixed" : "0"} onChange={setText} />
          </div>
          <ValueBadge value={classified.kind === "absent" ? { ...classified, note: between ? "Made by spacers. A value here replaces them." : "Not set, so there is no gap. Type a value to add one." } : classified} />
        </div>
      ) : (
        <ReadOnlyValue label="Gap" text={spacers?.refusal ? "Spacers" : info?.text} value={classified} />
      )}
      <SpacerNote record={record} />
    </Block>
  );
}

/** `AlignmentDirectional` constant names, as the grid's physical names. */
const physicalOf = (name: string | undefined): Alignment2DValue | undefined => {
  if (!name) return undefined;
  const mapped = name.replace("Start", "Left").replace("End", "Right");
  return (alignment2DValues as readonly string[]).includes(mapped) ? (mapped as Alignment2DValue) : undefined;
};

/** What the constructor does with no `alignment:`, as a grid point (none for Container). */
const defaultAlignment: Record<string, Alignment2DValue | undefined> = { Align: "center", Stack: "topLeft" };

/** Align / Container / Stack: one of the nine Alignment constants. */
export function Alignment2DSection({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("alignment");
  const info = source.property;
  const classified = sourceClassified(source);
  // Stack's default (AlignmentDirectional.topStart) is directional, so a new value is written in that family.
  const directional = info?.state === "literal" ? !!info.directional : info?.state === "absent" && record.widgetType === "Stack";
  const live = info?.state === "literal" ? physicalOf(info.enumValue) : info?.state === "absent" ? defaultAlignment[record.widgetType] : undefined;
  const [value, setValue] = useDraft<Alignment2DValue | undefined>("alignment2d", keyOf(info), () => live);
  const editable = canInsert(classified);
  const changed = editable && value !== undefined && value !== live;
  usePending("alignment2d", `alignment ${value ?? ""}`, changed ? { type: "setAlignment2D", widgetId: record.runtimeId, value: value! } : undefined);

  if (!editable) {
    return (
      <Block title="Align child">
        <ReadOnlyValue label="Alignment" text={info?.text} value={classified} />
      </Block>
    );
  }
  const label = (v: Alignment2DValue) => (directional ? v.replace("Left", "Start").replace("Right", "End") : v);
  return (
    <Block title="Align child">
      <div className="flex items-start gap-2">
        <div role="radiogroup" aria-label="Alignment" className="grid w-[72px] shrink-0 grid-cols-3 gap-0.5 rounded-sm border border-border p-0.5">
          {alignment2DValues.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={value === v}
              aria-label={label(v)}
              title={`${directional ? "AlignmentDirectional" : "Alignment"}.${label(v)}`}
              onClick={() => setValue(v)}
              className={cn(
                "flex h-5 items-center justify-center rounded-[2px] hover:bg-accent",
                value === v && "bg-primary/20",
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full bg-muted-foreground", value === v && "bg-primary", live === v && value !== v && "bg-foreground")} />
            </button>
          ))}
        </div>
        <div className="min-w-0 space-y-1 text-[11px] text-muted-foreground">
          <div className="font-mono text-foreground">{value ? label(value) : "none"}</div>
          <ValueBadge value={classified.kind === "absent" ? { ...classified, note: info?.reason ?? "Not set. Pick a place to set it." } : classified} />
          {directional && <p>Start and End follow the text direction.</p>}
        </div>
      </div>
    </Block>
  );
}
