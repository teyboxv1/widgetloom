import type { EdgeValues } from "@widgetloom/protocol";
import type { Side } from "./machine";

/** Effective text direction of one widget, from its nearest Directionality. */
export type RuntimeDirection = "ltr" | "rtl" | "unavailable";

/**
 * Protocol field a physical canvas edge edits.
 * For `EdgeInsetsDirectional`, `left` is start and `right` is end.
 * Physical `EdgeInsets` ignores [direction].
 * Returns undefined when a directional value has no trustworthy direction.
 */
export function logicalEdge(physical: Side, directional: boolean, direction: RuntimeDirection | undefined): Side | undefined {
  if (physical === "top" || physical === "bottom") return physical;
  if (!directional) return physical;
  if (direction !== "ltr" && direction !== "rtl") return undefined;
  if (direction === "ltr") return physical;
  return physical === "left" ? "right" : "left";
}

/** Protocol edges drawn on the physical box. RTL swaps start and end. */
export function physicalEdges(protocol: EdgeValues, directional: boolean, direction: RuntimeDirection | undefined): EdgeValues {
  if (!directional || direction !== "rtl") return protocol;
  return { left: protocol.right, top: protocol.top, right: protocol.left, bottom: protocol.bottom };
}

export function edgeLabel(physical: Side, directional: boolean, direction: RuntimeDirection | undefined): string {
  if (physical === "top") return "Top";
  if (physical === "bottom") return "Bottom";
  const logical = logicalEdge(physical, directional, direction);
  if (!directional || logical === undefined) return physical === "left" ? "Left" : "Right";
  return logical === "left" ? "Start" : "End";
}

const opposite = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * [signed] is the physical-edge delta in logical pixels (left/top positive inward).
 * It is applied to [logical], the protocol field that edge owns.
 */
export function applyPaddingDrag(
  from: EdgeValues,
  logical: Side,
  signed: number,
  limit: number,
  mods: { shiftKey: boolean; altKey: boolean },
): EdgeValues {
  const v = clamp(Math.round(from[logical] + signed), 0, limit);
  if (mods.shiftKey) return { left: v, top: v, right: v, bottom: v };
  const value = { ...from, [logical]: v };
  if (mods.altKey) value[opposite[logical]] = v;
  return value;
}
