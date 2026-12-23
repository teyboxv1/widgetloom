import type { ProjectComponentInfo, ProjectScreenInfo, ScreenReason, WidgetRecord } from "@widgetloom/protocol";
import { create } from "zustand";
import { openPalette } from "../insertion/InsertPalette";
import { paletteItems, type PaletteItem } from "../insertion/catalog";
import { useEditor } from "../store";
import { loadState, saveState, send } from "../vscode";

export type SidebarTab = "screens" | "components" | "theme";

/** Layers is not a tab: it sits under whichever tab is open. */
export const sidebarTabs: { id: SidebarTab; label: string; icon: string }[] = [
  { id: "screens", label: "Screens", icon: "file" },
  { id: "components", label: "Components", icon: "symbol-class" },
  { id: "theme", label: "Theme", icon: "symbol-color" },
];

interface SidebarState {
  tab: SidebarTab;
  /** Filter for the Screens, Components and Theme tabs (Layers has its own search). */
  query: string;
  /** The Layers section under the tab. */
  layersOpen: boolean;
  setTab(tab: SidebarTab): void;
  setQuery(query: string): void;
  setLayersOpen(open: boolean): void;
}

function restored(): { tab: SidebarTab; layersOpen: boolean } {
  const saved = (loadState() as { sidebar?: { tab?: unknown; layersOpen?: unknown } } | undefined)?.sidebar;
  return {
    tab: sidebarTabs.some((t) => t.id === saved?.tab) ? (saved!.tab as SidebarTab) : "screens",
    layersOpen: saved?.layersOpen !== false,
  };
}

/** Which sidebar tab is open, and its search. Webview-only; the tab survives panel reloads. */
export const useSidebar = create<SidebarState>((set) => ({
  ...restored(),
  query: "",
  setTab: (tab) => set((s) => (s.tab === tab ? s : { tab, query: "" })),
  setQuery: (query) => set({ query }),
  setLayersOpen: (layersOpen) => set({ layersOpen }),
}));

useSidebar.subscribe((s, prev) => {
  if (s.tab === prev.tab && s.layersOpen === prev.layersOpen) return;
  const current = (loadState() as Record<string, unknown> | undefined) ?? {};
  saveState({ ...current, sidebar: { tab: s.tab, layersOpen: s.layersOpen } });
});

/** Every word of [query] appears in one of [fields] (case-insensitive). */
export function matchesQuery(query: string, ...fields: (string | null | undefined)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/**
 * Widgets in the running tree (showing or not) built from the user's class [name], in tree order
 * (depth first from the roots, like the Layers panel).
 */
export function instancesOf(records: Record<string, WidgetRecord>, rootIds: string[], name: string): WidgetRecord[] {
  const out: WidgetRecord[] = [];
  const stack = [...rootIds].reverse();
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const r = records[id];
    if (!r) continue;
    if (r.widgetType === name && r.createdByLocalProject) out.push(r);
    for (let i = r.children.length - 1; i >= 0; i--) stack.push(r.children[i]);
  }
  return out;
}

export const reasonLabels: Record<ScreenReason, string> = {
  scaffold: "Scaffold",
  route: "route",
  tab: "tab",
};

export const reasonDetails: Record<ScreenReason, string> = {
  scaffold: "its build returns a Scaffold",
  route: "it is the page of a route (or home:)",
  tab: "it is a tab of a Scaffold body",
};

/**
 * Hook for the component canvas (Studio S5). When set and it returns true,
 * it has opened [component] in isolation and the default below is skipped.
 */
export const componentCanvas: { open?: (component: ProjectComponentInfo) => boolean } = {};

/** Jumps to the class and selects its first instance in the tree; clicking again selects the next one. */
function revealAndSelect(item: { id: string; name: string }): void {
  send({ kind: "revealSymbol", symbolId: item.id });
  const { records, rootIds, select, selection } = useEditor.getState();
  const found = instancesOf(records, rootIds, item.name);
  if (!found.length) return;
  const at = found.findIndex((r) => r.runtimeId === selection?.runtimeId);
  select(found[(at + 1) % found.length].runtimeId);
}

/** Components → Project: opens a component. Today: its source, plus the first instance selected. */
export function openComponent(component: ProjectComponentInfo): void {
  if (componentCanvas.open?.(component)) return;
  revealAndSelect(component);
}

/**
 * Screens: opens the screen's source and asks the host to show it in the app.
 * The host selects it once the app shows it, and says what happened (`screenOpened`).
 */
export function openScreen(screen: ProjectScreenInfo): void {
  send({ kind: "openScreen", symbolId: screen.id });
}

export function openToken(id: string): void {
  send({ kind: "revealSymbol", symbolId: id });
}

/** Components → Standard: the insert palette's templates, read from its catalog. */
export function standardItems(): Extract<PaletteItem, { kind: "insert" }>[] {
  return paletteItems.filter((i): i is Extract<PaletteItem, { kind: "insert" }> => i.kind === "insert");
}

/** Opens the insert palette at the selection with [item] chosen. False when nothing is selected. */
export function insertStandard(item: PaletteItem): boolean {
  if (!useEditor.getState().selection || useEditor.getState().several) return false;
  openPalette(undefined, item.label, item.id);
  return true;
}
