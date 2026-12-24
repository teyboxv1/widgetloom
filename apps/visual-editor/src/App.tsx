import { useEffect } from "react";
import { StatusBar } from "./components/status/StatusBar";
import { Toolbar } from "./components/toolbar/Toolbar";
import { Workspace } from "./components/workspace/Workspace";
import { ContextMenu, useContextMenu } from "./context-menu/ContextMenu";
import { InsertPalette, openPalette } from "./insertion/InsertPalette";
import { isTyping } from "./lib/utils";
import { ShortcutsSheet, useShortcuts } from "./components/Shortcuts";
import { followLiveValues } from "./state/liveValues";
import { refuseNotShowing } from "./state/painted";
import { editText, hasWords } from "./state/textEdit";
import { useView } from "./state/view";
import { usePaneJump } from "./state/panes";
import { matches } from "./shortcuts/registry";
import { refuseSeveral, useEditor, wantedId } from "./store";
import { send } from "./vscode";

/** Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y outside text fields go to the Widgetloom history: every press, also a repeated one while the key is held. */
function useHistoryShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))) return;
      const key = e.key.toLowerCase();
      const command = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : undefined;
      if (!command) return;
      e.preventDefault();
      useEditor.getState().runCommand(command);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/**
 * Esc: discard the code under review, then deselect. Enter: apply it,
 * else select the child, or type over the text of a Text. Shift+Enter: the parent. F12: source. Shift+F10 / Menu: the widget menu. I or /: the insert
 * palette. ?: the shortcuts list. Enter, I, /, ? and the menu keys only act when focus isn't on a
 * control that uses them itself. All of them are about the widget asked for last, also when the
 * host has not answered that it is selected.
 */
function useSelectionKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const { records, preview, select, clearSelection, dismissPreview } = useEditor.getState();
      const t = e.target as HTMLElement | null;
      const free = !t || t === document.body || t.hasAttribute("data-canvas-viewport");
      const wanted = wantedId(useEditor.getState());
      const record = wanted ? records[wanted] : undefined;
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (e.key === "Escape") {
        // Held back while it is being written.
        if (preview) run(dismissPreview);
        else if (wanted) run(clearSelection);
        return;
      }
      // A pending diff: Enter applies it, wherever the selection is.
      if (e.key === "Enter" && !e.shiftKey && free && preview?.result.ok && preview.result.edits.length > 0) {
        // Held down since it asked for the code: not an answer to it.
        return run(() => e.repeat || useEditor.getState().applyPreview());
      }
      if (matches("view.shortcuts", e) && free) return run(() => useShortcuts.getState().setOpen(true));
      if (!record) return;
      if (e.key === "F12") return run(() => refuseSeveral() || send({ kind: "revealSource", runtimeId: record.runtimeId }));
      if (!free) return;
      if (e.key === "Enter" && e.shiftKey && record.parentRuntimeId) return run(() => select(record.parentRuntimeId!));
      // Into which of them?
      if (e.key === "Enter" && !e.shiftKey && useEditor.getState().several) return run(refuseSeveral);
      const child = record.children.find((c) => records[c]);
      if (e.key === "Enter" && !e.shiftKey && child) return run(() => select(child));
      if (e.key === "Enter" && !e.shiftKey && !e.repeat && hasWords(record.runtimeId)) return run(() => editText(record.runtimeId));
      if (matches("edit.insert", e)) return run(() => refuseNotShowing(record.runtimeId) || openPalette());
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
        run(() => {
          if (refuseNotShowing(record.runtimeId)) return;
          const overlay = document.querySelector<HTMLElement>("[data-testid=canvas-overlay]")?.getBoundingClientRect();
          const box = useEditor.getState().layout?.rects[record.runtimeId]?.box;
          const s = useView.getState().scale;
          const x = overlay && box ? overlay.left + (box[0] + box[2] / 2) * s : window.innerWidth / 2;
          const y = overlay && box ? overlay.top + (box[1] + box[3] / 2) * s : window.innerHeight / 2;
          useContextMenu.getState().show(x, y, record.runtimeId);
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function App() {
  useHistoryShortcuts();
  useSelectionKeys();
  usePaneJump();
  useEffect(followLiveValues, []);
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Toolbar />
      <Workspace />
      <StatusBar />
      <ContextMenu />
      <InsertPalette />
      <ShortcutsSheet />
    </div>
  );
}
