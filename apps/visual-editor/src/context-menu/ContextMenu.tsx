import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { cn } from "@/lib/utils";
import { useEditor } from "../store";
import { send } from "../vscode";
import { openPalette } from "../insertion/InsertPalette";
import { fileLists } from "../insertion/positions";
import { deleteReason, deleteSeveral, groupReason, wrapSeveral } from "../state/several";
import { severalMenu, widgetMenu, type MenuEntry, type MenuItem } from "./actions";

interface MenuState {
  open?: { x: number; y: number; runtimeId: string };
  /** Element to give focus back to when the menu closes. */
  returnFocus?: HTMLElement | null;
  show(x: number, y: number, runtimeId: string): void;
  close(): void;
}

export const useContextMenu = create<MenuState>((set, get) => ({
  show: (x, y, runtimeId) => set({ open: { x, y, runtimeId }, returnFocus: document.activeElement as HTMLElement | null }),
  close: () => {
    const back = get().returnFocus;
    set({ open: undefined, returnFocus: undefined });
    back?.focus?.({ preventScroll: true });
  },
}));

const isItem = (e: MenuEntry): e is MenuItem => "id" in e;

function MenuList({
  entries,
  x,
  y,
  label,
  onClose,
  onBack,
}: {
  entries: MenuEntry[];
  x: number;
  y: number;
  label: string;
  onClose(): void;
  /** Submenus: Left / Escape go back to the parent menu. */
  onBack?(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ id: string; x: number; y: number }>();
  const items = entries.filter(isItem);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const maxX = window.innerWidth - r.width - 4;
    const maxY = window.innerHeight - r.height - 4;
    setPos({ x: Math.max(4, Math.min(x, maxX)), y: Math.max(4, Math.min(y, maxY)) });
    el.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, [x, y]);

  const focusAt = (i: number) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>(":scope > [role=menuitem]") ?? [])];
    all[(i + all.length) % all.length]?.focus();
  };
  const openSub = (item: MenuItem, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setSub({ id: item.id, x: r.right - 2, y: r.top - 4 });
  };
  const activate = (item: MenuItem, el: HTMLElement) => {
    if (item.disabled) return;
    if (item.children) return openSub(item, el);
    onClose();
    item.run?.();
  };
  const subItem = sub && items.find((i) => i.id === sub.id);

  return (
    <>
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        className="fixed z-50 min-w-52 rounded-sm border border-tooltip-border bg-tooltip py-1 text-[13px] text-tooltip-foreground shadow-lg"
        style={{ left: pos.x, top: pos.y }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          const all = [...(ref.current?.querySelectorAll<HTMLElement>(":scope > [role=menuitem]") ?? [])];
          const i = all.indexOf(document.activeElement as HTMLElement);
          const item = items[i];
          e.stopPropagation();
          switch (e.key) {
            case "ArrowDown":
              e.preventDefault();
              return focusAt(i + 1);
            case "ArrowUp":
              e.preventDefault();
              return focusAt(i - 1);
            case "Home":
              e.preventDefault();
              return focusAt(0);
            case "End":
              e.preventDefault();
              return focusAt(-1);
            case "ArrowRight":
              e.preventDefault();
              if (item?.children && !item.disabled) openSub(item, all[i]);
              return;
            case "ArrowLeft":
              e.preventDefault();
              return onBack?.();
            case "Escape":
              e.preventDefault();
              return onBack ? onBack() : onClose();
            case "Tab":
              e.preventDefault();
              return onClose();
            case "Enter":
            case " ":
              e.preventDefault();
              if (item) activate(item, all[i]);
              return;
          }
        }}
      >
        {entries.map((entry, i) =>
          isItem(entry) ? (
            <div
              key={entry.id}
              role="menuitem"
              tabIndex={-1}
              aria-disabled={entry.disabled ? true : undefined}
              aria-haspopup={entry.children ? "menu" : undefined}
              aria-keyshortcuts={entry.shortcut ? ariaKeys(entry.shortcut) : undefined}
              aria-expanded={entry.children ? sub?.id === entry.id : undefined}
              title={entry.disabled}
              className={cn(
                "mx-1 flex cursor-default items-center gap-4 rounded-sm px-2 py-1 outline-none focus:bg-selected focus:text-selected-foreground",
                entry.disabled && "opacity-50",
                entry.danger && !entry.disabled && "text-destructive focus:text-selected-foreground",
              )}
              onPointerEnter={(e) => {
                e.currentTarget.focus({ preventScroll: true });
                if (entry.children && !entry.disabled) openSub(entry, e.currentTarget);
                else setSub(undefined);
              }}
              onClick={(e) => activate(entry, e.currentTarget)}
            >
              <span className="flex-1 truncate">{entry.label}</span>
              {entry.shortcut && <span className="text-[11px] opacity-70">{entry.shortcut}</span>}
              {entry.children && <span aria-hidden className="codicon codicon-chevron-right text-[12px]!" />}
            </div>
          ) : (
            <div key={`sep-${i}`} role="separator" className="my-1 h-px bg-tooltip-border" />
          ),
        )}
      </div>
      {subItem?.children && sub && (
        <MenuList
          entries={subItem.children}
          x={sub.x}
          y={sub.y}
          label={subItem.label}
          onClose={onClose}
          onBack={() => {
            setSub(undefined);
            focusAt(items.indexOf(subItem));
          }}
        />
      )}
    </>
  );
}

/** The right-click menu for a widget, shared by the canvas and the layers panel. */
/** "Ctrl+Shift+Z" → "Control+Shift+Z", in the form aria-keyshortcuts expects. */
export function ariaKeys(shortcut: string): string {
  return shortcut.replace(/\bCtrl\b/g, "Control").replace(/\bDel\b/g, "Delete");
}

export function ContextMenu() {
  const open = useContextMenu((s) => s.open);
  const close = useContextMenu((s) => s.close);
  const record = useEditor((s) => (open ? s.records[open.runtimeId] : undefined));
  const records = useEditor((s) => s.records);
  const busy = useEditor((s) => s.busy);
  const several = useEditor((s) => (open && s.several?.includes(open.runtimeId) ? s.several : undefined));
  const history = useEditor((s) => s.history);
  const sourcePhase = useEditor((s) => s.sourcePhase);
  const sourceInfo = useEditor((s) => s.sourceInfo);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.("[role=menu]")) close();
    };
    const dismiss = () => close();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [open, close]);

  // The widget went away (refresh, edit): nothing left to act on.
  useEffect(() => {
    if (open && !record) close();
  }, [open, record, close]);

  if (!open || !record) return null;
  const { select, runCommand } = useEditor.getState();
  if (several) {
    const all = severalMenu({
      count: several.length,
      busy,
      history,
      command: runCommand,
      noDelete: deleteReason(records, several),
      noWrap: (kind) => groupReason(records, several, kind),
      remove: deleteSeveral,
      wrap: wrapSeveral,
    });
    return <MenuList entries={all} x={open.x} y={open.y} label={`Actions for ${several.length} widgets`} onClose={close} />;
  }
  const entries = widgetMenu({
    record,
    records,
    busy,
    history,
    sourcePhase,
    select,
    reveal: (runtimeId) => send({ kind: "revealSource", runtimeId }),
    apply: (operation) => useEditor.getState().requestApply(operation),
    command: runCommand,
    palette: (position) => {
      useContextMenu.getState().close();
      select(record.runtimeId);
      openPalette(position);
    },
    materialImport: sourceInfo?.ok && sourceInfo.runtimeId === record.runtimeId ? sourceInfo.materialImport : undefined,
    known: fileLists(sourceInfo, records),
  });
  return <MenuList entries={entries} x={open.x} y={open.y} label={`${record.widgetType} actions`} onClose={close} />;
}
