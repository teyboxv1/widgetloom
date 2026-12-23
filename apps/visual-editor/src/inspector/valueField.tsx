import { useContext, useEffect, useRef, type FocusEvent, type KeyboardEvent } from "react";
import { useEditor } from "../store";
import { enterApplies } from "./applyDrafts";
import { DraftContext } from "./pending";

let pointerDown = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerDown = true), true);
  for (const up of ["pointerup", "pointercancel"]) window.addEventListener(up, () => (pointerDown = false), true);
}

/** Enter that ends an IME composition belongs to the IME. */
const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

interface Rules {
  /** The field shows something else than the source. */
  changed: boolean;
  /** Why what is typed can't be written. */
  problem?: string;
  /** The value is fine but can't go out yet; the reason is shown by the caller. */
  hold?: boolean;
  /** Typed differently, but the same value as in the source: "20.0" for 20. */
  same?: boolean;
  /** Back to the value in the source. */
  restore(): void;
  /** Shift+Enter makes a new line. */
  multiline?: boolean;
}

/**
 * The one rule for every typed value of the panel (UX-008, UX-026): Enter
 * applies, Esc puts the source's value back, and leaving the field keeps a
 * value that can be written as pending and puts the source's value back
 * for one that can't.
 */
export function useValueField(rules: Rules) {
  const scope = useContext(DraftContext);
  const latest = useRef(rules);
  latest.current = rules;
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      // Selecting another widget leaves the field too.
      if (latest.current.problem) latest.current.restore();
    };
  }, []);

  const onBlur = (e: FocusEvent<HTMLElement>) => {
    const field = e.currentTarget;
    const leave = () => {
      // Still the field with focus: only the window lost it.
      if (gone.current || document.activeElement === field) return;
      if (latest.current.problem || latest.current.same) latest.current.restore();
    };
    // The message under the field goes away with the value. Not between press and release, or a click below it would miss.
    if (pointerDown) window.addEventListener("pointerup", () => setTimeout(leave), { once: true, capture: true });
    else leave();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (composing(e)) return;
    const { busy, preview, dismissPreview } = useEditor.getState();
    if (e.key === "Escape") {
      if (busy || (!preview && !rules.changed)) return;
      e.preventDefault();
      if (preview) dismissPreview();
      else rules.restore();
      return;
    }
    if (e.key !== "Enter" || (e.shiftKey && rules.multiline)) return;
    // Always: a line break must never reach the text by itself.
    e.preventDefault();
    // Held down, it would apply the code it has only just asked to see.
    if (e.repeat || e.shiftKey) return;
    if (!preview) {
      if (rules.problem || rules.hold) return;
      if (rules.same) rules.restore();
    }
    enterApplies(scope);
  };

  return { onBlur, onKeyDown };
}

/** For a name typed in a form that sends itself on Enter: while its code is under review, Enter applies that and Esc discards it. */
export function reviewKeys(e: KeyboardEvent<HTMLElement>): void {
  if (composing(e)) return;
  const { busy, preview, applyPreview, dismissPreview } = useEditor.getState();
  if (e.key === "Enter" && (preview || busy || e.repeat)) {
    e.preventDefault();
    if (!e.repeat) applyPreview();
  } else if (e.key === "Escape" && preview) {
    e.preventDefault();
    dismissPreview();
  }
}

/** The reason under a field, linked with [problemProps]. */
export function FieldNote({ id, text, className = "" }: { id: string; text: string | undefined; className?: string }) {
  if (!text) return null;
  return (
    <p id={`${id}-problem`} aria-live="polite" className={`text-[11px] leading-snug text-destructive ${className}`}>
      {text}
    </p>
  );
}

export const problemProps = (id: string, problem: string | undefined) => ({
  "aria-invalid": problem ? true : undefined,
  "aria-describedby": problem ? `${id}-problem` : undefined,
});
