import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { numberProblem, type Limit } from "./limits";
import { FieldNote, problemProps, useValueField } from "./valueField";
import type { Classified } from "./values";

const kindLabel: Record<Classified["kind"], string> = {
  literal: "app",
  directional: "start/end",
  expression: "from code",
  variable: "from code",
  theme: "theme",
  token: "shared",
  default: "default",
  absent: "not set",
  unresolved: "not known",
  unsupported: "from code",
  pending: "checking",
};

/** Small provenance mark. The tooltip says what the inspector actually knows. */
export function ValueBadge({ value }: { value: Classified }) {
  // A proven literal is just an editable field: no badge. Badges mark what is not plainly yours to edit.
  if (value.kind === "literal" && value.proven) return null;
  return (
    <span
      title={value.note}
      className={cn(
        "shrink-0 rounded px-1.5 font-mono text-[10px] leading-4",
        value.kind === "expression" || value.kind === "variable" || value.kind === "theme" || value.kind === "unsupported"
          ? "bg-accent text-warning"
          : "bg-accent text-muted-foreground",
      )}
    >
      {value.kind === "literal" && value.proven ? "literal" : kindLabel[value.kind]}
    </span>
  );
}

/** A value that must not look like an input. */
export function ReadOnlyValue({ label, text, value }: { label: string; text?: string; value: Classified }) {
  return (
    <div className="flex min-h-7 min-w-0 items-center gap-2 text-[13px]">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground" title={value.note}>
        {text && text !== "null" ? text : "—"}
      </span>
      <ValueBadge value={value} />
    </div>
  );
}

function decimalsOf(text: string): number {
  const d = text.split(".")[1];
  return d ? Math.min(d.length, 3) : 0;
}

/** What is wrong with a number typed over [live], the source's own text. */
export const typedProblem = (value: string, live: string, limit: Limit) => (value === live ? undefined : numberProblem(value, limit));

/**
 * Compact number. Drag the caption or press ArrowUp/ArrowDown to change it:
 * only the draft changes. Enter applies, Esc goes back to the source's value.
 */
export function NumberField({
  id,
  label,
  value,
  onChange,
  live,
  onRestore,
  limit,
  required,
  optional,
  hold,
  noteBelow,
  placeholder,
  disabled,
  ariaLabel,
  compact,
  caption,
  suffix,
  from,
}: {
  id: string;
  label: string;
  value: string;
  onChange(next: string): void;
  /** What the field shows when nothing is typed: the source's value. */
  live: string;
  /** Goes back to the source, when that takes more than showing [live] again. */
  onRestore?(): void;
  /** What can be written. */
  limit: Limit;
  /** A value is needed even where the source has none (after choosing "Fixed"). */
  required?: boolean;
  /** Empty takes the value out of the source. */
  optional?: boolean;
  /** Another field has to be filled in first; the caller says which. */
  hold?: boolean;
  /** The caller shows what is wrong, where there is room for it: a [FieldNote] with this [id]. */
  noteBelow?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** Accessible name when the visible [label] alone is ambiguous (e.g. "All" in a box model ring). */
  ariaLabel?: string;
  /** Input only, no scrub caption: for values placed around a box model ring. */
  compact?: boolean;
  /** Replaces the visible caption (still the scrub handle), e.g. an icon; [label] stays the name. */
  caption?: ReactNode;
  /** Unit or hint drawn inside the input, at the right. */
  suffix?: string;
  /** Where the arrow keys and dragging start while the field is empty: the inherited value its placeholder shows. */
  from?: number;
}) {
  const name = ariaLabel ?? label;
  const drag = useRef<{ x: number; v: number; step: number } | undefined>(undefined);
  const current = value.trim() === "" ? (from ?? Number.NaN) : Number(value);
  const problem = disabled || (optional && value.trim() === "") ? undefined : required ? numberProblem(value, limit) : typedProblem(value, live, limit);
  const changed = !disabled && (value !== live || !!required);
  const keys = useValueField({
    changed,
    problem,
    hold,
    same: changed && !required && !problem && live !== "" && value.trim() !== "" && Number(value) === Number(live),
    restore: onRestore ?? (() => onChange(live)),
  });

  const write = (n: number) => {
    if (limit.above !== undefined && n <= limit.above) return;
    const clamped = Math.min(limit.max, Math.max(limit.min ?? -Infinity, n));
    const step = drag.current?.step ?? (Number.isInteger(clamped) ? 0 : 1);
    onChange(step === 0 ? String(Math.round(clamped)) : clamped.toFixed(Math.min(step, 3)).replace(/0+$/, "").replace(/\.$/, ""));
  };

  const scrub = (e: ReactPointerEvent) => {
    if (disabled) return;
    const n = current;
    if (!Number.isFinite(n)) return;
    e.preventDefault();
    drag.current = { x: e.clientX, v: n, step: decimalsOf(String(n)) || 0 };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom and replayed events have no pointer capture; the move events still arrive.
    }
  };

  const input = (
    <input
      id={id}
      aria-label={name}
      title={compact ? name : undefined}
      inputMode="decimal"
      disabled={disabled}
      {...problemProps(id, problem)}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={keys.onBlur}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return keys.onKeyDown(e);
        const n = value.trim() === "" ? (from ?? 0) : Number(value);
        if (!Number.isFinite(n)) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        write(n + (e.key === "ArrowUp" ? step : -step));
      }}
      className={cn(
        "h-7 min-w-0 rounded-md border border-input-border bg-input px-2 text-[13px] text-input-foreground tabular-nums outline-none placeholder:text-faint hover:border-border-strong focus:border-ring disabled:opacity-50",
        compact ? "w-12 text-center" : "w-full",
        suffix && "pr-6",
        problem && "border-destructive",
      )}
    />
  );
  if (compact) return input;

  const row = (
    <div className="flex min-w-0 items-center gap-2">
      <span
        title={disabled ? undefined : `Drag to change ${name.toLowerCase()}`}
        className={cn(
          "shrink-0 text-[13px] text-muted-foreground select-none",
          caption === undefined ? "w-16" : "flex w-5 justify-center",
          !disabled && Number.isFinite(current) && "cursor-ew-resize touch-none hover:text-foreground",
        )}
        onPointerDown={scrub}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          write(d.v + (e.clientX - d.x) / 2);
        }}
        onPointerUp={() => (drag.current = undefined)}
        onLostPointerCapture={() => (drag.current = undefined)}
      >
        {caption ?? label}
      </span>
      {suffix ? (
        <span className="relative min-w-0 flex-1">
          {input}
          <span aria-hidden className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-muted-foreground">{suffix}</span>
        </span>
      ) : (
        input
      )}
    </div>
  );
  if (noteBelow) return row;
  return (
    <div className="min-w-0 space-y-1">
      {row}
      <FieldNote id={id} text={problem} />
    </div>
  );
}
