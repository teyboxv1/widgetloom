import type { WidgetRecord } from "@widgetloom/protocol";
import { cn } from "@/lib/utils";
import { useEditor } from "../../store";

const MAX_CRUMBS = 5;

export function ancestry(records: Record<string, WidgetRecord>, id: string | undefined): WidgetRecord[] {
  const chain: WidgetRecord[] = [];
  for (let r = id ? records[id] : undefined; r; r = r.parentRuntimeId ? records[r.parentRuntimeId] : undefined) {
    chain.unshift(r);
  }
  return chain;
}

/** Path from the root to the selection (last few levels); each step selects that widget. */
export function Breadcrumb({ className }: { className?: string }) {
  const records = useEditor((s) => s.records);
  const several = useEditor((s) => s.several);
  // Several: the path to the parent they share, and how many they are.
  const selectedId = useEditor((s) => (s.several ? (s.records[s.several[0]]?.parentRuntimeId ?? undefined) : s.selection?.runtimeId));
  const select = useEditor((s) => s.select);
  const crumbs = ancestry(records, selectedId);
  const shown = crumbs.slice(-MAX_CRUMBS);
  const elided = crumbs.length > shown.length;

  return (
    <nav aria-label="Selected widget path" className={cn("flex min-w-0 items-center overflow-hidden", className)}>
      {elided && <span className="shrink-0 px-0.5">…</span>}
      {shown.map((r, i) => (
        <span key={r.runtimeId} className="flex min-w-0 items-center">
          {(i > 0 || elided) && <span aria-hidden className="codicon codicon-chevron-right mx-1 text-[11px]! opacity-60" />}
          <button
            type="button"
            className={cn("cursor-pointer truncate rounded px-1 hover:bg-accent hover:text-foreground", !several && r.runtimeId === selectedId && "font-medium text-foreground")}
            aria-current={!several && r.runtimeId === selectedId ? "true" : undefined}
            onClick={() => select(r.runtimeId)}
          >
            {r.widgetType}
          </button>
        </span>
      ))}
      {several && (
        <span className="flex shrink-0 items-center font-medium text-foreground">
          <span aria-hidden className="codicon codicon-chevron-right mx-1 text-[11px]! opacity-60" />
          {several.length} widgets
        </span>
      )}
    </nav>
  );
}
