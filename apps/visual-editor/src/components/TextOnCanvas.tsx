import type { SourceProperty, WidgetRecord } from "@widgetloom/protocol";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { LabelFrame } from "../canvas/placement";
import { paintedRects, toRect, type Rect } from "../geometry";
import { BoundReason, pasteClean, textContentFieldId, wordsName } from "../inspector/ContentSection";
import { removeItem, setItem, suspendItem } from "../inspector/drafts";
import { useDraftScope } from "../inspector/Inspector";
import { textProblem } from "../inspector/limits";
import { LockedReason } from "../inspector/LockedNotice";
import { DraftContext, useDraft, type DraftScope } from "../inspector/pending";
import { readingOf } from "../inspector/sections";
import { FieldNote, problemProps, useValueField } from "../inspector/valueField";
import { useTextEdit } from "../state/textEdit";
import { sharedCount, useEditor, wantedId } from "../store";

/** The smallest type that is easy to read, however far the canvas is zoomed out. */
export const READABLE_PX = 13;
const LARGEST_PX = 64;
const fieldId = "text-on-canvas";

/** Where the words of [record] are drawn: the Text itself, or the first one inside a button. */
function wordsRect(record: WidgetRecord, records: Record<string, WidgetRecord>, rects: Record<string, { box: [number, number, number, number] }>): Rect | undefined {
  const own = rects[record.runtimeId];
  if (record.widgetType === "Text") return own && toRect(own.box);
  const queue = [...record.children];
  for (let id = queue.shift(); id; id = queue.shift()) {
    if (records[id]?.widgetType === "Text" && rects[id]) return toRect(rects[id].box);
    queue.unshift(...(records[id]?.children ?? []));
  }
  return own && toRect(own.box);
}

/** The keyboard goes on from the canvas once the field is gone, unless it is somewhere else already. */
const backToCanvas = () => {
  if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLElement>("[data-canvas-viewport]")?.focus({ preventScroll: true });
};

/**
 * Typing over a text where it is seen: opened by a double-click on it, or by
 * Enter while it is selected. It shares its draft with the field of the Design
 * panel and follows the same rules (`useValueField`). Text that comes from the
 * code gives its reason here instead.
 */
export function TextOnCanvas({ scale, frame }: { scale: number; frame?: LabelFrame }) {
  const id = useTextEdit((s) => s.id);
  const close = useTextEdit((s) => s.close);
  const records = useEditor((s) => s.records);
  const rects = useEditor((s) => s.layout?.rects);
  const wanted = useEditor(wantedId);
  const source = useEditor((s) => (s.sourceInfo?.runtimeId === id && s.selection?.runtimeId === id ? s.sourceInfo : undefined));
  const phase = useEditor((s) => s.sourcePhase);
  const record = id ? records[id] : undefined;
  const scope = useDraftScope(record);
  const painted = rects && paintedRects(rects);
  const over = record && painted && wordsRect(record, records, painted);
  // A reload gives every widget a new id; another widget may have been picked.
  const gone = !!id && (!record || wanted !== id || !over);
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  // Another tool, or no picture any more.
  useEffect(() => close, [close]);

  if (!record || gone || !scope) return null;
  const property = source?.ok ? source.properties.find((p) => p.name === "text") : undefined;
  if (property?.editableBy === "setText") {
    return (
      <DraftContext.Provider value={scope}>
        <Field key={id} record={record} property={property} scope={scope} over={over!} scale={scale} frame={frame} close={close} />
      </DraftContext.Provider>
    );
  }
  const why = property ? (
    <BoundReason record={record} property={property} />
  ) : (source && !source.ok) || phase === "failed" || phase === "unresolved" ? (
    <LockedReason>{source && !source.ok ? source.error.message : "The code could not be read, so the text can't be changed. Press Refresh to try again."}</LockedReason>
  ) : undefined;
  if (!why) return null;
  return (
    <Reason over={over!} scale={scale} frame={frame} close={close}>
      {why}
    </Reason>
  );
}

/** Puts a box over [over], moved in where the canvas would cut it off. */
function usePlace(over: Rect, scale: number, frame: LabelFrame | undefined, content: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && (el.offsetWidth !== size.w || el.offsetHeight !== size.h)) setSize({ w: el.offsetWidth, h: el.offsetHeight });
  }, [content, scale, size.w, size.h, over.w]);
  const at = { x: over.x * scale - 5, y: over.y * scale - 3 };
  const room = frame && { left: 8 - frame.view.tx, top: 8 - frame.view.ty, w: frame.viewport.w - 16, h: frame.viewport.h - frame.inset - 16 };
  const x = room ? Math.max(room.left, Math.min(at.x, room.left + room.w - size.w)) : at.x;
  const y = room ? Math.max(room.top, Math.min(at.y, room.top + room.h - size.h)) : at.y;
  return { ref, style: { left: x, top: y } as CSSProperties, maxWidth: room ? Math.max(120, room.w) : undefined };
}

/** What is pressed in here is not a click on the app under it. */
const apart = {
  onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onPointerUp: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onPointerMove: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onDoubleClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onContextMenu: (e: { stopPropagation(): void }) => e.stopPropagation(),
};

function Reason({ over, scale, frame, close, children }: { over: Rect; scale: number; frame?: LabelFrame; close(): void; children: ReactNode }) {
  const { ref, style, maxWidth } = usePlace({ ...over, y: over.y + over.h + 8 / scale }, scale, frame, "");
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    return () => void setTimeout(backToCanvas);
  }, [ref]);
  return (
    <div
      ref={ref}
      {...apart}
      role="group"
      aria-label="Why this text can't be typed over"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        close();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && document.hasFocus()) close();
      }}
      className="absolute z-30 w-max max-w-[300px] cursor-default rounded-md border border-border-strong bg-panel px-3 py-2 text-foreground shadow-popover select-text"
      style={{ ...style, maxWidth: Math.min(300, maxWidth ?? 300) }}
    >
      {children}
    </div>
  );
}

function Field({ record, property, scope, over, scale, frame, close }: {
  record: WidgetRecord;
  property: SourceProperty;
  scope: DraftScope;
  over: Rect;
  scale: number;
  frame?: LabelFrame;
  close(): void;
}) {
  const live = property.text ?? "";
  const name = wordsName(record);
  const painted = useEditor((s) => s.selection?.text);
  const busy = useEditor((s) => s.busy);
  const preview = useEditor((s) => !!s.preview);
  const shared = sharedCount(record);
  const [value, setValue] = useDraft("content", readingOf(property), () => live);
  const typed = value !== live;
  const problem = typed ? textProblem(value) : undefined;
  const changed = typed && !problem;
  const keys = useValueField({ changed: typed, problem, restore: () => setValue(live), multiline: true });
  const field = useRef<HTMLTextAreaElement>(null);
  const sent = useRef(false);

  // The same pending change as the panel's own field, which does this too while it is there.
  const key = scope.owner.key;
  useEffect(() => {
    if (changed) setItem(key, { id: "content", label: name, operation: { type: "setText", widgetId: record.runtimeId, value } });
    else removeItem(key, "content");
  }, [key, changed, value, name, record.runtimeId]);
  useEffect(
    () => () => {
      if (!document.getElementById(textContentFieldId)) suspendItem(key, "content");
    },
    [key],
  );

  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
    return () => void setTimeout(backToCanvas);
  }, []);

  useEffect(() => {
    if (!sent.current || busy || preview) return;
    sent.current = false;
    // Written, or its code was discarded. A refused one stays, to be corrected.
    if (!typed) close();
  }, [busy, preview, typed, close]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const composing = e.nativeEvent.isComposing || e.keyCode === 229;
    const enter = e.key === "Enter" && !e.shiftKey;
    if (composing || (e.key !== "Escape" && !enter)) return keys.onKeyDown(e);
    if (busy) return e.preventDefault();
    keys.onKeyDown(e);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (!typed && !preview) {
      if (!e.repeat) close();
    } else if (!e.repeat) sent.current = true;
  };

  const font = Math.max(READABLE_PX, Math.min(LARGEST_PX, (painted?.fontSize ?? 14) * scale));
  const { ref, style, maxWidth } = usePlace(over, scale, frame, `${value}|${problem ?? ""}`);
  const type: CSSProperties = {
    fontSize: font,
    lineHeight: 1.3,
    fontWeight: painted?.fontWeight?.replace(/^w/, "") as CSSProperties["fontWeight"],
    textAlign: painted?.textAlign === "center" ? "center" : painted?.textAlign === "right" || painted?.textAlign === "end" ? "right" : undefined,
  };
  return (
    <div ref={ref} {...apart} data-testid="text-on-canvas" className="absolute z-30 w-max cursor-default" style={{ ...style, maxWidth }}>
      <div className="grid rounded-sm bg-input" style={{ minWidth: Math.min(Math.max(120, over.w * scale + 10), maxWidth ?? Number.POSITIVE_INFINITY) }}>
        {/* As big as the text: the field takes its size from it. */}
        <span aria-hidden className="invisible col-start-1 row-start-1 px-1 py-0.5 break-words whitespace-pre-wrap" style={{ ...type, border: "1px solid" }}>
          {`${value}\u200b`}
        </span>
        <textarea
          ref={field}
          {...problemProps(fieldId, problem)}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            keys.onBlur(e);
            // Only the window lost the focus, or the field is on its way out.
            if (!document.hasFocus() || busy) return;
            if (changed && !preview && !document.getElementById(textContentFieldId)) {
              useEditor.setState({ status: { tone: "info", text: "The new text is not written yet. It is kept in the Design panel: open it to apply or discard it." } });
            }
            close();
          }}
          aria-label={`${name} on the canvas`}
          rows={1}
          readOnly={busy}
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onPaste={(e) => pasteClean(e, value, setValue)}
          className="col-start-1 row-start-1 h-full w-full resize-none overflow-hidden rounded-sm border border-input-border bg-input px-1 py-0.5 text-input-foreground select-text"
          style={type}
        />
      </div>
      <div className="mt-1 w-max max-w-[260px] rounded-sm border border-border bg-panel px-1.5 py-0.5 text-[11px] text-muted-foreground shadow-popover">
        <FieldNote id={fieldId} text={problem} />
        {!problem && (shared ? `Changes all ${shared} copies. Enter shows the code first, Esc cancels.` : "Enter applies, Esc cancels. Shift+Enter makes a new line.")}
      </div>
    </div>
  );
}
