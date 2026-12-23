import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { useEditor, type Status } from "../../store";
import { Refusal } from "../Refusal";

/** The last edit/reload outcome, with the recovery actions that apply to it. */
export function Notice({ status }: { status: Status }) {
  const selectedId = useEditor((s) => (s.several ? undefined : s.selection?.runtimeId));
  const busy = useEditor((s) => s.busy);
  const launched = useEditor((s) => s.connection.mode === "launched");
  const runCommand = useEditor((s) => s.runCommand);
  const dismiss = useEditor((s) => s.dismissStatus);
  const icon = status.tone === "error" ? "warning" : status.tone === "success" ? "check" : "info";

  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-start gap-2 border-t border-border px-4 py-2 text-xs",
        status.tone === "success" && "text-success",
        status.tone === "info" && "text-muted-foreground",
      )}
    >
      <span aria-hidden className={cn(`codicon codicon-${icon} mt-px`, status.tone === "error" && "text-warning")} />
      {/* The buttons go below the text when the canvas is narrow. */}
      <div className="min-w-48 flex-1">
        {status.tone === "error" ? (
          <Refusal
            code={status.code}
            message={status.text}
            runtimeId={selectedId}
            title={status.title ?? (status.offerRetry ? "The app didn't update" : undefined)}
          />
        ) : (
          status.text
        )}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {status.offerRetry && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => runCommand("retryReload")}>
            Retry reload
          </Button>
        )}
        {status.offerRetry && launched && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => runCommand("hotRestart")}>
            Hot restart
          </Button>
        )}
        {status.offerUndo && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => runCommand("undo")}>
            Undo it
          </Button>
        )}
        <IconButton icon="close" label="Dismiss" align="end" onClick={dismiss} />
      </div>
    </div>
  );
}
