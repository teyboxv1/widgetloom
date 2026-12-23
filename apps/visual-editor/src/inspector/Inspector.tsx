import type { WidgetProperty, WidgetRecord } from "@widgetloom/protocol";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TokenInspector } from "../theme/TokenInspector";
import { useStudioScope } from "../state/studio";
import { useMoveSummary } from "../state/moveSummary";
import { Segmented } from "./controls";
import { useTokenFocus } from "../theme/tokenFocus";
import { cn } from "@/lib/utils";
import { ComponentIcon } from "@/components/ui/component-icon";
import { iconFor } from "../layers/LayerRow";
import { sharedCount, useEditor, type Selection } from "../store";
import { copiesText, useComponentUses } from "../state/uses";
import { send } from "../vscode";
import { ValueBadge } from "./fields";
import { matchFile, widgetOwner } from "./drafts";
import { SeveralView } from "./SeveralView";
import { DraftContext, type DraftScope } from "./pending";
import { PendingFooter } from "./PendingFooter";
import { BorderSection, LookSection, OptionsSection, ShadowSection } from "./appearanceSections";
import { inspectorNotes, operationFor, sectionsFor, type SectionId } from "./sectionRegistry";
import { ContentSection } from "./ContentSection";
import { ComponentValues, PreviewSection, previewOwner } from "./PreviewSection";
import { LockedNotice } from "./LockedNotice";
import { ComponentSection } from "./ComponentSection";
import { IconSection } from "./IconSection";
import { CornersSection } from "./CornersSection";
import { TextLayoutSection } from "./TextLayoutSection";
import { AlignmentSection, AppearanceSection, ArrangeSection, PositionSection, SizeSection, SpacingSection, TypographySection } from "./sections";
import { Alignment2DSection, FlexSection, GapSection } from "./layoutSections";
import { StructureSection } from "./Structure";
import { classifyProperty, fromSource } from "./values";

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

function Header({ record }: { record: WidgetRecord }) {
  const selection = useEditor((s) => s.selection);
  const uses = useComponentUses(record.widgetType);
  const where = record.source ? `${fileName(record.source.file)}:${record.source.line}:${record.source.column}` : "Built by Flutter or a package";
  const size = selection?.size;
  const shared = sharedCount(record);
  const custom = record.editKind === "custom";
  return (
    <div className="flex gap-3 px-4 pt-3.5 pb-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center">
        {custom ? <ComponentIcon size={24} /> : <span aria-hidden className={`codicon codicon-${iconFor(record)} text-[22px]! text-muted-foreground`} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[16px] leading-6 font-semibold" title={where}>
            {record.widgetType}
          </span>
          {shared ? (
            <span className="shrink-0 text-[12px] text-warning" title={`One place in the code builds these ${shared} widgets. An edit changes all of them, and shows its code first.`}>
              {copiesText(record)}
            </span>
          ) : custom ? null : !record.editable ? (
            <span className="shrink-0 text-[12px] text-muted-foreground" title={record.unsupportedReason}>
              can't be changed here
            </span>
          ) : null}
        </div>
        {custom && uses && <div className="text-[12px] text-muted-foreground">{uses}</div>}
        <div className="flex min-w-0 items-center gap-2 text-[12px]">
          <button
            type="button"
            aria-label="Jump to Source"
            title={record.source ? `Open ${where}` : "Built by Flutter or a package"}
            disabled={!record.source}
            onClick={() => send({ kind: "revealSource", runtimeId: record.runtimeId })}
            className="flex min-w-0 cursor-pointer items-center gap-1 font-mono text-primary hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
          >
            <span className="truncate">{record.source ? fileName(record.source.file) : "no source"}</span>
            {record.source && <span aria-hidden className="codicon codicon-arrow-up-right shrink-0 text-[12px]!" />}
          </button>
          {size && (
            <span className="shrink-0 text-muted-foreground tabular-nums" title="Laid out by the running app. This is not a source property.">
              Runtime {trim(size.width)} × {trim(size.height)}
              {selection?.fromDevice ? " · tapped" : ""}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

const trim = (n: number) => String(Math.round(n * 10) / 10);

function SourceView({ record }: { record: WidgetRecord }) {
  const properties = useEditor((s) => s.selection?.properties);
  const source = useEditor((s) => (s.sourceInfo?.runtimeId === record.runtimeId ? s.sourceInfo : undefined));
  const where = record.source;
  return (
    <div className="space-y-2 px-3 py-2 text-xs">
      <p className="text-muted-foreground">
        Edits go through checked source operations. A value that your code works out, or that comes from the theme, stays as it is.
      </p>
      {where ? (
        <button
          type="button"
          className="block max-w-full truncate text-left text-foreground hover:underline"
          title={where.file}
          onClick={() => send({ kind: "revealSource", runtimeId: record.runtimeId })}
        >
          {fileName(where.file)}:{where.line}:{where.column}
        </button>
      ) : (
        <p className="text-muted-foreground">This widget is built by Flutter or a package, not by your code.</p>
      )}
      {source?.ok && source.properties.length > 0 && (
        <dl className="space-y-1">
          <div className="text-[11px] text-muted-foreground">Source</div>
          {source.properties.map((p) => (
            <div key={p.name} className="flex min-w-0 items-center gap-1.5">
              <dt className="w-28 shrink-0 truncate text-muted-foreground" title={p.reason}>{p.name}</dt>
              <dd className="m-0 min-w-0 flex-1 truncate font-mono" title={p.text}>{p.text ?? p.enumValue ?? (p.present ? "" : "—")}</dd>
              <ValueBadge value={fromSource(p)} />
            </div>
          ))}
        </dl>
      )}
      {source && !source.ok && <p className="text-muted-foreground">{source.error.message}</p>}
      {properties && properties.length > 0 && (
        <dl className="space-y-1">
          <div className="text-[11px] text-muted-foreground">Running app</div>
          {properties.map((p, i) => {
            const value = classifyProperty(p.name, p.value, p.isDefault);
            return (
              <div key={`${p.name}-${i}`} className="flex min-w-0 items-center gap-1.5">
                <dt className="w-28 shrink-0 truncate text-muted-foreground" title={p.name}>{p.name}</dt>
                <dd className="m-0 min-w-0 flex-1 truncate font-mono" title={p.value}>{p.value}</dd>
                <ValueBadge value={value} />
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}

function renderSection(id: SectionId, record: WidgetRecord, parent: WidgetRecord | undefined, properties: WidgetProperty[] | undefined): ReactNode {
  switch (id) {
    case "textLayout":
      return <TextLayoutSection key="textLayout" record={record} />;
    case "corners":
      return <CornersSection key="corners" record={record} />;
    case "options":
      return <OptionsSection key="options" record={record} parent={parent} />;
    case "look":
      return <LookSection key="look" record={record} />;
    case "border":
      return <BorderSection key="border" record={record} />;
    case "shadow":
      return <ShadowSection key="shadow" record={record} />;
    case "icon":
      return <IconSection key="icon" record={record} />;
    case "content":
      return <ContentSection key="content" record={record} />;
    case "position":
      return <PositionSection key="position" record={record} properties={properties} />;
    case "size":
      return <SizeSection key="size" record={record} properties={properties} />;
    case "alignment":
      return <AlignmentSection key="alignment" record={record} properties={properties} />;
    case "spacing":
      return <SpacingSection key="spacing" record={record} properties={properties} />;
    case "flex":
      return <FlexSection key="flex" record={record} properties={properties} />;
    case "gap":
      return <GapSection key="gap" record={record} />;
    case "align2d":
      return <Alignment2DSection key="align2d" record={record} />;
    case "typography":
      return <TypographySection key="typography" record={record} properties={properties} />;
    case "appearance":
      return <AppearanceSection key="appearance" record={record} properties={properties} />;
    case "arrange":
      return parent ? <ArrangeSection key="arrange" record={record} parent={parent} /> : null;
    case "structure":
      return <StructureSection key={`structure:${record.runtimeId}`} record={record} parent={parent} />;
  }
}

function DesignView({ record, parent }: { record: WidgetRecord; parent?: WidgetRecord }) {
  const properties = useEditor((s) => s.selection?.properties);
  const source = useEditor((s) => (s.sourceInfo?.runtimeId === record.runtimeId ? s.sourceInfo : undefined));
  const phase = useEditor((s) => s.sourcePhase);
  const phaseNote =
    phase === "loading" || phase === "idle" ? "The code is being read. Wait a moment."
    : phase === "stale" ? "The code changed and is being read again. Wait a moment."
    : phase === "failed" ? "The code could not be read, so the values can't be changed. Press Refresh to try again."
    : phase === "unresolved" ? "The code could not be read, so the values can't be changed. Press Refresh to try again."
    : undefined;
  const notes = [
    phaseNote,
    ...inspectorNotes(record),
    ...(source?.ok ? [source.reason, ...source.unavailable.map((u) => u.reason)].filter((n): n is string => !!n) : []),
    ...(source && !source.ok ? [source.error.message] : []),
  ].filter((note): note is string => !!note).filter((note, i, all) => all.indexOf(note) === i);
  const blocked = new Set(source?.ok ? source.unavailable.map((u) => u.operation) : []);
  const sections = sectionsFor(record, parent).filter((id) => {
    const op = operationFor(id);
    return !op || !blocked.has(op);
  });
  const inCell = useEditor((s) => s.components.open && s.previewInfo?.runtimeId === record.runtimeId);
  const scope = useStudioScope((s) => s.scope);
  // In a cell they are the preview's, and edited there.
  const values = !inCell && source?.ok ? source.arguments : undefined;
  return (
    <div>
      {!record.editable ? <LockedNotice record={record} /> : notes.length > 0 && (
        <div className="space-y-1 px-4 py-2.5">
          {notes.map((note) => (
            <p key={note} className="flex gap-1.5 text-[12px] leading-snug text-muted-foreground">
              <span aria-hidden className="codicon codicon-info mt-px shrink-0 text-[13px]!" />
              <span>{note}</span>
            </p>
          ))}
        </div>
      )}
      {inCell && <ScopeSwitch />}
      {inCell && scope === "preview" ? (
        <PreviewSection record={record} />
      ) : (
        <>
          {inCell && <ComponentScopeCard record={record} />}
          {values && <ComponentValues record={record} parameters={values} />}
          {sections.map((id) => renderSection(id, record, parent, properties))}
          <ComponentSection key={record.runtimeId} record={record} />
        </>
      )}
    </div>
  );
}

/** While a widget is dragged on the canvas: what the drop would do (reference 02). */
function MoveCard() {
  const summary = useMoveSummary((s) => s.summary);
  if (!summary) return null;
  const rows: [string, ReactNode][] = [
    ["From", summary.from],
    ["To", summary.to ?? <span className="text-warning">{summary.note ?? "Nothing here takes it"}</span>],
    ...(summary.position ? ([["Position", summary.position]] as [string, ReactNode][]) : []),
  ];
  return (
    <section aria-label="Move widget" aria-live="polite" className="mx-4 mb-3 rounded-lg border border-primary/50 bg-selected/40 px-3 py-2.5">
      <div className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold">
        <span aria-hidden className="codicon codicon-move text-[14px]! text-primary" />
        Move {summary.widget}
        <span className="ml-auto text-[11px] font-normal text-muted-foreground">Esc cancels</span>
      </div>
      <dl className="space-y-0.5 text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 flex-1 truncate font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Component Studio: what the fields of a selected preview cell write. */
function ScopeSwitch() {
  const scope = useStudioScope((s) => s.scope);
  const setScope = useStudioScope((s) => s.setScope);
  return (
    <div className="px-4 pt-3">
      <Segmented<"component" | "preview">
        label="Editing scope"
        value={scope}
        options={["component", "preview"]}
        labels={{ component: "Component", preview: "Preview values" }}
        titles={{ component: "Edit the component's code: every use changes", preview: "Edit only this preview cell's arguments and properties" }}
        onChange={setScope}
      />
    </div>
  );
}

function ComponentScopeCard({ record }: { record: WidgetRecord }) {
  const uses = useComponentUses(record.widgetType);
  return (
    <div className="mx-4 mt-3 mb-1 rounded-lg border border-component/40 bg-component/8 px-3 py-2.5">
      <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Currently editing</div>
      <div className="mt-1 flex items-center gap-2 text-[13px] font-medium">
        <ComponentIcon />
        <span className="truncate">{record.widgetType} · component code</span>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
        Changes apply everywhere it is used.{uses ? ` ${uses}.` : ""} Select a widget inside the cell to edit it.
      </p>
    </div>
  );
}

/** The selected widget's drafts, and whether its source has been read so they can be compared with it. */
export function useDraftScope(record: WidgetRecord | undefined): DraftScope | undefined {
  const info = useEditor((s) => (s.sourcePhase === "resolved" && s.sourceInfo?.ok && s.sourceInfo.runtimeId === record?.runtimeId ? s.sourceInfo : undefined));
  const sha = info?.sourceSha256;
  const scope = useMemo(() => (record ? { owner: widgetOwner(record), ready: sha !== undefined, sha } : undefined), [record, sha]);
  const key = scope?.owner.key;
  useEffect(() => {
    if (key && sha) matchFile(key, sha);
  }, [key, sha]);
  return scope;
}

/**
 * Keeps the panel where the user left it. A reload empties and refills the
 * sections, which makes the browser scroll up; the position is remembered
 * while the panel is settled and put back once it is again.
 */
function useKeptScroll(widget: string | undefined, runtimeId: string | undefined, settled: boolean, reloading: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const kept = useRef<{ widget?: string; top: number }>({ top: 0 });
  const last = useRef<{ widget?: string; runtimeId?: string }>({});
  /** An edit's reload replaced the tree: what is selected next is the same widget, at new ids and maybe a new line. */
  const carried = useRef(false);
  useLayoutEffect(() => {
    if (reloading) carried.current = true;
    if (settled && carried.current) {
      carried.current = false;
      kept.current.widget = widget;
    }
    // The same widget, whose code moved in the file.
    if (runtimeId && last.current.runtimeId === runtimeId && kept.current.widget === last.current.widget) kept.current.widget = widget;
    last.current = { widget, runtimeId };
    if (!settled || !ref.current) return;
    if (kept.current.widget === widget) ref.current.scrollTop = kept.current.top;
    else kept.current = { widget, top: ref.current.scrollTop };
  }, [widget, runtimeId, settled, reloading]);
  const onScroll = () => {
    if (settled && ref.current) kept.current = { widget, top: ref.current.scrollTop };
  };
  return { ref, onScroll };
}

/** Design and Source views of the selected widget. Drafts are not written until Apply or Preview. */
export function Inspector() {
  const selected = useEditor((s) => s.selection);
  const selectedRecord = useEditor((s) => (s.selection ? s.records[s.selection.runtimeId] : undefined));
  const busy = useEditor((s) => s.busy);
  // A reload replaces the tree before it re-selects: show the widget as it was until then.
  const held = useRef<{ selection: Selection; record: WidgetRecord }>();
  const replaced = useEditor((s) => s.busy && !s.selection && !!held.current && !s.records[held.current.selection.runtimeId]);
  if (selected && selectedRecord) held.current = { selection: selected, record: selectedRecord };
  const { selection, record } = selected && selectedRecord ? { selection: selected, record: selectedRecord } : replaced ? held.current! : { selection: undefined, record: undefined };
  const parent = useEditor((s) => (record?.parentRuntimeId ? s.records[record.parentRuntimeId] : undefined));
  const [tab, setTab] = useState<"design" | "source">("design");
  const scope = useDraftScope(record);
  const kept = useKeptScroll(scope?.owner.key, record?.runtimeId, !busy && !!scope?.ready, replaced);
  // In a preview cell with "Preview values" on, the drafts are the cell's, not the widget's.
  const cell = useEditor((s) => (s.components.open && s.previewInfo?.runtimeId === record?.runtimeId ? s.previewInfo : undefined));
  const editing = useStudioScope((s) => s.scope);
  const footerScope = cell && editing === "preview" ? (cell.info.ok ? { owner: previewOwner(cell.info), ready: true } : undefined) : scope;
  const tokenId = useTokenFocus((s) => s.tokenId);
  const token = useEditor((s) => (tokenId ? s.projectSymbols?.colors.find((c) => c.id === tokenId) : undefined));
  // Picking a widget leaves the token.
  const several = useEditor((s) => s.several);
  const picked = several ? several.join() : selection?.runtimeId;
  useEffect(() => {
    if (picked) useTokenFocus.getState().focus(undefined);
  }, [picked]);

  if (token) return <TokenInspector color={token} />;
  if (several) return <SeveralView ids={several} />;
  if (!selection || !record || !scope) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center border-b border-border px-5 text-[14px] font-medium">Design</div>
        <p className="min-h-0 flex-1 px-5 py-4 text-[13px] text-muted-foreground">Select a widget on the canvas or in Layers to edit it here.</p>
        <PendingFooter />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Inspector" className="flex h-12 shrink-0 items-stretch gap-2 border-b border-border px-3">
        {(["design", "source"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={cn(
              "relative flex cursor-pointer items-center gap-1.5 px-2 text-[14px] font-medium capitalize",
              tab === id ? "text-foreground after:absolute after:right-1 after:bottom-0 after:left-1 after:h-0.5 after:rounded-full after:bg-primary" : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setTab(id)}
          >
            {id === "source" && <span aria-hidden className="codicon codicon-code text-[15px]!" />}
            {id}
          </button>
        ))}
      </div>
      <Header record={record} />
      <MoveCard />
      <div ref={kept.ref} onScroll={kept.onScroll} data-testid="inspector-scroll" className="min-h-0 flex-1 overflow-auto border-t border-border">
        <DraftContext.Provider value={scope}>
          <div key={scope.owner.key} className={tab === "design" ? undefined : "hidden"}>
            <DesignView record={record} parent={parent} />
          </div>
        </DraftContext.Provider>
        {tab === "source" && <SourceView record={record} />}
      </div>
      <PendingFooter scope={footerScope} />
    </div>
  );
}
