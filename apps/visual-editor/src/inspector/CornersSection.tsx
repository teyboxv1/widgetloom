import { cornerNames, type CornerRadii, type WidgetRecord } from "@widgetloom/protocol";
import { NumberField, ReadOnlyValue, ValueBadge } from "./fields";
import { LENGTH, num } from "./limits";
import { SidesToggle } from "./controls";
import { useDraft, usePending } from "./pending";
import { Block, canInsert, readingOf, sourceClassified, useSourceProperty } from "./sections";

const cornerLabel: Record<(typeof cornerNames)[number], string> = {
  topLeft: "Top left",
  topRight: "Top right",
  bottomRight: "Bottom right",
  bottomLeft: "Bottom left",
};

/**
 * Corner radius of a BoxDecoration or ClipRRect: one value for all corners,
 * or each corner separately (Phase 7 S2, written as BorderRadius.only).
 */
export function CornersSection({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("radius");
  const classified = sourceClassified(source);
  const p = source.property;
  const can = canInsert(classified) && p !== undefined;
  const live: number[] | undefined = !can
    ? undefined
    : p.values
      ? cornerNames.map((c) => Number(p.values?.[c] ?? 0))
      : [0, 1, 2, 3].map(() => (p.present ? (p.number ?? 0) : 0));
  const liveUniform = live !== undefined && live.every((v) => v === live[0]);
  const liveKey = `${readingOf(p)}:${JSON.stringify(p?.values ?? null)}`;
  const [linked, setLinked] = useDraft("corners.linked", liveKey, () => liveUniform);
  const [texts, setTexts, liveTexts] = useDraft("corners", liveKey, () => (live ?? [0, 0, 0, 0]).map(String));
  // CircleAvatar is round: one radius only.
  const perCorner = record.widgetType !== "CircleAvatar";

  const values = texts.map((t) => num(t, LENGTH));
  const valid = values.every((v) => v !== undefined) as boolean;
  let operation;
  if (can && valid) {
    const v = values as number[];
    if (linked) {
      if (!liveUniform || v[0] !== live![0]) operation = { type: "setRadius" as const, widgetId: record.runtimeId, value: v[0]! };
    } else if (v.some((x, i) => x !== live![i])) {
      const corners = Object.fromEntries(cornerNames.map((c, i) => [c, v[i]])) as unknown as CornerRadii;
      operation = { type: "setRadius" as const, widgetId: record.runtimeId, value: corners };
    }
  }
  usePending("corners", linked ? "Corner radius" : "Corner radii", operation);

  if (!can) {
    return (
      <Block title="Radius">
        <ReadOnlyValue label="Radius" text={p?.text} value={classified} />
      </Block>
    );
  }
  const badge = <ValueBadge value={classified.kind === "absent" ? { ...classified, note: p?.reason ?? classified.note } : classified} />;
  return (
    <Block title="Radius">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          {linked ? (
            <NumberField
              id="corner-radius"
              label="Radius"
              value={texts[0]!}
              live={liveTexts[0]!}
              required={!liveUniform}
              limit={LENGTH}
              onRestore={() => {
                setTexts(liveTexts);
                if (!liveUniform) setLinked(false);
              }}
              placeholder="0"
              onChange={(v) => setTexts([v, v, v, v])}
            />
          ) : (
            <span className="text-xs text-muted-foreground">Each corner</span>
          )}
        </div>
        {perCorner && (
          <SidesToggle
            what="corners"
            linked={linked}
            onChange={(next) => {
              setLinked(next);
              if (next) setTexts([texts[0]!, texts[0]!, texts[0]!, texts[0]!]);
            }}
          />
        )}
        {badge}
      </div>
      {!linked && (
        <div className="grid grid-cols-2 gap-1.5">
          {cornerNames.map((c, i) => (
            <NumberField
              key={c}
              id={`corner-${c}`}
              label={cornerLabel[c]}
              value={texts[i]!}
              live={liveTexts[i]!}
              limit={LENGTH}
              placeholder="0"
              onChange={(v) => setTexts((now) => now.map((t, j) => (j === i ? v : t)))}
            />
          ))}
        </div>
      )}
    </Block>
  );
}
