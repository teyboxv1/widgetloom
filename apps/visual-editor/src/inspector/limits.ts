/**
 * What a typed value may be: the limits of the operation it becomes, as
 * `guards.ts` in the protocol and `operations.dart` in the engine check them
 * (`limits.test.ts` holds them to the first). A field says these in words
 * before anything is sent.
 */
export interface Limit {
  /** Lowest value. */
  min?: number;
  /** Values have to be above this one. */
  above?: number;
  max: number;
  whole?: boolean;
}

const FAR = 100_000;
/** Sizes, spacing, radius, border width, blur. */
export const LENGTH: Limit = { min: 0, max: FAR };
/** Font size, line height, the size of a preview cell. */
export const POSITIVE: Limit = { above: 0, max: FAR };
/** Offsets, positions and the spread of a shadow, which can be negative. */
export const SIGNED: Limit = { min: -FAR, max: FAR };
/** Flex and the number of text lines. */
export const COUNT: Limit = { min: 1, max: 1000, whole: true };
export const TEXT_SCALE: Limit = { above: 0, max: 10 };
export const TEXT_LENGTH = 10_000;
export const NAME_LENGTH = 200;

const written = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const read = (text: string) => (written.test(text.trim()) ? Number(text) : Number.NaN);

/** Why [text] can't be written, in plain words, or undefined when it can. */
export function numberProblem(text: string, { min, above, max, whole }: Limit): string | undefined {
  if (/^\s*[+-]?\d*,\d+\s*$/.test(text)) return `Write decimals with a point, like ${text.trim().replace(",", ".")}.`;
  const n = read(text);
  const fits = Number.isFinite(n) && (!whole || Number.isInteger(n)) && n <= max && (min === undefined || n >= min) && (above === undefined || n > above);
  if (fits) return undefined;
  const what = whole ? "a whole number" : "a number";
  // The upper limit is far away for most values: named when it matters.
  const far = max >= FAR && !(n > max);
  if (above !== undefined) return `Use ${what} above ${above}${far ? "" : `, up to ${max}`}.`;
  if (min !== undefined && min < 0) return Number.isFinite(n) ? `Use ${what} from ${min} to ${max}.` : `Use ${what}.`;
  return `Use ${what} from ${min ?? 0}${far ? "" : ` to ${max}`}.`;
}

/** The number typed, or undefined while [text] is empty or breaks [limit]. */
export const num = (text: string, limit: Limit) => (numberProblem(text, limit) ? undefined : Number(text));

/**
 * A typed colour as it is sent: `#RRGGBB`, or `#AARRGGBB` in Dart's order.
 * The # can be left out and the case doesn't matter. Undefined when it is no
 * colour.
 */
export function colorValue(text: string): string | undefined {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text.trim());
  return m ? `#${m[1].toUpperCase()}` : undefined;
}

/** A colour with all eight digits, to compare or change: six digits are solid. */
export function argbOf(text: string): string | undefined {
  const v = colorValue(text);
  return v && (v.length === 7 ? `#FF${v.slice(1)}` : v);
}

/** The shortest way to write a colour: the first two digits only when it is not solid. */
export const shortColor = (text: string): string => argbOf(text)?.replace(/^#FF/, "#") ?? text;

/** For CSS, which has the two digits for how solid it is at the end. */
export function cssColor(text: string): string | undefined {
  const v = argbOf(text);
  return v && `#${v.slice(3)}${v.slice(1, 3)}`;
}

export const isHex = (s: string) => colorValue(s) !== undefined;

export const colorProblem = (text: string) =>
  isHex(text) ? undefined : "Use a colour like #C67C4E. With 8 digits, the first two say how solid it is.";

export const textProblem = (text: string) => (text.length > TEXT_LENGTH ? `Use at most ${TEXT_LENGTH} characters. This text has ${text.length}.` : undefined);
