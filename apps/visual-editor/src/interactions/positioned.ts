import type { PositionedValues } from "../inspector/eligibility";

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * `setPosition` fields that grow a Positioned by [dw] / [dh] at its right /
 * bottom edge while its left / top edge stays where it is on screen. Never
 * adds a third argument to an axis:
 *
 * - left set: change width if it is set (or if right is not), else move right.
 * - only right set: move right and set width (right + width = two).
 *
 * [size] is the laid-out size, used when the source has no width/height yet.
 * An axis with no offset at all is left alone (the caller hides its handle).
 */
export function positionedResize(
  from: PositionedValues,
  size: { w: number; h: number },
  dw: number | undefined,
  dh: number | undefined,
): PositionedValues {
  const out: PositionedValues = {};
  const axis = (lo: "left" | "top", hi: "right" | "bottom", ext: "width" | "height", current: number, d: number | undefined) => {
    if (!d) return;
    const grown = Math.max(0, r1((from[ext] ?? current) + d));
    if (from[lo] !== undefined) {
      if (from[ext] !== undefined || from[hi] === undefined) out[ext] = grown;
      else out[hi] = r1(from[hi] - d);
    } else if (from[hi] !== undefined) {
      out[hi] = r1(from[hi] - d);
      out[ext] = grown;
    }
  };
  axis("left", "right", "width", size.w, dw);
  axis("top", "bottom", "height", size.h, dh);
  return out;
}
