import type { SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import type { ClipboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { send } from "../vscode";
import { LockedReason } from "./LockedNotice";
import { ReadOnlyValue, ValueBadge } from "./fields";
import { textProblem } from "./limits";
import { FieldNote, problemProps, useValueField } from "./valueField";
import { useDraft, usePending } from "./pending";
import { Block, readingOf, sourceClassified, useSourceProperty } from "./sections";

/** The id of the text box, for the field on the canvas that shares its draft. */
export const textContentFieldId = "text-content";

/** What the words of [record] are called: a button has a label. */
export const wordsName = (record: WidgetRecord) => (record.widgetType === "Text" ? "Text" : "Label");

/** A copied line often ends with a line break nobody meant. */
export function pasteClean(e: ClipboardEvent<HTMLTextAreaElement>, value: string, setValue: (v: string) => void): void {
  const text = e.clipboardData.getData("text").replace(/\r\n?/g, "\n");
  const clean = text.replace(/\n+$/, "");
  if (clean === text) return;
  e.preventDefault();
  const { selectionStart, selectionEnd } = e.currentTarget;
  // Keeps the field's own undo, where the browser still has it.
  if (!document.execCommand?.("insertText", false, clean)) setValue(value.slice(0, selectionStart) + clean + value.slice(selectionEnd));
}

/**
 * Where the text comes from, to read without hovering. The link is only there
 * when the engine knows the declaration: a sentence alone beats a wrong place.
 */
export function BoundReason({ record, property }: { record: WidgetRecord; property: SourceProperty }) {
  const { state, text, origin, reason } = property;
  // A long expression reads badly in a sentence; the engine's own words are used for it.
  const name = state === "variable" && text && text.length <= 60 ? text : undefined;
  if (!name && !reason) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      <LockedReason>
        {name ? (
          <>
            Comes from <span className="font-mono text-foreground">{name}</span>, so it can&apos;t be typed over here. Change it there.
          </>
        ) : (
          reason
        )}
      </LockedReason>
      {origin && (
        <Button size="sm" variant="secondary" className="h-auto min-h-7 text-left break-words whitespace-normal" onClick={() => send({ kind: "revealOrigin", runtimeId: record.runtimeId })}>
          {`Open ${origin.name} in ${origin.file.split(/[\\/]/).pop()}`}
        </Button>
      )}
    </div>
  );
}

/** The words of a `Text('...')`, or of the Text that is a button's label. Those from variables or interpolations stays read-only, with the reason. */
export function ContentSection({ record }: { record: WidgetRecord }) {
  const source = useSourceProperty("text");
  const classified = sourceClassified(source);
  const name = wordsName(record);
  const live = classified.editable ? source.property?.text ?? "" : undefined;
  const [value, setValue] = useDraft("content", readingOf(source.property), () => live ?? "");
  const typed = live !== undefined && value !== live;
  const problem = typed ? textProblem(value) : undefined;
  const changed = typed && !problem;
  const keys = useValueField({ changed: typed, problem, restore: () => setValue(live ?? ""), multiline: true });
  usePending("content", name, changed ? { type: "setText", widgetId: record.runtimeId, value } : undefined);

  if (live === undefined) {
    return (
      <Block title="Content">
        <ReadOnlyValue label={name} text={source.property?.text} value={classified} />
        {source.property && <BoundReason record={record} property={source.property} />}
      </Block>
    );
  }
  return (
    <Block title="Content">
      <label className="flex items-start gap-1.5 text-xs">
        <span className="w-14 shrink-0 pt-1 text-muted-foreground">{name}</span>
        <textarea
          {...problemProps(textContentFieldId, problem)}
          {...keys}
          id={textContentFieldId}
          aria-label={name}
          rows={Math.min(6, Math.max(1, value.split("\n").length))}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onPaste={(e) => pasteClean(e, value, setValue)}
          className="min-w-0 flex-1 resize-y rounded-sm border border-input-border bg-input px-1.5 py-0.5 text-[13px] text-input-foreground"
        />
        <ValueBadge value={classified} />
      </label>
      <FieldNote id={textContentFieldId} text={problem} className="ml-[62px]" />
      <p className="ml-[62px] text-[11px] text-muted-foreground">Enter applies. Shift+Enter makes a new line.</p>
    </Block>
  );
}
