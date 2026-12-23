import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { lineCount } from "../../lineCount";
import { useEditor, type Preview } from "../../store";
import { DiffView } from "../DiffView";

const KEY = "fc.review.code";
/** What "Show code" was last set to. Storage may be missing in the webview; then it lasts as long as the panel. */
let remembered: boolean | undefined;
const wantsCode = (): boolean => {
  if (remembered !== undefined) return remembered;
  try {
    return globalThis.localStorage?.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
function remember(open: boolean): void {
  remembered = open;
  try {
    globalThis.localStorage?.setItem(KEY, open ? "1" : "0");
  } catch {
    // Remembered for this panel only.
  }
}

/** More than the widget in front of the user changes: the code has to be seen. */
const wide = (p: Preview) => (p.shared ?? 0) > 1 || (p.result.otherFiles?.length ?? 0) > 0;

/**
 * Code under review: nothing is written until Apply. Enter applies and Esc
 * discards from anywhere (`App.tsx`, and `valueField.tsx` for a field). It
 * shows code, not a picture of the result: there is none before the app reloads.
 */
export function ReviewStrip() {
  const preview = useEditor((s) => s.preview);
  if (!preview || !preview.result.ok || preview.result.edits.length === 0) return null;
  return <Review key={preview.previewId} preview={preview} />;
}

function Review({ preview }: { preview: Preview }) {
  const busy = useEditor((s) => s.busy);
  const applying = useEditor((s) => s.sending === "apply");
  const applyPreview = useEditor((s) => s.applyPreview);
  const dismiss = useEditor((s) => s.dismissPreview);
  const [open, setOpen] = useState(() => wide(preview) || !!preview.asked || wantsCode());
  const id = useId();
  const code = useRef<HTMLDivElement>(null);
  // "Review code" in the panel had the focus and is gone now: continue in the code it asked for.
  useEffect(() => {
    if (preview.asked && (!document.activeElement || document.activeElement === document.body)) code.current?.focus();
  }, [preview]);
  const toggle = () => {
    setOpen(!open);
    // A change that opens by itself says nothing about what the user prefers.
    if (!wide(preview)) remember(!open);
  };
  const files = 1 + (preview.result.otherFiles?.length ?? 0);

  return (
    <section aria-label="Code to review" className="border-t border-border text-xs">
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 px-4 py-1.5">
        <span role="status" className="flex min-w-40 flex-1 items-center gap-2">
          <span aria-hidden className="codicon codicon-diff text-primary" />
          <span className="min-w-0 flex-1 truncate" title={preview.label}>
            <span className="font-semibold">{applying ? "Applying…" : "Code to review"}</span>
            <span className="text-muted-foreground">
              {" "}· {preview.label} · {lineCount(preview.result)}{files > 1 ? ` in ${files} files` : ""}{applying ? "" : " · not applied yet"}
            </span>
          </span>
        </span>
        <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={id} onClick={toggle}>
          {open ? "Hide code" : "Show code"}
        </Button>
        <Button size="sm" disabled={busy} aria-keyshortcuts="Enter" onClick={applyPreview}>
          Apply <kbd aria-hidden className="ml-1 opacity-70">↵</kbd>
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} aria-keyshortcuts="Escape" onClick={dismiss}>
          Discard <kbd aria-hidden className="ml-1 opacity-70">esc</kbd>
        </Button>
      </div>
      {preview.result.notes?.length ? (
        <ul aria-label="What else changes" className="space-y-0.5 px-4 pb-1.5 text-[12px] leading-snug">
          {preview.result.notes.map((note) => (
            <li key={note} className="flex gap-1.5">
              <span aria-hidden className="codicon codicon-info mt-px shrink-0 text-[13px]! text-primary" />
              <span className="min-w-0">{note}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div
        ref={code}
        id={id}
        hidden={!open}
        role="region"
        aria-label="Changed lines"
        // Scrolls with the arrow keys.
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
          e.preventDefault();
          if (!e.repeat) applyPreview();
        }}
        className="max-h-[min(40vh,20rem)] overflow-auto border-t border-border bg-input py-1"
      >
        <DiffView diff={preview.result.diff} />
      </div>
    </section>
  );
}
