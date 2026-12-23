import type { WidgetRecord } from "@widgetloom/protocol";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useEditor } from "../store";
import { NumberField, ReadOnlyValue, ValueBadge } from "./fields";
import { LENGTH, num } from "./limits";
import { useDraft, usePending } from "./pending";
import { Block, canInsert, readingOf, sourceClassified, useSourceProperty } from "./sections";

const MAX_SHOWN = 60;

/** Names matching [query]: every word must appear; names starting with the query come first. */
export function searchIcons(names: string[], query: string, limit = MAX_SHOWN): string[] {
  const words = query.toLowerCase().trim().split(/[\s_]+/).filter(Boolean);
  if (words.length === 0) return names.slice(0, limit);
  const joined = words.join("_");
  const hits = names.filter((n) => words.every((w) => n.includes(w)));
  hits.sort((a, b) => Number(!a.startsWith(joined)) - Number(!b.startsWith(joined)) || a.length - b.length || a.localeCompare(b));
  return hits.slice(0, limit);
}

/** The `Icons.*` glyph and size of an `Icon(...)`. */
export function IconSection({ record }: { record: WidgetRecord }) {
  const glyphSource = useSourceProperty("icon");
  const sizeSource = useSourceProperty("size");
  const glyphClass = sourceClassified(glyphSource);
  const sizeClass = sourceClassified(sizeSource);
  const names = useEditor((s) => s.iconNames);
  const current = glyphClass.editable ? glyphSource.property?.enumValue : undefined;
  const [picked, setPicked] = useDraft<string | undefined>("icon", readingOf(glyphSource.property), () => current);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => searchIcons(names, query), [names, query]);

  const liveSize = sizeSource.property?.number;
  const [size, setSize] = useDraft("icon-size", readingOf(sizeSource.property), () => "", (v) => v !== "" && Number(v) === liveSize);
  const sizeCan = record.supportedOperations.includes("setDimension") && canInsert(sizeClass);
  const sizeValue = num(size, LENGTH);
  const sizeChanged = sizeCan && sizeValue !== undefined && sizeValue !== liveSize;

  const glyphChanged = current !== undefined && picked !== undefined && picked !== current;
  usePending("icon", "Icon", glyphChanged ? { type: "setIcon", widgetId: record.runtimeId, value: picked } : undefined);
  usePending("icon-size", "Icon size", sizeChanged ? { type: "setDimension", widgetId: record.runtimeId, dimension: "width", value: sizeValue } : undefined);

  return (
    <Block title="Icon">
      {current === undefined ? (
        <ReadOnlyValue label="Glyph" text={glyphSource.property?.text} value={glyphClass} />
      ) : (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="w-14 shrink-0 text-muted-foreground">Glyph</span>
            <span className="min-w-0 flex-1 truncate font-mono" data-testid="icon-glyph">
              Icons.{picked ?? current}
            </span>
            <ValueBadge value={glyphClass} />
          </div>
          <Input aria-label="Search icons" placeholder={names.length ? `Search ${names.length} icons` : "Loading icons…"} value={query} onChange={(e) => setQuery(e.target.value)} />
          <div role="listbox" aria-label="Icons" className="max-h-40 overflow-y-auto rounded-sm border border-border">
            {shown.map((n) => (
              <button
                key={n}
                type="button"
                role="option"
                aria-selected={n === (picked ?? current)}
                onClick={() => setPicked(n)}
                className={cn("block w-full truncate px-1.5 py-0.5 text-left font-mono text-xs hover:bg-accent", n === (picked ?? current) && "bg-accent")}
              >
                {n}
              </button>
            ))}
            {names.length > 0 && shown.length === 0 ? <div className="px-1.5 py-1 text-xs text-muted-foreground">No icon matches.</div> : null}
          </div>
        </div>
      )}
      {sizeCan ? (
        <NumberField id="icon-size" label="Size" value={size} live="" limit={LENGTH} from={liveSize} placeholder={liveSize !== undefined ? String(liveSize) : "24 (theme)"} onChange={setSize} />
      ) : (
        <ReadOnlyValue label="Size" text={sizeSource.property?.text} value={sizeClass} />
      )}
    </Block>
  );
}
