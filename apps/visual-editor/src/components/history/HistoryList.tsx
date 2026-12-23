import type { HistoryEntry } from "@widgetloom/protocol";
import { cn } from "@/lib/utils";
import { lineCount } from "../../lineCount";
import { useEditor } from "../../store";

export interface HistoryGroup {
  /** Widget type, or "Edits" for entries from an older host without one. */
  widget: string;
  file: string;
  line: number;
  /** [entry, its index in the whole history]. */
  items: { entry: HistoryEntry; index: number }[];
}

/**
 * Consecutive edits of the same widget (same type, file and line) form one
 * group: scrubbing padding five times reads as one widget being worked on.
 * Order is kept; a later edit of the same widget after another one starts a
 * new group, because undo walks the list in order.
 */
export function groupHistory(entries: HistoryEntry[]): HistoryGroup[] {
  const groups: HistoryGroup[] = [];
  entries.forEach((entry, index) => {
    const widget = entry.widget ?? "Edits";
    const last = groups.at(-1);
    if (last && last.widget === widget && last.file === entry.file && last.line === entry.line) {
      last.items.push({ entry, index });
    } else {
      groups.push({ widget, file: entry.file, line: entry.line, items: [{ entry, index }] });
    }
  });
  return groups;
}

/** What a click on the state [at] does, seen from [cursor]. Entry n is the state n + 1; 0 is before the first one. */
export function jumpText(at: number, cursor: number): string {
  if (at === cursor) return "You are here";
  const n = Math.abs(at - cursor);
  return `${at < cursor ? "Go back to here" : "Redo up to here"} (${n} step${n === 1 ? "" : "s"})`;
}

/** One state of the history. Its button says what it will do on hover and focus, and to a screen reader always. */
function StateButton({ label, at, cursor, aside, onGo }: { label: string; at: number; cursor: number; aside?: string; onGo(): void }) {
  const what = jumpText(at, cursor);
  const here = at === cursor;
  return (
    <button
      type="button"
      // Not `disabled`: the keyboard keeps its place when a jump makes this the current state.
      aria-disabled={here || undefined}
      aria-label={`${label}. ${what}`}
      title={`${label}\n${what}`}
      onClick={here ? undefined : onGo}
      className={cn(
        "group/state flex w-full gap-2 rounded px-1 py-px text-left",
        here ? "cursor-default" : "cursor-pointer hover:bg-accent focus-visible:bg-accent",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {aside && <span className="shrink-0 text-muted-foreground tabular-nums group-hover/state:hidden group-focus-visible/state:hidden">{aside}</span>}
      <span aria-hidden className="hidden shrink-0 text-foreground group-hover/state:inline group-focus-visible/state:inline">{what}</span>
    </button>
  );
}

/**
 * Applied edits, newest last, grouped by widget: click one to go to the state right after it.
 * Collapsed so it doesn't take the canvas's space; undo and redo stay in the toolbar.
 */
export function HistoryList() {
  const { entries, cursor, trimmed } = useEditor((s) => s.history);
  const goTo = useEditor((s) => s.goToHistory);
  const groups = groupHistory(entries);
  return (
    <details className="group shrink-0 border-t border-border">
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2.5 px-4 text-[13px] font-medium text-foreground hover:bg-accent [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="codicon codicon-history text-[15px]! text-muted-foreground" />
        <span className="flex-1">History</span>
        {entries.length > 0 && <span className="text-[12px] text-muted-foreground tabular-nums">{cursor} of {entries.length}</span>}
        <span aria-hidden className="codicon codicon-chevron-up text-[12px]! text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      {entries.length === 0 ? (
        <p className="px-4 pb-3 text-xs text-muted-foreground">Applied edits appear here. Each one is a single undoable change.</p>
      ) : (
        <div className="max-h-48 overflow-auto px-4 pb-3 text-xs">
          <div aria-current={cursor === 0 ? "step" : undefined} className={cn("mb-1", cursor === 0 && "font-medium")}>
            <StateButton
              label={trimmed ? "Before the oldest edit listed" : "Before the first edit"}
              at={0}
              cursor={cursor}
              onGo={() => goTo(entries[0].id, "before")}
            />
          </div>
          <ol aria-label="Edit history" className="space-y-1.5">
            {groups.map((g) => {
              const undone = g.items.every(({ index }) => index >= cursor);
              return (
                <li key={g.items[0].entry.id} aria-label={`${g.widget}, ${g.items.length} edit${g.items.length === 1 ? "" : "s"}`}>
                  <div className={cn("flex gap-2 text-[11px] text-muted-foreground", undone && "opacity-60")}>
                    <span className="min-w-0 flex-1 truncate font-semibold">{g.widget}</span>
                    <span className="shrink-0">
                      {g.file}:{g.line}
                    </span>
                  </div>
                  <ol className="ml-2 border-l border-border pl-2">
                    {g.items.map(({ entry, index }) => (
                      <li
                        key={entry.id}
                        aria-current={index === cursor - 1 ? "step" : undefined}
                        className={cn(index >= cursor && "text-muted-foreground line-through", index === cursor - 1 && "font-medium")}
                      >
                        <StateButton label={entry.label} at={index + 1} cursor={cursor} aside={lineCount(entry)} onGo={() => goTo(entry.id, "after")} />
                      </li>
                    ))}
                  </ol>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </details>
  );
}
