import type { EdgeValues, InspectResult, RuntimeTextDirection, SourcePhase } from "@widgetloom/protocol";

export type SourceInfo = { runtimeId: string; seq: number } & InspectResult;

export interface CanvasPadding {
  edges: EdgeValues;
  directional: boolean;
}

function ready(phase: SourcePhase, info: SourceInfo | undefined, runtimeId: string | undefined): info is SourceInfo & { ok: true } {
  return phase === "resolved" && !!info && info.ok && info.runtimeId === runtimeId;
}

/**
 * Padding the canvas may drag, in protocol space (`left` is start when directional).
 * Hidden until inspection has resolved, and hidden for directional padding until
 * the widget's own text direction is known.
 */
export function canvasPadding(
  phase: SourcePhase,
  info: SourceInfo | undefined,
  runtimeId: string | undefined,
  direction: RuntimeTextDirection | undefined,
): CanvasPadding | "hide" {
  if (!ready(phase, info, runtimeId)) return "hide";
  if (info.unavailable.some((u) => u.operation === "setPadding")) return "hide";
  const padding = info.properties.find((p) => p.name === "padding");
  if (!padding || padding.state !== "literal" || !padding.edges || padding.editableBy !== "setPadding") return "hide";
  if (padding.directional && direction !== "ltr" && direction !== "rtl") return "hide";
  return { edges: padding.edges, directional: !!padding.directional };
}

/** False until inspection confirms every present anchor is an editable literal. */
export function canvasMove(phase: SourcePhase, info: SourceInfo | undefined, runtimeId: string | undefined): boolean {
  if (!ready(phase, info, runtimeId)) return false;
  if (info.unavailable.some((u) => u.operation === "setPosition")) return false;
  return ["left", "top", "right", "bottom"].every((name) => {
    const prop = info.properties.find((p) => p.name === name);
    if (!prop || !prop.present) return true;
    return prop.state === "literal" && prop.editableBy === "setPosition";
  });
}

/** Which axes the canvas may resize. */
export interface ResizeAxes {
  width: boolean;
  height: boolean;
}

const noResize: ResizeAxes = { width: false, height: false };

/**
 * Per axis: false until inspection confirms that dimension is absent (a drag
 * inserts it) or an editable literal. A `height: side` variable hides only the
 * height handle; width stays draggable. The corner needs both.
 */
/** The corner radius the canvas handle may drag, or undefined (hidden). Absent counts as 0 (square corners). */
export function canvasRadius(phase: SourcePhase, info: SourceInfo | undefined, runtimeId: string | undefined): number | undefined {
  if (!ready(phase, info, runtimeId)) return undefined;
  const prop = info.properties.find((p) => p.name === "radius");
  if (!prop || prop.editableBy !== "setRadius") return undefined;
  return prop.present ? prop.number : 0;
}

export function canvasResize(phase: SourcePhase, info: SourceInfo | undefined, runtimeId: string | undefined): ResizeAxes {
  if (!ready(phase, info, runtimeId)) return noResize;
  if (info.unavailable.some((u) => u.operation === "setSize" || u.operation === "setDimension")) return noResize;
  const axis = (name: "width" | "height") => {
    // The Expanded around it sets this size. Only a plain one is taken away by a drag.
    if (info.flex?.inside === "Expanded" && info.flex.axis === name && !info.flex.plain) return false;
    const prop = info.properties.find((p) => p.name === name);
    if (!prop || !prop.present) return true;
    return prop.state === "literal" && prop.editableBy === "setDimension";
  };
  return { width: axis("width"), height: axis("height") };
}

export type PositionedField = "left" | "top" | "right" | "bottom" | "width" | "height";
/** Source literals of a Positioned, by argument name. Absent arguments are missing. */
export type PositionedValues = Partial<Record<PositionedField, number>>;

const positionedAxes = [["left", "right", "width"], ["top", "bottom", "height"]] as const;

/**
 * Positioned resize, per axis. An axis can be resized when every argument on
 * it that is present is an editable literal, and at least one offset (left or
 * right, top or bottom) anchors it. Without an offset the box's place depends
 * on the Stack's alignment, so a size change would move it unpredictably.
 * [values] are the literals a resize starts from.
 */
export function canvasPositionedResize(
  phase: SourcePhase,
  info: SourceInfo | undefined,
  runtimeId: string | undefined,
): ResizeAxes & { values: PositionedValues } {
  const none = { ...noResize, values: {} };
  if (!ready(phase, info, runtimeId)) return none;
  if (info.unavailable.some((u) => u.operation === "setPosition")) return none;
  const values: PositionedValues = {};
  const bad = new Set<PositionedField>();
  for (const name of ["left", "top", "right", "bottom", "width", "height"] as const) {
    const prop = info.properties.find((p) => p.name === name);
    if (!prop || !prop.present) continue;
    if (prop.state === "literal" && prop.editableBy === "setPosition" && typeof prop.number === "number") values[name] = prop.number;
    else bad.add(name);
  }
  const axis = ([lo, hi, size]: (typeof positionedAxes)[number]) =>
    !bad.has(lo) && !bad.has(hi) && !bad.has(size) && (values[lo] !== undefined || values[hi] !== undefined);
  return { width: axis(positionedAxes[0]), height: axis(positionedAxes[1]), values };
}
