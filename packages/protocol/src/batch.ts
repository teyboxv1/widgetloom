/**
 * Text logic of batched edits and of following widgets through source changes:
 * pure functions on strings and offsets, shared by the extension host and tests.
 *
 * A batch is computed one operation at a time, each against the text the
 * earlier ones left, then written as one edit of the original text.
 */
import type { SourceEdit } from "./model";

export interface SourcePosition {
  /** 1-based, like Flutter's creation locations. */
  line: number;
  column: number;
}

const sorted = (edits: readonly SourceEdit[]) => [...edits].sort((a, b) => a.offset - b.offset);

/** [edits] (offsets into [text]) applied to [text]. */
export function applyTextEdits(text: string, edits: readonly SourceEdit[]): string {
  let out = "";
  let at = 0;
  for (const e of sorted(edits)) {
    if (e.offset < at || e.offset + e.length > text.length) throw new Error("overlapping or out-of-range edits");
    out += text.slice(at, e.offset) + e.replacement;
    at = e.offset + e.length;
  }
  return out + text.slice(at);
}

/** Offset of [position] in [text], or undefined when the line does not exist. */
export function offsetAt(text: string, { line, column }: SourcePosition): number | undefined {
  let start = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf("\n", start);
    if (nl < 0) return undefined;
    start = nl + 1;
  }
  const offset = start + column - 1;
  return offset <= text.length ? offset : undefined;
}

export function positionAt(text: string, offset: number): SourcePosition {
  const before = text.slice(0, offset);
  const start = before.lastIndexOf("\n") + 1;
  return { line: before.split("\n").length, column: offset - start + 1 };
}

/**
 * [steps] in order (each step's offsets refer to the text the previous one
 * left) as edits of [before]. Text no step touched is not part of any edit.
 */
export function composeEdits(before: string, steps: readonly (readonly SourceEdit[])[]): SourceEdit[] {
  type Piece = { from: number; to: number } | { text: string };
  const size = (p: Piece) => ("text" in p ? p.text.length : p.to - p.from);
  const cut = (p: Piece, a: number, b: number): Piece => ("text" in p ? { text: p.text.slice(a, b) } : { from: p.from + a, to: p.from + b });
  let pieces: Piece[] = [{ from: 0, to: before.length }];
  for (const step of steps) {
    // From the end, so earlier offsets of the same step stay valid.
    for (const e of sorted(step).reverse()) {
      const next: Piece[] = [];
      let at = 0;
      let placed = false;
      const place = () => {
        if (!placed && e.replacement) next.push({ text: e.replacement });
        placed = true;
      };
      for (const p of pieces) {
        const n = size(p);
        const start = Math.max(0, Math.min(n, e.offset - at));
        const end = Math.max(0, Math.min(n, e.offset + e.length - at));
        if (start > 0) next.push(cut(p, 0, start));
        if (e.offset < at + n) place();
        if (end < n) next.push(cut(p, end, n));
        at += n;
      }
      place();
      pieces = next;
    }
  }
  const out: SourceEdit[] = [];
  let at = 0;
  let text = "";
  const flush = (to: number) => {
    if (before.slice(at, to) !== text) out.push({ offset: at, length: to - at, replacement: text });
    text = "";
  };
  for (const p of pieces) {
    if ("text" in p) text += p.text;
    else if (p.to > p.from) {
      flush(p.from);
      at = p.to;
    }
  }
  flush(before.length);
  return out;
}

/** The constructor name written at [offset], without `const` / `new`. */
const nameAt = (text: string, offset: number) => /^(?:(?:const|new)\s+)?([A-Za-z_$][\w$.]*)/.exec(text.slice(offset, offset + 300))?.[1];

/**
 * [text] without what formatting changes (white space, and a trailing comma
 * before a closing bracket), and where each remaining character was.
 */
function squash(text: string): { text: string; at: number[] } {
  let out = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (/\s/.test(c)) continue;
    if (")]}".includes(c) && out.endsWith(",")) {
      out = out.slice(0, -1);
      at.pop();
    }
    out += c;
    at.push(i);
  }
  return { text: out, at };
}

function occurrences(haystack: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) out.push(i);
  return out;
}

/** End of the constructor call at [offset], skipping brackets inside strings; undefined when it isn't closed. */
function callEnd(text: string, offset: number): number | undefined {
  let depth = 0;
  let quote = "";
  for (let i = offset; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === "'" || c === '"') quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth <= 0) return depth === 0 ? i + 1 : undefined;
  }
  return undefined;
}

/**
 * Where the constructor call at [offset] of [before] is after [edits], or
 * undefined when that can't be told for certain: it was removed, rewritten,
 * or the same text now appears twice. Wrapping, unwrapping, moving and
 * reindenting keep a widget's code, so it is found inside the new text.
 */
export function mapOffset(before: string, edits: readonly SourceEdit[], offset: number): number | undefined {
  const ordered = sorted(edits);
  const after = applyTextEdits(before, ordered);
  const shiftBefore = (at: number) => ordered.reduce((n, e) => (e.offset < at ? n + e.replacement.length - e.length : n), 0);
  const same = (to: number | undefined) => (to !== undefined && nameAt(before, offset) !== undefined && nameAt(before, offset) === nameAt(after, to) ? to : undefined);

  const cover = ordered.find((e) => e.offset <= offset && offset < e.offset + e.length);
  if (!cover) {
    return same(offset + ordered.reduce((n, e) => (e.offset + e.length <= offset ? n + e.replacement.length - e.length : n), 0));
  }
  const old = before.slice(cover.offset, cover.offset + cover.length);
  const inner = offset - cover.offset;
  // `const ` dropped in front of the name.
  if (inner === 0 && /^(const|new)\s+$/.test(old)) return same(cover.offset + shiftBefore(cover.offset));

  const o = squash(old);
  // The comma that separated it from its neighbours belongs to the list, not to the widget.
  if (o.text.endsWith(",")) (o.text = o.text.slice(0, -1)), o.at.pop();
  if (o.text.startsWith(",")) (o.text = o.text.slice(1)), o.at.shift();
  const index = o.at.indexOf(inner);
  if (index < 0) return undefined;
  const found: number[] = [];
  for (const e of ordered) {
    const r = squash(e.replacement);
    const base = e.offset + shiftBefore(e.offset);
    for (const i of occurrences(r.text, o.text)) found.push(base + r.at[i + index]);
    if (e === cover && r.text !== o.text && r.text.length < o.text.length) {
      const hits = occurrences(o.text, r.text);
      if (hits.length === 1 && index >= hits[0] && index < hits[0] + r.text.length) found.push(base + r.at[index - hits[0]]);
    }
  }
  if (found.length === 0) {
    // The code around it was rearranged: look for the call itself, if it is the only one like it.
    const end = callEnd(before, offset);
    const call = end !== undefined && end <= cover.offset + cover.length ? squash(before.slice(offset, end)).text : "";
    if (occurrences(o.text, call).length === 1) {
      for (const e of ordered) {
        const r = squash(e.replacement);
        for (const i of occurrences(r.text, call)) found.push(e.offset + shiftBefore(e.offset) + r.at[i]);
      }
    }
  }
  return found.length === 1 ? same(found[0]) : undefined;
}

/** The lines of [s]; a line break at the end does not start another line. */
function splitLines(s: string): string[] {
  const lines = s.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Lines that differ between two texts, at one place (0-based). */
interface LineChange {
  start: number;
  removed: string[];
  newStart: number;
  added: string[];
}

/** Above this many changed lines, the texts are shown as replaced as a whole. */
const MAX_CHANGES = 1000;

/**
 * The shortest set of removed and added lines that turns [a] into [b] (Myers).
 * The twin of `lineChanges` in packages/dart-code-engine/lib/src/diff/unified_diff.dart:
 * both are tested against that package's test/fixtures/line_diffs.json.
 */
function lineChanges(a: readonly string[], b: readonly string[]): LineChange[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (n === 0 && m === 0) return [];

  // reach[k]: how far into [a] the best path on diagonal k (a - b) gets.
  const reach = new Map<number, number>([[1, 0]]);
  const steps: Map<number, number>[] = [];
  const goesDown = (v: Map<number, number>, k: number, d: number) => k === -d || (k !== d && v.get(k - 1)! < v.get(k + 1)!);
  let found = false;
  for (let d = 0; d <= n + m && d <= MAX_CHANGES && !found; d++) {
    steps.push(new Map(reach));
    for (let k = -d; k <= d; k += 2) {
      let x = goesDown(reach, k, d) ? reach.get(k + 1)! : reach.get(k - 1)! + 1;
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x++;
      reach.set(k, x);
      if (x >= n && x - k >= m) {
        found = true;
        break;
      }
    }
  }
  if (!found) return [{ start, removed: a.slice(start, endA), newStart: start, added: b.slice(start, endB) }];

  // Back from the end: which lines of each side are not in the other.
  const goneA = new Set<number>();
  const newB = new Set<number>();
  let x = n;
  let y = m;
  for (let d = steps.length - 1; d > 0; d--) {
    const k = x - y;
    const down = goesDown(steps[d], k, d);
    const from = down ? k + 1 : k - 1;
    x = steps[d].get(from)!;
    y = x - from;
    if (down) newB.add(y);
    else goneA.add(x);
  }

  const out: LineChange[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (!goneA.has(i) && !newB.has(j)) {
      i++;
      j++;
      continue;
    }
    const [i0, j0] = [i, j];
    while (goneA.has(i)) i++;
    while (newB.has(j)) j++;
    out.push({ start: start + i0, removed: a.slice(start + i0, start + i), newStart: start + j0, added: b.slice(start + j0, start + j) });
  }
  return out;
}

export interface LineDiff {
  diff: string;
  /** The diff's `-` and `+` lines, and both together. */
  removedLines: number;
  addedLines: number;
  changedLines: number;
}

/**
 * A unified diff of [edits] on [before], in the engine's format: nearby
 * changes share a hunk, so a batch reads as one diff of the file. The counts
 * are of the lines it shows.
 */
export function diffOfEdits(before: string, edits: readonly SourceEdit[], fileName: string, context = 1): LineDiff {
  const all = splitLines(before);
  const changes = lineChanges(all, splitLines(applyTextEdits(before, edits)));
  if (changes.length === 0) return { diff: "", removedLines: 0, addedLines: 0, changedLines: 0 };
  const hunks: LineChange[][] = [];
  for (const change of changes) {
    const previous = hunks.at(-1)?.at(-1);
    if (previous && change.start - (previous.start + previous.removed.length) <= 2 * context) hunks.at(-1)!.push(change);
    else hunks.push([change]);
  }
  const out = [`--- a/${fileName}`, `+++ b/${fileName}`];
  for (const hunk of hunks) {
    const top = Math.max(0, hunk[0].start - context);
    const lines: string[] = [];
    let at = top;
    let grown = 0;
    for (const { start, removed, added } of hunk) {
      lines.push(...all.slice(at, start).map((l) => ` ${l}`), ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`));
      at = start + removed.length;
      grown += added.length - removed.length;
    }
    const bottom = Math.min(all.length, at + context);
    lines.push(...all.slice(at, bottom).map((l) => ` ${l}`));
    const newTop = hunk[0].newStart - (hunk[0].start - top);
    const [oldSize, newSize] = [bottom - top, bottom - top + grown];
    // An empty side is numbered by the line before it.
    out.push(`@@ -${oldSize === 0 ? top : top + 1},${oldSize} +${newSize === 0 ? newTop : newTop + 1},${newSize} @@`, ...lines);
  }
  const removedLines = changes.reduce((n, c) => n + c.removed.length, 0);
  const addedLines = changes.reduce((n, c) => n + c.added.length, 0);
  return { diff: `${out.join("\n")}\n`, removedLines, addedLines, changedLines: removedLines + addedLines };
}
