import type { HistoryProgress } from "@widgetloom/protocol";
import { useEffect } from "react";
import { cn } from "@/lib/utils";
import { isQuiet, useEditor, type Status } from "../../store";
import { Breadcrumb } from "../inspector/Breadcrumb";
import { useShortcuts } from "../Shortcuts";

const phaseText = { validating: "Validating", applying: "Saving", reloading: "Reloading the app" } as const;

/** "Undoing 2 of 3" while the steps are taken, then the reload they share. */
function progressText(t: { phase: keyof typeof phaseText; history?: HistoryProgress } | undefined, sending: "apply" | "review" | undefined): string {
  if (!t) return sending === "apply" ? "Applying…" : sending === "review" ? "Preparing the code…" : "Working…";
  if (!t.history || t.phase !== "applying") return `${phaseText[t.phase]}…`;
  const { action, step, of } = t.history;
  return `${action === "undo" ? "Undoing" : "Redoing"}${of > 1 ? ` ${step} of ${of}` : ""}…`;
}

function useAutoDismiss(status: Status | undefined) {
  const dismiss = useEditor((s) => s.dismissStatus);
  useEffect(() => {
    if (!isQuiet(status)) return;
    const t = setTimeout(() => {
      if (useEditor.getState().status === status) dismiss();
    }, 6000);
    return () => clearTimeout(t);
  }, [status, dismiss]);
}

const Sep = () => <span aria-hidden className="h-4 w-px shrink-0 bg-border" />;

/** Persistent footer: connection, render mode, selection path and edit state. */
export function StatusBar() {
  const status = useEditor((s) => s.status);
  const connection = useEditor((s) => s.connection);
  const stream = useEditor((s) => s.stream);
  const hasFrame = useEditor((s) => !!s.frame);
  const stale = useEditor((s) => (s.connection.mode !== "none" || s.components.open ? s.stalePicture : undefined));
  const busy = useEditor((s) => s.busy);
  const transaction = useEditor((s) => s.transaction);
  const sending = useEditor((s) => s.sending);
  const historyWaiting = useEditor((s) => s.historyWaiting);
  const previewFirst = useEditor((s) => s.previewBeforeApply);
  useAutoDismiss(status);

  const connected = connection.mode !== "none";
  const live = stream.status === "live";
  const render = !connected ? undefined : live ? `Live ${stream.width ?? ""}×${stream.height ?? ""}` : hasFrame ? "Still picture" : undefined;

  return (
    <footer className="shrink-0 bg-toolbar">
      <div className="flex h-8 items-center gap-3 border-t border-border px-4 text-[12px] text-muted-foreground">
        <span className="flex shrink-0 items-center gap-2 text-foreground">
          <span aria-hidden className={cn("h-2 w-2 rounded-full", connected ? (stale ? "bg-warning" : "bg-success") : "border border-muted-foreground")} />
          {connection.busy ?? (connection.mode === "launched" ? "Running" : connected ? "Attached" : "Not connected")}
        </span>
        {stale && (
          <>
            <Sep />
            <span className="flex shrink-0 items-center gap-1.5 text-warning" title={stale.text}>
              <span aria-hidden className="codicon codicon-warning text-[14px]!" />
              Picture out of date
            </span>
          </>
        )}
        {render && !stale && (
          <>
            <Sep />
            <span className={cn("flex shrink-0 items-center gap-1.5", live && "text-success")} title={live ? undefined : "The picture is updated after each change. It is not live video."}>
              {live && <span aria-hidden className="codicon codicon-broadcast text-[14px]!" />}
              {render}
            </span>
          </>
        )}
        <Sep />
        <Breadcrumb className="min-w-0 flex-1" />
        {isQuiet(status) && (
          <span role="status" className="flex min-w-0 shrink items-center gap-1.5 truncate text-success" title={status!.text}>
            <span aria-hidden className="codicon codicon-check text-[13px]!" />
            <span className="truncate">{status!.text}</span>
          </span>
        )}
        {previewFirst && <span className="shrink-0" title="widgetloom.previewBeforeApply: every edit shows its code first">Code first</span>}
        {/* Live region: the phase is announced as it changes. The outcome comes from the notice over the canvas. */}
        <span role="status" aria-live="polite" className="flex shrink-0 items-center gap-1">
          {busy && (
            <>
              <span aria-hidden className="codicon codicon-loading codicon-modifier-spin text-[12px]!" />
              <span title={transaction?.label}>{progressText(transaction, sending)}</span>
              {historyWaiting && <span>{historyWaiting === "History" ? "The history step" : historyWaiting} waits for this change.</span>}
            </>
          )}
        </span>
        <Sep />
        <button
          type="button"
          onClick={() => useShortcuts.getState().setOpen(true)}
          className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-1 text-foreground hover:bg-accent"
          aria-keyshortcuts="?"
        >
          <span aria-hidden className="codicon codicon-keyboard text-[14px]!" />
          Shortcuts
        </button>
      </div>
    </footer>
  );
}
