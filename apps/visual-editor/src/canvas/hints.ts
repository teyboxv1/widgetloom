import type { WidgetRecord } from "@widgetloom/protocol";
import type { Tool } from "../state/view";

export interface HintInput {
  tool: Tool;
  /** Space is held for a temporary pan. */
  spacePan: boolean;
  hasWidgets: boolean;
  selected?: Pick<WidgetRecord, "widgetType" | "editable" | "editKind" | "repeatCount" | "unsupportedReason">;
  /** How many are selected, when more than one. */
  several?: number;
  /** Part of the selection is cut off (scrolled or clipped inside the app). */
  clipped: boolean;
  /** The selection can be changed by dragging on the canvas right now. */
  hasHandles: boolean;
  /** It has drag handles that are not shown, because they would cover it at this zoom. */
  tooSmall?: boolean;
}

export interface Hint {
  text: string;
  tone: "muted" | "warning";
}

/** The one line of guidance shown above the canvas for the current tool and selection. */
export function canvasHint(i: HintInput): Hint | undefined {
  const muted = (text: string): Hint => ({ text, tone: "muted" });
  if (i.tool === "interact") return muted("Tap to use your app. Press V to edit.");
  if (i.tool === "pan" || i.spacePan) return muted("Drag to pan · Ctrl+wheel to zoom · V to select");
  if (!i.hasWidgets) return undefined;
  if (i.several) return muted(`${i.several} widgets selected · Delete removes them · right-click to wrap them`);
  const s = i.selected;
  if (!s) return muted("Click a widget to select it · wheel pans, Ctrl+wheel zooms");
  switch (s.editKind) {
    case "repeated":
      return muted(`One place in the code builds these ${s.repeatCount ?? "several"} ${s.widgetType} widgets · an edit changes all of them and shows its code first${i.tooSmall ? " · Shift+2 zooms in for drag handles" : ""}`);
    case "custom":
      return muted(`${s.widgetType} is your own widget. Choose Edit ${s.widgetType} to see its previews, or change it in its code.`);
    case "unsupported":
      return muted(s.unsupportedReason ?? `This ${s.widgetType} can't be changed here. Change it in the code.`);
  }
  if (i.clipped) return { text: "Part of this widget is cut off · scroll it fully into view in the app to use the handles", tone: "warning" };
  if (i.tooSmall) return muted(`This ${s.widgetType} is too small here for drag handles · Shift+2 zooms to it`);
  // An editable selection needs no extra line; the inspector is where that guidance lives.
  return undefined;
}
