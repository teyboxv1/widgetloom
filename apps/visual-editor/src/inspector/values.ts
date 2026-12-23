import {
  crossAxisAlignments,
  fontWeights,
  mainAxisAlignments,
  type AlignmentValue,
  type EdgeValues,
  type FontWeightName,
  type SourceProperty,
} from "@widgetloom/protocol";
import { parseColor, parseEdgeInsets, parseFontWeight, parseNumber } from "../liveValues";

/**
 * What the inspector can honestly say about a value it got from the running
 * app. These strings are Flutter's debug descriptions, not the source, so a
 * number here is the app's value. Anything this module cannot parse stays
 * non-editable: the engine refuses to overwrite expressions, variables and
 * theme values, and the inspector does not offer a control that would try.
 */
export type ValueKind = "literal" | "directional" | "expression" | "variable" | "theme" | "token" | "default" | "absent" | "unresolved" | "unsupported" | "pending";

export interface Classified {
  kind: ValueKind;
  /** The running app is using the constructor's default (nothing written for it). */
  isDefault: boolean;
  note: string;
  /** Present when the text is a form a typed operation can edit. */
  editable: boolean;
  /** The engine classified this from the AST. A runtime-only reading leaves this unset. */
  proven?: boolean;
}

const themePattern = /Theme\.of|ThemeData|ColorScheme|MediaQuery/;

export interface SpacingValue {
  edges: EdgeValues;
  /** `EdgeInsetsDirectional`: [edges.left] is start and [edges.right] is end, matching the engine. */
  directional: boolean;
}

const numRe = "-?\\d+(?:\\.\\d+)?";

function namedNumbers(body: string): Record<string, number> | undefined {
  const found: Record<string, number> = {};
  const re = new RegExp(`([A-Za-z]+): (${numRe})`, "g");
  let rest = body;
  for (const m of body.matchAll(re)) {
    found[m[1]] = Number(m[2]);
    rest = rest.replace(m[0], "");
  }
  if (/[A-Za-z]/.test(rest)) return undefined;
  return found;
}

function positional(body: string): number[] | undefined {
  if (body.trim() === "") return [];
  const parts = body.split(",").map((p) => p.trim());
  if (parts.some((p) => !new RegExp(`^${numRe}$`).test(p))) return undefined;
  return parts.map(Number);
}

/**
 * An `EdgeInsets` / `EdgeInsetsDirectional` literal, or undefined when the
 * text is not one. Directional values are never relabeled as physical
 * left/right: `left` in the result is the start argument.
 */
export function parseSpacing(text: string | undefined): SpacingValue | undefined {
  if (!text) return undefined;
  const m = /^(EdgeInsetsDirectional|EdgeInsets)(?:\.(all|symmetric|only|fromLTRB|fromSTEB|zero))?\((.*)\)$/.exec(text)
    ?? /^(EdgeInsetsDirectional|EdgeInsets)\.(zero)$/.exec(text);
  if (!m) return undefined;
  const directional = m[1] === "EdgeInsetsDirectional";
  const ctor = m[2] ?? "positional";
  const body = m[3] ?? "";
  const edges = (left: number, top: number, right: number, bottom: number): SpacingValue => ({
    directional,
    edges: { left, top, right, bottom },
  });
  if (ctor === "zero") return body === "" || m[2] === "zero" ? edges(0, 0, 0, 0) : undefined;
  if (ctor === "all") {
    const n = positional(body);
    return n?.length === 1 ? edges(n[0], n[0], n[0], n[0]) : undefined;
  }
  if (ctor === "positional" || ctor === "fromLTRB" || ctor === "fromSTEB") {
    const n = positional(body);
    return n?.length === 4 ? edges(n[0], n[1], n[2], n[3]) : undefined;
  }
  const named = namedNumbers(body);
  if (!named) return undefined;
  if (ctor === "symmetric") {
    const h = named.horizontal ?? 0;
    const v = named.vertical ?? 0;
    if (named.horizontal === undefined && named.vertical === undefined) return undefined;
    return edges(h, v, h, v);
  }
  const start = directional ? named.start : named.left;
  const end = directional ? named.end : named.right;
  return edges(start ?? 0, named.top ?? 0, end ?? 0, named.bottom ?? 0);
}

const notes: Record<ValueKind, string> = {
  literal: "What the running app uses. The code has not been read yet.",
  directional: "Start and End follow the text direction. Here, left means start and right means end.",
  expression: "Worked out in the code. Change it there.",
  variable: "Comes from another place in the code. Change it there.",
  theme: "Follows the app theme or the screen size. Change it in the code.",
  token: "One of your app's shared colours. Pick another one, or change it for the whole app.",
  default: "Not set, so Flutter's own value is used. Set one to change it.",
  absent: "Not set.",
  unresolved: "Dart could not read this value. Check the code for errors.",
  unsupported: "Written in a way that can't be changed here. Change it in the code.",
  pending: "The code is being read. Wait a moment.",
};

/** A value the app uses that is not written on the widget, as the fields show it: "14 (default)". */
export const inherited = (value: string | number | undefined): string | undefined => (value === undefined || value === "" ? undefined : `${value} (default)`);

/** A read-only value: what the app uses, then the code it comes from. */
export const withCode = (value: string | number | undefined, code: string | undefined) => (value === undefined || !code ? code : `${value} · ${code}`);

/** A number as the fields write it: at most two decimals. */
export const short = (n: number) => String(Math.round(n * 100) / 100);

/** The engine's classification. A literal here was proven from the AST. */
export function fromSource(property: SourceProperty): Classified {
  const directional = property.state === "literal" && property.directional === true;
  const kind: ValueKind = directional ? "directional" : property.state;
  const editable = !!property.editableBy && (property.state === "literal" || property.state === "absent" || property.state === "default" || property.state === "token");
  return {
    kind,
    isDefault: property.state === "default",
    note: property.reason ?? notes[kind],
    editable,
    proven: true,
  };
}

/** Classifies one inspector property description. Unparseable text is never editable. */
export function classifyProperty(name: string, text: string | undefined, isDefault = false): Classified {
  if (!text || text === "null") return { kind: "absent", isDefault: false, note: notes.absent, editable: false };
  if (themePattern.test(text)) return { kind: "theme", isDefault, note: notes.theme, editable: false };
  const editable = canEdit(name, text);
  if (!editable) return { kind: "expression", isDefault, note: notes.expression, editable: false };
  if (isDefault) return { kind: "default", isDefault: true, note: notes.default, editable: true };
  if (name === "padding" && parseSpacing(text)?.directional) return { kind: "directional", isDefault: false, note: notes.directional, editable: true };
  return { kind: "literal", isDefault: false, note: notes.literal, editable: true };
}

function canEdit(name: string, text: string): boolean {
  switch (name) {
    case "padding":
      return !!parseSpacing(text);
    case "width":
    case "height":
    case "left":
    case "top":
    case "right":
    case "bottom":
    case "size":
      return parseNumber(text) !== undefined;
    case "weight":
      return parseFontWeight(text) !== undefined;
    case "color":
    case "backgroundColor":
    case "foregroundColor":
      return parseColor(text) !== undefined;
    case "mainAxisAlignment":
      return (mainAxisAlignments as readonly string[]).includes(text.split(".").pop() ?? "");
    case "crossAxisAlignment":
      return (crossAxisAlignments as readonly string[]).includes(text.split(".").pop() ?? "");
    default:
      return false;
  }
}

export const alignmentName = (text: string | undefined): AlignmentValue | undefined => {
  const name = text?.split(".").pop() as AlignmentValue | undefined;
  return name && ((mainAxisAlignments as readonly string[]).includes(name) || (crossAxisAlignments as readonly string[]).includes(name)) ? name : undefined;
};

export const fontWeightName = (text: string | undefined): FontWeightName | undefined => {
  const w = parseFontWeight(text);
  return w && fontWeights.includes(w) ? w : undefined;
};

/** The four-number form the overlay already understands. Spacing display uses [parseSpacing]. */
export const edgesOf = (text: string | undefined): EdgeValues | undefined => parseEdgeInsets(text);
