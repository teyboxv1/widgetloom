import type { ChildAnchor, ChildEntry, ChildList, EnginePlacement, SourceRange, WidgetRecord } from "./model";

/**
 * Positions in a `children: [...]` list. One `for` makes many widgets or none,
 * an `if` may be false, and a lazy ListView only builds what is near the
 * viewport, so an index on screen is not an index in the source. A place is
 * named by the widget next to it ([ChildAnchor]) and the engine finds the
 * entry that made that widget.
 */

export const isBlock = (kind: ChildEntry["kind"]) => kind !== "widget" && kind !== "expression";

const POS = 1_000_000;
const pos = (line: number, column: number) => line * POS + column;
const inside = (at: SourceRange, line: number, column: number) =>
  pos(line, column) >= pos(at[0], at[1]) && pos(line, column) < pos(at[2], at[3]);

/** The list written in the constructor call at [source], if it has a `children:` argument. */
export function childListAt(lists: readonly ChildList[], source: { line: number; column: number }): ChildList | undefined {
  return lists.find((l) => inside(l.at, source.line, source.column));
}

/**
 * Which entry made each on-screen child, given their constructors' locations
 * in order (null when built elsewhere). Undefined for a child whose entry
 * cannot be told for certain; undefined as a whole when the children
 * contradict the list. Mirrors `mapChildrenToEntries` in the engine
 * (`list_entries.dart`), which decides; both are tested against
 * packages/dart-code-engine/test/fixtures/child_lists.json.
 */
export function mapChildren(
  entries: readonly ChildEntry[],
  children: readonly (readonly [line: number, column: number] | null)[],
): (number | undefined)[] | undefined {
  const at = children.map((c) => {
    const k = c ? entries.findIndex((e) => inside(e.at, c[0], c[1])) : -1;
    return k < 0 ? undefined : k;
  });
  let last = -1;
  for (const k of at) {
    if (k === undefined) continue;
    if (k < last || (k === last && entries[k].kind === "widget")) return undefined;
    last = k;
  }

  const isWidget = (k: number) => entries[k].kind === "widget";
  /** May have made a widget that is built elsewhere. */
  const opaque = (k: number) => !isWidget(k) && !entries[k].local;
  for (let i = 0; i < at.length; ) {
    if (at[i] !== undefined) {
      i++;
      continue;
    }
    // A run of children built outside the list, between two known entries.
    let end = i;
    while (end < at.length && at[end] === undefined) end++;
    const lo = i === 0 ? -1 : at[i - 1]!;
    const hi = end === at.length ? entries.length : at[end]!;
    if (lo === hi) {
      at.fill(lo, i, end);
    } else {
      const between = Array.from({ length: hi - lo - 1 }, (_, n) => lo + 1 + n);
      const owners = [
        ...(lo >= 0 && isBlock(entries[lo].kind) && opaque(lo) ? [lo] : []),
        ...between.filter(opaque),
        ...(hi < entries.length && isBlock(entries[hi].kind) && opaque(hi) ? [hi] : []),
      ];
      if (owners.length === 1) {
        const [owner] = owners;
        // A constructor call between a known child and the owner would be on screen.
        const skipped = between.some((k) => isWidget(k) && ((lo >= 0 && k < owner) || (hi < entries.length && k > owner)));
        if (!skipped && (isBlock(entries[owner].kind) || end - i === 1)) at.fill(owner, i, end);
      } else if (owners.length === end - i && !between.some(isWidget) && !owners.some((k) => isBlock(entries[k].kind))) {
        owners.forEach((k, n) => (at[i + n] = k));
      }
    }
    i = end;
  }
  return at;
}

/** Locations of [parent]'s on-screen children in its own file, null for the others. */
export function childLocations(parent: WidgetRecord, record: (id: string) => WidgetRecord | undefined): ([number, number] | null)[] {
  return parent.children.map((id) => {
    const s = record(id)?.source;
    return s && s.file === parent.source?.file ? [s.line, s.column] : null;
  });
}

/** What the engine gets for [anchor]: every on-screen child, so it can check them against the list. */
export function enginePlacement(parent: WidgetRecord, record: (id: string) => WidgetRecord | undefined, anchor: ChildAnchor): EnginePlacement {
  if (anchor.side === "end") return anchor;
  const child = parent.children.indexOf(anchor.widgetId);
  if (child < 0) throw new Error(`The widget next to that spot is no longer in this ${parent.widgetType}. Try again.`);
  return { side: anchor.side, child, children: childLocations(parent, record) };
}

/**
 * The anchor of an operation that only has an index, counted in on-screen
 * children (for a reorder, the final index of [moved]).
 */
export function anchorAt(parent: WidgetRecord, index: number, moved?: string): ChildAnchor {
  const from = moved === undefined ? -1 : parent.children.indexOf(moved);
  const rest = parent.children.filter((c) => c !== moved);
  if (index > rest.length) throw new Error(`Position ${index + 1} is out of range: this ${parent.widgetType} shows ${parent.children.length} widgets.`);
  if (moved !== undefined && index === from) return { side: "before", widgetId: moved };
  if (!rest.length) return { side: "end" };
  return index === 0 || index < from ? { side: "before", widgetId: rest[index] } : { side: "after", widgetId: rest[index - 1] };
}

/** Why a widget made by a block can't be moved by itself. Mirrors `blockItemReason` in the engine. */
export function blockItemReason(widgetName: string, kind: ChildEntry["kind"]): string {
  const next = "so it can't be moved by itself. Move the widgets around it instead.";
  switch (kind) {
    case "for":
      return `A \`for\` loop makes this ${widgetName}, ${next}`;
    case "if":
      return `An \`if\` in the code decides whether this ${widgetName} shows, ${next}`;
    case "spread":
      return `This ${widgetName} comes from a group of widgets (\`...\`) in the code, ${next}`;
    default:
      return `This ${widgetName} is optional (\`?\`) in the code, ${next}`;
  }
}

/** Why nothing can be placed in [parent], whose `children:` is not a list. Mirrors `childrenLiteral` in the engine. */
export function noListReason(parentName: string, list: ChildList | undefined, next: string): string {
  return list?.expression !== undefined
    ? `The widgets in this ${parentName} come from \`${list.expression}\`, not from a list written here. ${next}`
    : `This ${parentName} has no list of widgets in the code. ${next}`;
}
