import { useTokenFocus } from "../theme/tokenFocus";
import { usedIn, type ProjectColorInfo, type ProjectComponentInfo, type ProjectScreenInfo } from "@widgetloom/protocol";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { HistoryList } from "@/components/history/HistoryList";
import { ComponentIcon } from "@/components/ui/component-icon";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { LayersPanel } from "../layers/LayersPanel";
import { useShowingScreen } from "../state/painted";
import { useInstances, type Instances } from "../state/uses";
import { useView } from "../state/view";
import { useEditor } from "../store";
import {
  insertStandard,
  matchesQuery,
  openComponent,
  openScreen,
  reasonDetails,
  reasonLabels,
  sidebarTabs,
  standardItems,
  useSidebar,
} from "./model";

/**
 * The left sidebar (Studio S4, laid out as the Studio reference): Screens,
 * Components and Theme tabs with a search over the active tab, the Layers
 * tree under them and History at the bottom. Everything here reads the
 * host's project index or the running tree; only Theme edits go through
 * the inspector.
 */
export function Sidebar({ onClose }: { onClose?: () => void }) {
  const tab = useSidebar((s) => s.tab);
  const setTab = useSidebar((s) => s.setTab);
  const layersOpen = useSidebar((s) => s.layersOpen);
  const setLayersOpen = useSidebar((s) => s.setLayersOpen);
  const togglePanel = useView((s) => s.togglePanel);
  const current = sidebarTabs.find((t) => t.id === tab) ?? sidebarTabs[0];

  return (
    <div className="@container/sidebar flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-stretch border-b border-border pr-1 pl-2">
        <div role="tablist" aria-label="Sidebar" className="flex min-w-0 flex-1 items-stretch">
          {sidebarTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`sidebar-tab-${t.id}`}
              aria-selected={current.id === t.id}
              aria-controls="sidebar-panel"
              aria-label={t.label}
              title={t.label}
              onClick={() => setTab(t.id)}
              className={cn(
                "relative flex min-w-0 cursor-pointer items-center gap-1.5 px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground",
                current.id === t.id && "text-foreground after:absolute after:right-1.5 after:bottom-0 after:left-1.5 after:h-0.5 after:rounded-full after:bg-primary",
              )}
            >
              {/* The names while they fit beside the button at the end, else the icons. */}
              <span aria-hidden className="flex shrink-0 @max-[335px]/sidebar:hidden @max-[265px]/sidebar:flex">
                {t.id === "components" ? <ComponentIcon className="text-current" size={15} /> : <span className={`codicon codicon-${t.icon} text-[15px]!`} />}
              </span>
              <span className="truncate @max-[265px]/sidebar:hidden">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center">
          {onClose ? (
            <IconButton icon="close" label="Close panel" align="end" onClick={onClose} />
          ) : (
            <IconButton icon="layout-sidebar-left-off" label="Collapse sidebar" align="end" onClick={() => togglePanel("left")} />
          )}
        </div>
      </div>
      <SearchBox label={current.label} />
      <div
        id="sidebar-panel"
        role="tabpanel"
        aria-labelledby={`sidebar-tab-${current.id}`}
        className={cn("min-h-0 overflow-auto pb-2", layersOpen ? "max-h-[42%] shrink-0" : "flex-1")}
      >
        {current.id === "screens" && <ScreensTab />}
        {current.id === "components" && <ComponentsTab />}
        {current.id === "theme" && <ThemeTab />}
      </div>
      <section aria-label="Layers" data-pane="layers" className={cn("flex min-h-0 flex-col border-t border-border", layersOpen && "flex-1")}>
        <h3 className="flex h-10 shrink-0 items-center">
          <button
            type="button"
            aria-expanded={layersOpen}
            onClick={() => setLayersOpen(!layersOpen)}
            className="flex h-full flex-1 cursor-pointer items-center gap-2 px-4 text-left text-[13px] font-semibold text-foreground hover:bg-accent"
          >
            <span className="flex-1">Layers</span>
            <span aria-hidden className={cn("codicon codicon-chevron-down text-[12px]! text-muted-foreground transition-transform", !layersOpen && "-rotate-90")} />
          </button>
        </h3>
        {layersOpen && (
          <div className="min-h-0 flex-1 overflow-auto">
            <LayersPanel />
          </div>
        )}
      </section>
      <HistoryList />
    </div>
  );
}

function SearchBox({ label }: { label: string }) {
  const query = useSidebar((s) => s.query);
  const setQuery = useSidebar((s) => s.setQuery);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="shrink-0 px-3 pt-3 pb-2">
      <div className="relative">
        <span aria-hidden className="codicon codicon-search pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[14px]! text-muted-foreground" />
        <input
          ref={input}
          type="search"
          aria-label={`Filter ${label.toLowerCase()}`}
          placeholder={`Search ${label.toLowerCase()}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.preventDefault();
            e.stopPropagation();
            setQuery("");
          }}
          className="h-8 w-full rounded-md border border-input-border bg-input pr-2 pl-8 text-[13px] text-foreground outline-none placeholder:text-faint focus:border-primary"
        />
      </div>
    </div>
  );
}

function Section({ title, count, children, action, icon }: { title: string; count?: number; children: ReactNode; action?: ReactNode; icon?: string }) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label={title} className="pb-1">
      <h3 className="flex h-8 items-center gap-1 pr-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-full flex-1 cursor-pointer items-center gap-1.5 pl-3 text-left text-[13px] font-semibold text-foreground hover:text-foreground"
        >
          <span aria-hidden className={cn("codicon codicon-chevron-down text-[12px]! text-muted-foreground transition-transform", !open && "-rotate-90")} />
          {icon && <span aria-hidden className={`codicon codicon-${icon} text-[14px]! text-muted-foreground`} />}
          <span className="flex-1">{title}</span>
          {count !== undefined && <span className="text-[12px] font-normal text-muted-foreground tabular-nums">{count}</span>}
        </button>
        {action}
      </h3>
      {open && children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-4 py-1.5 text-xs text-muted-foreground">{children}</p>;
}

/** One clickable list row in the compact style of the Layers panel. */
function ItemRow({
  icon,
  iconNode,
  name,
  meta,
  detail,
  title,
  disabled,
  active,
  onActivate,
}: {
  icon?: string;
  iconNode?: ReactNode;
  name: string;
  meta?: ReactNode;
  detail?: string;
  title?: string;
  disabled?: boolean;
  /** Shown as current (the screen on the canvas, the token being edited). */
  active?: boolean;
  onActivate(): void;
}) {
  return (
    <div role="listitem">
      <button
        type="button"
        title={title}
        aria-disabled={disabled || undefined}
        aria-current={active || undefined}
        onClick={() => !disabled && onActivate()}
        className={cn(
          "mx-1.5 flex h-8 w-[calc(100%-12px)] cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] whitespace-nowrap hover:bg-accent",
          active && "bg-selected font-medium text-selected-foreground hover:bg-selected",
          disabled && "cursor-default opacity-50 hover:bg-transparent",
        )}
      >
        {iconNode ?? <span aria-hidden className={cn(`codicon codicon-${icon} shrink-0 text-[15px]!`, !active && "text-muted-foreground")} />}
        <span className="max-w-[60%] shrink-0 truncate">{name}</span>
        <span className="flex shrink-0 items-center gap-1.5">{meta}</span>
        {detail && <span className={cn("ml-auto min-w-0 truncate pl-2 font-mono text-[11px]", active ? "text-selected-foreground/80" : "text-muted-foreground")}>{detail}</span>}
      </button>
    </div>
  );
}

/** Index state: loading, no package, or the last error over the last index. */
function useIndex() {
  const symbols = useEditor((s) => s.projectSymbols);
  const error = useEditor((s) => s.projectSymbolsError);
  const status =
    symbols === undefined ? (
      error ? <Note>Could not index the package: {error}</Note> : <Note>Indexing your package…</Note>
    ) : symbols === null ? (
      <Note>{error ? `Could not index the package: ${error}` : "Open a Flutter app (a pubspec.yaml with lib/) to see its screens, components and theme."}</Note>
    ) : error ? (
      <p role="alert" className="px-3 py-1 text-[11px] text-warning">
        Showing the last index: {error}
      </p>
    ) : null;
  return { symbols: symbols ?? undefined, status };
}


function OnScreen({ count }: { count: number }) {
  if (!count) return null;
  return <span aria-hidden={false} role="img" aria-label={`${count} on screen`} title={`${count} on screen`} className="h-1.5 w-1.5 rounded-full bg-success" />;
}

/** Screens: a filled dot for the one the app shows, a ring for one that is in the app but hidden (another tab, or covered). */
function ScreenDot({ total, shown }: Instances) {
  if (!total) return null;
  const label = shown ? "Showing in the app now" : "In the app, but not showing";
  return <span role="img" aria-label={label} title={label} className={cn("h-1.5 w-1.5 rounded-full", shown ? "bg-success" : "border border-muted-foreground")} />;
}

/** What a click on the screen does, as far as it is known before trying. */
function screenAction(s: ProjectScreenInfo, { total, shown }: Instances): string {
  if (shown) return "Showing in the app now. Click to select it and see its code.";
  if (s.reasons.includes("tab")) return "Click to open its tab in the app and see its code.";
  if (total) return "In the app, but not showing. Click to see its code and how to get back to it.";
  return "Opens from inside the app. Click to see its code and how to get there.";
}

/** The screen class that holds the selection (its nearest such ancestor), so the list marks where you are. */
function useCurrentScreen(names: string[]): string | undefined {
  const records = useEditor((s) => s.records);
  const selected = useEditor((s) => s.selection?.runtimeId);
  return useMemo(() => {
    const set = new Set(names);
    for (let id = selected; id; id = records[id]?.parentRuntimeId ?? undefined) {
      const r = records[id];
      if (r && set.has(r.widgetType)) return r.widgetType;
    }
    return undefined;
  }, [records, selected, names.join(",")]);
}

function ScreensTab() {
  const { symbols, status } = useIndex();
  const query = useSidebar((s) => s.query);
  const instances = useInstances();
  // The row marked as current names the same screen as the title over the picture.
  const showing = useShowingScreen();
  const selected = useCurrentScreen(symbols?.screens.map((s) => s.name) ?? []);
  const current = showing ?? selected;
  const screens = (symbols?.screens ?? []).filter((s) => matchesQuery(query, s.name, s.relPath, ...s.reasons));
  return (
    <>
      {status}
      {symbols && (
        <>
          <div role="list" aria-label="Screens">
            {screens.map((s: ProjectScreenInfo) => (
              <ItemRow
                key={s.id}
                icon="file"
                name={s.name}
                active={current === s.name}
                meta={<ScreenDot {...instances(s.name)} />}
                detail={s.reasons.map((r) => reasonLabels[r]).join(" · ")}
                title={`${s.name} (${s.relPath}:${s.line}): a screen because ${s.reasons.map((r) => reasonDetails[r]).join(", and ")}. ${screenAction(s, instances(s.name))}`}
                onActivate={() => openScreen(s)}
              />
            ))}
          </div>
          {screens.length === 0 && <Note>{query ? "No screens match." : "No widget in lib/ builds a Scaffold or is the page of a route."}</Note>}
        </>
      )}
    </>
  );
}

function ComponentsTab() {
  const { symbols, status } = useIndex();
  const query = useSidebar((s) => s.query);
  const several = useEditor((s) => !!s.several);
  const selected = useEditor((s) => !!s.selection) && !several;
  const instances = useInstances();
  // The previews are no screen of the app.
  const studio = useEditor((s) => s.components.open);
  const project = (symbols?.components ?? []).filter((c) => matchesQuery(query, c.name, c.relPath, c.kind));
  const standard = standardItems().filter((i) => matchesQuery(query, i.label, i.detail, ...i.keywords));
  return (
    <>
      {status}
      {symbols && (
        <Section title="Project" count={project.length}>
          <div role="list" aria-label="Project components">
            {project.map((c: ProjectComponentInfo) => (
              <ItemRow
                key={c.id}
                iconNode={<ComponentIcon />}
                name={c.name}
                meta={<OnScreen count={instances(c.name).shown} />}
                detail={usedIn(c.uses)}
                title={`${c.name} (${c.kind}, ${c.relPath}:${c.line}): ${usedIn(c.uses, studio ? 0 : instances(c.name).shown)}. Click to open its source${instances(c.name).total ? " and select an instance (click again for the next)" : ""}.`}
                onActivate={() => openComponent(c)}
              />
            ))}
          </div>
          {project.length === 0 && <Note>{query ? "No components match." : "No StatelessWidget or StatefulWidget classes in lib/."}</Note>}
        </Section>
      )}
      <Section title="Standard" count={standard.length}>
        <div role="list" aria-label="Standard components">
          {standard.map((i) => (
            <ItemRow
              key={i.id}
              icon={i.icon}
              name={i.label}
              detail={i.detail}
              disabled={!selected}
              title={selected ? `Insert ${i.label} near the selection (opens the insert palette)` : several ? "Select only one widget: the insert palette opens next to it" : "Select a widget first: the insert palette opens next to it"}
              onActivate={() => insertStandard(i)}
            />
          ))}
        </div>
        {standard.length === 0 && <Note>No standard components match.</Note>}
      </Section>
    </>
  );
}

function Swatch({ value }: { value: string | null }) {
  // #AARRGGBB → CSS #RRGGBBAA.
  const css = value ? `#${value.slice(3)}${value.slice(1, 3)}` : undefined;
  return (
    <span
      aria-hidden
      className="h-[18px] w-[18px] shrink-0 rounded-[5px] border border-border-strong"
      style={css ? { background: css } : { background: "repeating-linear-gradient(45deg, transparent 0 2px, var(--fc-border) 2px 4px)" }}
    />
  );
}

function ThemeTab() {
  const { symbols, status } = useIndex();
  const focused = useTokenFocus((s) => s.tokenId);
  const query = useSidebar((s) => s.query);
  const colors = (symbols?.colors ?? []).filter((c) => matchesQuery(query, c.name, c.value, c.source, c.relPath));
  const roles = (symbols?.colorSchemeRoles ?? []).filter((r) => matchesQuery(query, r.role, "colorScheme"));
  return (
    <>
      {status}
      {symbols && (
        <>
          <Section title="Colors" count={colors.length}>
            <div role="list" aria-label="Color tokens">
              {colors.map((c: ProjectColorInfo) => (
                <ItemRow
                  key={c.id}
                  iconNode={<Swatch value={c.value} />}
                  name={c.field}
                  detail={c.value ? `#${c.value.slice(3)}${c.value.startsWith("#FF") ? "" : ` ${Math.round((parseInt(c.value.slice(1, 3), 16) / 255) * 100)}%`}` : "?"}
                  title={`${c.name} = ${c.source} (${c.relPath}:${c.line}): ${usedIn(c.uses)}${c.copyCount ? `, and written out ${c.copyCount === 1 ? "once" : `${c.copyCount} times`} without a link` : ""}. Click to edit it and see where.`}
                  active={focused === c.id}
                  onActivate={() => useTokenFocus.getState().focus(focused === c.id ? undefined : c.id)}
                />
              ))}
            </div>
            {colors.length === 0 && <Note>{query ? "No colors match." : "No const Color fields in lib/ (e.g. a class of static const Colors)."}</Note>}
          </Section>
          <Section title="Color scheme" count={roles.length}>
            <div role="list" aria-label="Color scheme roles">
              {roles.map((r) => (
                <div role="listitem" key={r.role} className="mx-1.5 flex h-8 items-center gap-2.5 px-2.5 text-[13px]" title="Read from Theme.of(context).colorScheme; its value depends on the running theme">
                  <span aria-hidden className="codicon codicon-symbol-color shrink-0 text-[15px]! text-muted-foreground" />
                  <span className="truncate">colorScheme.{r.role}</span>
                  <span className="ml-auto font-mono text-[11px] text-muted-foreground">×{r.uses}</span>
                </div>
              ))}
            </div>
            {roles.length === 0 && <Note>{query ? "No roles match." : "lib/ reads no Theme.of(context).colorScheme roles."}</Note>}
          </Section>
        </>
      )}
    </>
  );
}
