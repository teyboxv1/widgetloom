import { create } from "zustand";
import type { ProjectColorInfo, SymbolPlace, WidgetRecord } from "@widgetloom/protocol";

/**
 * Theme workspace: the colour token being edited from the Theme tab, and its draft value.
 * While a token is focused the right panel shows the token, and the canvas marks the widgets that read it.
 */
interface TokenFocus {
  tokenId?: string;
  /** `#AARRGGBB` while the user is changing it; undefined = unchanged. */
  draft?: string;
  focus(id: string | undefined): void;
  setDraft(hex: string | undefined): void;
}

export const useTokenFocus = create<TokenFocus>((set) => ({
  focus: (tokenId) => set({ tokenId, draft: undefined }),
  setDraft: (draft) => set({ draft }),
}));

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/**
 * The widgets that read a token: for each use site, the widget created closest before it in the same
 * file (its constructor call starts at or above the use). Only widgets of the package have a source.
 */
export function impactedWidgets(records: Record<string, WidgetRecord>, sites: SymbolPlace[] | undefined): Set<string> {
  const out = new Set<string>();
  if (!sites?.length) return out;
  const byFile = new Map<string, WidgetRecord[]>();
  for (const r of Object.values(records)) {
    if (!r.source) continue;
    const f = norm(r.source.file);
    let list = byFile.get(f);
    if (!list) byFile.set(f, (list = []));
    list.push(r);
  }
  for (const site of sites) {
    const suffix = "/" + norm(site.relPath);
    for (const [file, list] of byFile) {
      if (!file.endsWith(suffix)) continue;
      let best: WidgetRecord[] = [];
      let bestAt = -1;
      for (const r of list) {
        const at = r.source!.line * 10000 + r.source!.column;
        const siteAt = site.line * 10000 + site.column;
        if (at > siteAt) continue;
        if (at > bestAt) {
          bestAt = at;
          best = [r];
        } else if (at === bestAt) best.push(r);
      }
      for (const r of best) out.add(r.runtimeId);
    }
  }
  return out;
}

/** Sites grouped by file, in file order. */
export function sitesByFile(color: ProjectColorInfo): { relPath: string; lines: number[] }[] {
  const map = new Map<string, number[]>();
  for (const s of color.sites ?? []) {
    const l = map.get(s.relPath) ?? [];
    l.push(s.line);
    map.set(s.relPath, l);
  }
  return [...map].map(([relPath, lines]) => ({ relPath, lines }));
}
