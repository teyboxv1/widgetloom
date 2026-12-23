import type { WidgetRecord } from "@widgetloom/protocol";
import type { Labels } from "./labels";

export interface Row {
  id: string;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Matches the search (always true without one); non-matching rows are shown as context. */
  match: boolean;
}

export interface TreeQuery {
  collapsed: ReadonlySet<string>;
  filter: string;
  editableOnly: boolean;
  /** What each widget shows (see `labels.ts`), which is searched too. */
  labels?: Labels;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Search matches the widget type, the words it shows or the file name, case-insensitively. */
export function matches(r: WidgetRecord, q: Pick<TreeQuery, "filter" | "editableOnly" | "labels">): boolean {
  if (q.editableOnly && !r.editable) return false;
  const f = q.filter.trim().toLowerCase();
  if (!f) return true;
  return r.widgetType.toLowerCase().includes(f) || !!q.labels?.[r.runtimeId]?.toLowerCase().includes(f) || (!!r.source && fileName(r.source.file).toLowerCase().includes(f));
}

/**
 * The visible rows in tree order. Without a search, collapsed nodes hide
 * their children. With one, every match is shown with its ancestors (as
 * context), whatever is collapsed.
 */
export function flattenTree(records: Record<string, WidgetRecord>, rootIds: string[], q: TreeQuery): Row[] {
  const searching = q.filter.trim() !== "" || q.editableOnly;
  const rows: Row[] = [];
  const kids = (r: WidgetRecord) => r.children.filter((c) => records[c]);

  const keep = new Map<string, boolean>();
  const anyMatch = (id: string): boolean => {
    const cached = keep.get(id);
    if (cached !== undefined) return cached;
    const r = records[id];
    // Children first, so every descendant is cached before it is needed.
    const childHit = kids(r).map(anyMatch).some(Boolean);
    const hit = matches(r, q) || childHit;
    keep.set(id, hit);
    return hit;
  };

  const walk = (id: string, depth: number) => {
    const r = records[id];
    if (!r) return;
    if (searching && !anyMatch(id)) return;
    const children = kids(r);
    const expanded = searching || !q.collapsed.has(id);
    rows.push({ id, depth, hasChildren: children.length > 0, expanded: children.length > 0 && expanded, match: matches(r, q) });
    if (expanded) for (const c of children) walk(c, depth + 1);
  };
  for (const id of rootIds) walk(id, 0);
  return rows;
}

export function ancestorIds(records: Record<string, WidgetRecord>, id: string | undefined): string[] {
  const out: string[] = [];
  for (let p = id ? records[id]?.parentRuntimeId : undefined; p; p = records[p]?.parentRuntimeId) out.push(p);
  return out;
}

export type TreeKeyResult = { focus: string } | { toggle: string } | undefined;

/** Arrow / Home / End navigation (WAI-ARIA tree pattern) over the visible rows. */
export function treeKey(rows: Row[], records: Record<string, WidgetRecord>, focused: string, key: string): TreeKeyResult {
  const i = rows.findIndex((r) => r.id === focused);
  if (i < 0) return rows[0] ? { focus: rows[0].id } : undefined;
  const row = rows[i];
  switch (key) {
    case "ArrowDown":
      return rows[i + 1] && { focus: rows[i + 1].id };
    case "ArrowUp":
      return rows[i - 1] && { focus: rows[i - 1].id };
    case "Home":
      return { focus: rows[0].id };
    case "End":
      return { focus: rows[rows.length - 1].id };
    case "ArrowRight":
      if (!row.hasChildren) return undefined;
      return row.expanded ? rows[i + 1] && { focus: rows[i + 1].id } : { toggle: row.id };
    case "ArrowLeft": {
      if (row.hasChildren && row.expanded) return { toggle: row.id };
      const parent = records[row.id]?.parentRuntimeId;
      return parent && rows.some((r) => r.id === parent) ? { focus: parent } : undefined;
    }
  }
  return undefined;
}
