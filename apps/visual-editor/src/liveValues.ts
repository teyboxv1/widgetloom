import { fontWeights, type EdgeValues, type FontWeightName, type WidgetProperty } from "@widgetloom/protocol";

/**
 * Reads current values out of the inspector's property descriptions
 * (`EdgeInsets.all(12.0)`, `Color(alpha: 1.0000, red: …)`, `FontWeight.w700`)
 * to prefill the editors. Display strings only: nothing here touches source.
 */
export function propValue(properties: WidgetProperty[] | undefined, ...names: string[]): string | undefined {
  for (const name of names) {
    const p = properties?.find((q) => q.name === name);
    if (p && p.value !== "null") return p.value;
  }
  return undefined;
}

export function parseNumber(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

export function parseEdgeInsets(text: string | undefined): EdgeValues | undefined {
  if (!text) return undefined;
  if (/^EdgeInsets(Directional)?\.zero$/.test(text)) return { left: 0, top: 0, right: 0, bottom: 0 };
  const all = /^EdgeInsets(?:Directional)?\.all\((-?[\d.]+)\)$/.exec(text);
  if (all) {
    const v = Number(all[1]);
    return { left: v, top: v, right: v, bottom: v };
  }
  const ltrb = /^EdgeInsets(?:Directional)?\((-?[\d.]+), (-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)$/.exec(text);
  if (ltrb) {
    const [l, t, r, b] = ltrb.slice(1).map(Number);
    return { left: l, top: t, right: r, bottom: b };
  }
  return undefined;
}

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();

/** `#RRGGBB` when opaque, else `#AARRGGBB`. */
export function parseColor(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const legacy = /Color\(0x([0-9a-fA-F]{8})\)/.exec(text);
  let argb: string | undefined;
  if (legacy) {
    argb = legacy[1].toUpperCase();
  } else {
    const m = /Color\(alpha: ([\d.]+), red: ([\d.]+), green: ([\d.]+), blue: ([\d.]+)/.exec(text);
    if (m) argb = m.slice(1).map((c) => hex2(Number(c) * 255)).join("");
  }
  if (!argb) return undefined;
  return argb.startsWith("FF") ? `#${argb.slice(2)}` : `#${argb}`;
}

export function parseFontWeight(text: string | undefined): FontWeightName | undefined {
  if (!text) return undefined;
  const named = /\b(normal|bold)\b/.exec(text)?.[1];
  if (named) return named as FontWeightName;
  const n = /w?(\d)00\b/.exec(text)?.[1];
  const w = n ? (`w${n}00` as FontWeightName) : undefined;
  return w && fontWeights.includes(w) ? w : undefined;
}

export function isHexColor(text: string): boolean {
  return /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(text);
}
