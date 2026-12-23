import type React from "react";
import { cn } from "@/lib/utils";

/** Phase 7 S2 controls: slider, segmented choice, 3×3 alignment grid, linked/separate toggle. */

/** A range slider with its number beside it. [value] is the draft text, like NumberField. */
export function SliderNumber({
  id,
  label,
  value,
  onChange,
  min,
  max,
  step,
  format,
}: {
  id: string;
  label: string;
  value: number;
  onChange(next: number): void;
  min: number;
  max: number;
  step: number;
  /** Text after the slider, e.g. "50%". */
  format?: (n: number) => string;
}) {
  return (
    <div className="flex items-center gap-3 text-[13px]">
      <label htmlFor={id} className="w-16 shrink-0 text-muted-foreground">
        {label}
      </label>
      <input
        id={id}
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="fc-range min-w-0 flex-1"
        style={{ "--fc-fill": `${((value - min) / Math.max(1e-9, max - min)) * 100}%` } as React.CSSProperties}
      />
      <span className="flex h-7 w-[72px] shrink-0 items-center rounded-md border border-input-border bg-input px-2 text-[13px] tabular-nums">{format ? format(value) : value}</span>
    </div>
  );
}

/** Mutually exclusive buttons (Fixed / Hug / Fill). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  titles,
  labels,
  disabled,
}: {
  label: string;
  value: T | undefined;
  options: readonly T[];
  /** Options that can't be chosen, with the reason. */
  disabled?: Partial<Record<T, string>>;
  onChange(next: T): void;
  titles?: Partial<Record<T, string>>;
  /** Shown instead of the option value. */
  labels?: Partial<Record<T, string>>;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex h-7 shrink-0 rounded-md border border-input-border bg-input p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={value === o}
          title={disabled?.[o] ?? titles?.[o]}
          // Not `disabled`: the reason has to stay readable for the keyboard and on hover.
          aria-disabled={disabled?.[o] !== undefined || undefined}
          onClick={() => disabled?.[o] === undefined && onChange(o)}
          className={cn(
            "flex-1 cursor-pointer rounded-[5px] px-2.5 text-[12px] font-medium capitalize transition-colors",
            disabled?.[o] !== undefined && "cursor-not-allowed opacity-40",
            value === o ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export type GridPos = "start" | "center" | "end";
const positions: GridPos[] = ["start", "center", "end"];

/**
 * 3×3 grid for a Row or Column: the chosen cell is (main, cross) mapped to
 * columns and rows by the widget's direction. Values that a grid cell can't
 * show (spaceBetween, stretch, …) leave no cell lit.
 */
export function AlignGrid({
  horizontal,
  main,
  cross,
  onChange,
  label,
}: {
  /** True for a Row: main runs across columns. */
  horizontal: boolean;
  main: string | undefined;
  cross: string | undefined;
  onChange(main: GridPos, cross: GridPos): void;
  label: string;
}) {
  return (
    <div role="grid" aria-label={label} className="grid w-[84px] shrink-0 grid-cols-3 gap-0.5 rounded-md border border-input-border bg-input p-1">
      {positions.map((row) =>
        positions.map((col) => {
          const m = horizontal ? col : row;
          const c = horizontal ? row : col;
          const on = main === m && cross === c;
          return (
            <button
              key={`${row}-${col}`}
              type="button"
              role="gridcell"
              aria-label={`main ${m}, cross ${c}`}
              aria-selected={on}
              onClick={() => onChange(m, c)}
              className={cn("flex h-5 cursor-pointer items-center justify-center rounded hover:bg-accent", on && "bg-selected")}
            >
              <span className={cn("block rounded-full", on ? "size-2 bg-primary ring-2 ring-primary/30" : "size-1.5 bg-muted-foreground/60")} />
            </button>
          );
        }),
      )}
    </div>
  );
}

/** Linked (one value for all sides/corners) or separate. */
export function SidesToggle({ linked, onChange, what }: { linked: boolean; onChange(linked: boolean): void; what: string }) {
  return (
    <button
      type="button"
      aria-pressed={!linked}
      aria-label={linked ? `Set ${what} separately` : `Use one value for all ${what}`}
      title={linked ? `Set ${what} separately` : `One value for all ${what}`}
      onClick={() => onChange(!linked)}
      className={cn(
        "flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[14px] hover:bg-accent",
        linked ? "text-muted-foreground" : "bg-selected text-selected-foreground",
      )}
    >
      <span aria-hidden className={cn("codicon", linked ? "codicon-screen-full" : "codicon-screen-normal")} />
    </button>
  );
}
