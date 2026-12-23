import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface MenuItem {
  label: string;
  icon?: string;
  shortcut?: string;
  /** Toggle items show a check when on. */
  checked?: boolean;
  disabled?: boolean;
  /** Shown under the label, small. */
  hint?: string;
  onSelect(): void;
}

export type MenuEntry = MenuItem | "separator";

/**
 * A button that opens a small list of actions under it (toolbar overflow, the
 * device menu). Closes on Escape, on a click outside and after a choice;
 * arrow keys move between items.
 */
export function Menu({
  trigger,
  label,
  items,
  align = "end",
  className,
}: {
  trigger: (open: boolean) => ReactNode;
  label: string;
  items: MenuEntry[];
  align?: "start" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    list.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex cursor-pointer items-center rounded-md"
      >
        {trigger(open)}
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              root.current?.querySelector<HTMLButtonElement>("button")?.focus();
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
              const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
            }
          }}
          className={cn(
            "absolute top-full z-50 mt-1 min-w-52 rounded-lg border border-border-strong bg-panel p-1 shadow-popover",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((item, i) =>
            item === "separator" ? (
              <div key={i} role="separator" className="mx-1 my-1 h-px bg-border" />
            ) : (
              <button
                key={item.label}
                type="button"
                role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={item.checked}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground outline-none hover:bg-accent focus:bg-accent disabled:cursor-default disabled:opacity-40"
              >
                <span aria-hidden className={cn("codicon w-4 shrink-0 text-[14px]! text-muted-foreground", item.checked ? "codicon-check" : item.icon && `codicon-${item.icon}`)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{item.label}</span>
                  {item.hint && <span className="block text-[11px] text-muted-foreground">{item.hint}</span>}
                </span>
                {item.shortcut && <kbd className="font-sans text-[11px] text-muted-foreground">{item.shortcut}</kbd>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
