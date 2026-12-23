import { textAligns, textOverflows, type TextAlignValue, type TextOverflowValue, type WidgetRecord } from "@widgetloom/protocol";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { NumberField, ReadOnlyValue } from "./fields";
import { COUNT, num } from "./limits";
import { useDraft, usePending } from "./pending";
import { useEditor } from "../store";
import { Block, canInsert, readingOf, sourceClassified, useSourceProperty } from "./sections";
import { inherited } from "./values";

/** textAlign, maxLines and overflow of a Text: one `setTextLayout`. */
export function TextLayoutSection({ record }: { record: WidgetRecord }) {
  const painted = useEditor((s) => s.selection?.text);
  const alignSource = useSourceProperty("textAlign");
  const linesSource = useSourceProperty("maxLines");
  const overflowSource = useSourceProperty("overflow");
  const alignClass = sourceClassified(alignSource);
  const linesClass = sourceClassified(linesSource);
  const overflowClass = sourceClassified(overflowSource);
  const liveAlign = alignSource.property?.enumValue as TextAlignValue | undefined;
  const liveLines = linesSource.property?.number;
  const liveOverflow = overflowSource.property?.enumValue as TextOverflowValue | undefined;
  const [align, setAlign] = useDraft<TextAlignValue | "">("text-layout.align", readingOf(alignSource.property), () => liveAlign ?? "");
  const [lines, setLines, linesText] = useDraft("text-layout.lines", readingOf(linesSource.property), () => (liveLines !== undefined ? String(liveLines) : ""));
  const [overflow, setOverflow] = useDraft<TextOverflowValue | "">("text-layout.overflow", readingOf(overflowSource.property), () => liveOverflow ?? "");

  const alignCan = alignSource.property !== undefined && canInsert(alignClass);
  const linesCan = linesSource.property !== undefined && canInsert(linesClass);
  const overflowCan = overflowSource.property !== undefined && canInsert(overflowClass);
  const n = num(lines, COUNT);
  const alignChanged = alignCan && align !== "" && align !== liveAlign;
  const linesChanged = linesCan && n !== undefined && n !== liveLines;
  const overflowChanged = overflowCan && overflow !== "" && overflow !== liveOverflow;
  usePending("text-layout", "Text layout", alignChanged || linesChanged || overflowChanged ? {
    type: "setTextLayout",
    widgetId: record.runtimeId,
    ...(alignChanged ? { textAlign: align as TextAlignValue } : {}),
    ...(linesChanged ? { maxLines: n } : {}),
    ...(overflowChanged ? { overflow: overflow as TextOverflowValue } : {}),
  } : undefined);

  const select = <T extends string>(label: string, value: T | "", set: (v: T | "") => void, options: readonly T[], live: T | undefined, now: string | undefined) => (
    <label className="flex items-center gap-1.5 text-xs">
      <span className="w-14 shrink-0 text-muted-foreground">{label}</span>
      <Select aria-label={label} value={value} onChange={(e) => set(e.target.value as T | "")} className={cn("h-6 text-xs", value === "" && "text-faint")}>
        {(live === undefined || value === "") && <option value="">{inherited(now) ?? "not set"}</option>}
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </Select>
    </label>
  );
  return (
    <Block title="Text layout">
      {alignCan ? select("Align", align, setAlign, textAligns, liveAlign, painted?.textAlign) : <ReadOnlyValue label="Align" text={alignSource.property?.text} value={alignClass} />}
      {linesCan ? (
        <NumberField id="max-lines" label="Max lines" value={lines} live={linesText} limit={COUNT} placeholder="no limit" onChange={setLines} />
      ) : (
        <ReadOnlyValue label="Max lines" text={linesSource.property?.text} value={linesClass} />
      )}
      {overflowCan ? select("Overflow", overflow, setOverflow, textOverflows, liveOverflow, painted?.overflow) : <ReadOnlyValue label="Overflow" text={overflowSource.property?.text} value={overflowClass} />}
    </Block>
  );
}
