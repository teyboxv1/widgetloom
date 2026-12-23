import type { EngineErrorCode } from "@widgetloom/protocol";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { refusalHelp } from "../refusals";
import { send } from "../vscode";

function Message({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= 160) return <div className="break-words">{text}</div>;
  const brief = text.slice(0, 140).replace(/\s+\S*$/, "");
  return (
    <div className="break-words">
      {open ? text : `${brief}…`}{" "}
      <button type="button" className="underline" onClick={() => setOpen(!open)}>
        {open ? "Hide details" : "Show details"}
      </button>
    </div>
  );
}

/** An engine refusal or error: what happened, why, and what to do next. */
export function Refusal({
  code,
  message,
  runtimeId,
  title,
}: {
  code?: EngineErrorCode;
  message: string;
  /** Widget to jump to when the fix is in the source. */
  runtimeId?: string;
  title?: string;
}) {
  const help = code ? refusalHelp[code] : undefined;
  return (
    <div role="alert" className="space-y-1 text-xs">
      <div className="font-semibold text-destructive">{title ?? help?.title ?? "Couldn't make this change"}</div>
      <Message text={message} />
      {help?.hint && <div className="text-muted-foreground">{help.hint}</div>}
      {help?.inSource && runtimeId && (
        <Button size="sm" variant="secondary" onClick={() => send({ kind: "revealSource", runtimeId })}>
          Jump to Source
        </Button>
      )}
    </div>
  );
}
