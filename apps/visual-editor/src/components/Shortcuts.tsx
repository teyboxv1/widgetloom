import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { IconButton } from "@/components/ui/icon-button";
import { searchShortcuts, shortcutGroups } from "../shortcuts/registry";

export const useShortcuts = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Every shortcut, from the registry, with a search box. Focus moves in; Esc or the close button returns it. */
export function ShortcutsSheet() {
  const open = useShortcuts((s) => s.open);
  const setOpen = useShortcuts((s) => s.setOpen);
  const ref = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!open) return;
    setQuery("");
    const before = document.activeElement as HTMLElement | null;
    (search.current ?? ref.current)?.focus();
    return () => before?.focus?.();
  }, [open]);
  if (!open) return null;
  const found = searchShortcuts(query);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45" onMouseDown={() => setOpen(false)}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        tabIndex={-1}
        className="flex max-h-[82vh] w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border-strong bg-panel text-[13px] shadow-popover outline-none"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
          }
        }}
      >
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border pr-2 pl-4">
          <h2 className="text-[14px] font-semibold">Keyboard shortcuts</h2>
          <div className="mx-2 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-input-border bg-input px-2.5 focus-within:border-ring">
            <span aria-hidden className="codicon codicon-search text-[13px]! text-muted-foreground" />
            <input
              ref={search}
              type="search"
              aria-label="Search shortcuts"
              placeholder="Search shortcuts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
            />
          </div>
          <IconButton icon="close" label="Close" align="end" onClick={() => setOpen(false)} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
          {found.length === 0 && <p className="text-muted-foreground">No shortcut matches “{query}”.</p>}
          {shortcutGroups.map((g) => {
            const rows = found.filter((s) => s.group === g);
            if (rows.length === 0) return null;
            return (
              <section key={g} aria-label={g} className="mb-3">
                <h3 className="mb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">{g}</h3>
                <dl>
                  {rows.map((s) => (
                    <div key={s.id} className="flex min-h-8 items-center gap-3 border-b border-border/60 py-1 last:border-b-0">
                      <dd className="min-w-0 flex-1">{s.label}</dd>
                      <dt className="flex shrink-0 flex-wrap justify-end gap-1">
                        {s.keys.split(" · ").map((k) => (
                          <kbd key={k} className="rounded-md border border-border-strong bg-input px-1.5 font-mono text-[11px] leading-5 whitespace-nowrap">
                            {k}
                          </kbd>
                        ))}
                      </dt>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
