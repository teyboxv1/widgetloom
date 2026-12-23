import type { WidgetLayout, WidgetRecord } from "@widgetloom/protocol";

/** The first words a widget shows, by runtime id. */
export type Labels = Readonly<Record<string, string>>;

/**
 * What the app shows for each widget that has words. The layout reply is the
 * live value; right after a new tree, before its layout, it is the one read
 * with the tree. A control without words of its own (a button, a list tile)
 * goes by the first text inside it.
 */
export function labelsOf(records: Record<string, WidgetRecord>, rects: Record<string, WidgetLayout> | undefined): Labels {
  const own = (r: WidgetRecord) => (rects?.[r.runtimeId] ? rects[r.runtimeId].text : r.text);
  const first = (r: WidgetRecord): string | undefined => {
    for (const id of r.children) {
      const child = records[id];
      const text = child && (own(child) ?? first(child));
      if (text) return text;
    }
    return undefined;
  };
  const out: Record<string, string> = {};
  for (const r of Object.values(records)) {
    const text = own(r) ?? (rects?.[r.runtimeId]?.solid ? first(r) : undefined);
    if (text) out[r.runtimeId] = text;
  }
  return out;
}
