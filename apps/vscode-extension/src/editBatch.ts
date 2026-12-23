import * as path from "node:path";
import type * as vscode from "vscode";
import {
  applyTextEdits,
  composeEdits,
  mapOffset,
  offsetAt,
  positionAt,
  type EngineOperation,
  type ImplementedOperation,
  type SourceEdit,
  type SourcePosition,
  type TransformResult,
} from "@widgetloom/protocol";

/** Operations whose `selectAfter` is the widget they were asked about, not a new one. */
const keepsWidget: ReadonlySet<string> = new Set(["reorderChild", "moveWidget", "setVisible", "setOpacity", "setColor", "setBorder", "setShadow", "setDimension", "setSize"]);

interface Step {
  before: string;
  edits: readonly SourceEdit[];
  /** The engine's own answer for the widget the operation was about. */
  known?: { from: number; to: number };
}

/** One file while a batch is computed: its text after the operations so far. Nothing is written. */
export class BatchFile {
  readonly before: string;
  readonly version: number;
  text: string;
  /** The path as the engine reports it. */
  file: string;
  private readonly steps: Step[] = [];

  constructor(readonly document: vscode.TextDocument) {
    this.before = this.text = document.getText();
    this.version = document.version;
    this.file = document.uri.fsPath;
  }

  /** Where the constructor call at [at] of the original text is now. */
  locate(at: SourcePosition): SourcePosition | undefined {
    if (this.steps.length === 0) return at;
    let offset = offsetAt(this.before, at);
    for (const s of this.steps) {
      if (offset === undefined) return undefined;
      offset = s.known?.from === offset ? s.known.to : mapOffset(s.before, s.edits, offset);
    }
    return offset === undefined ? undefined : positionAt(this.text, offset);
  }

  /** Where [line] of the original text is now (a colour token's definition, which is not a constructor call of a widget). */
  locateLine(line: number): number {
    const lines = (s: string) => s.split("\n").length - 1;
    let now = line;
    for (const s of this.steps) {
      const start = offsetAt(s.before, { line: now, column: 1 }) ?? 0;
      for (const e of s.edits) {
        if (e.offset < start) now += lines(e.replacement) - lines(s.before.slice(e.offset, e.offset + e.length));
      }
    }
    return now;
  }

  /** Records an accepted operation; [about] is where its widget was (current text). */
  add(op: { type: string }, result: Extract<TransformResult, { ok: true }>, about: SourcePosition): void {
    this.file = result.file;
    if (result.edits.length === 0) return;
    const before = this.text;
    this.text = applyTextEdits(before, result.edits);
    const from = offsetAt(before, about);
    const to = result.selectAfter && keepsWidget.has(op.type) ? offsetAt(this.text, result.selectAfter) : undefined;
    this.steps.push({ before, edits: result.edits, ...(from !== undefined && to !== undefined ? { known: { from, to } } : {}) });
  }

  /** The whole batch as edits of the original text. */
  edits(): SourceEdit[] {
    const edits = composeEdits(this.before, this.steps.map((s) => s.edits));
    if (applyTextEdits(this.before, edits) !== this.text) throw new Error("These changes don't fit together. Apply them one at a time.");
    return edits;
  }
}

export class EditBatch {
  readonly files = new Map<string, BatchFile>();

  file(document: vscode.TextDocument): BatchFile {
    const key = path.normalize(document.uri.fsPath).toLowerCase();
    let f = this.files.get(key);
    if (!f) this.files.set(key, (f = new BatchFile(document)));
    return f;
  }
}

/**
 * Values first, then moves, then wrappers: a structural edit rewrites the
 * code around a widget, so everything about the widget itself is settled by then.
 */
const rank = (op: ImplementedOperation): number => {
  switch (op.type) {
    case "reorderChild":
    case "moveWidget":
      return 1;
    case "setVisible":
    case "setOpacity":
      return 2;
    case "wrapWidget":
    case "unwrapWidget":
    case "insertWidget":
    case "deleteWidget":
    case "deleteWidgets":
    case "wrapWidgets":
      return 3;
    default:
      return 0;
  }
};

export const batchOrder = (operations: readonly ImplementedOperation[]): { op: ImplementedOperation; index: number }[] =>
  operations.map((op, index) => ({ op, index })).sort((a, b) => rank(a.op) - rank(b.op) || a.index - b.index);

/** `Column spacing → 8; cross axis → center`: the shared widget name is said once. */
export function batchLabel(labels: readonly string[], widgetType: string): string {
  const prefix = `${widgetType} `;
  return labels.map((l, i) => (i > 0 && labels[0].startsWith(prefix) && l.startsWith(prefix) ? l.slice(prefix.length) : l)).join("; ");
}

/** [op] with its locations moved to where they are after the batch's earlier operations. */
export function relocate<T extends EngineOperation | ImplementedOperation>(op: T, file: BatchFile): T {
  const move = (at: SourcePosition, what: string): SourcePosition => {
    const now = file.locate(at);
    if (!now) throw new Error(`${what} can't be found after the other changes. Apply them one at a time.`);
    return now;
  };
  let out = op;
  if ("childLine" in op) {
    const at = move({ line: op.childLine, column: op.childColumn }, "The moved widget");
    out = { ...out, childLine: at.line, childColumn: at.column };
  }
  if ("siblings" in op) {
    const siblings = op.siblings.map(([line, column]): [number, number] => {
      const at = move({ line, column }, "One of the widgets");
      return [at.line, at.column];
    });
    out = { ...out, siblings };
  }
  // The neighbours a place is named by are locations too: left as they were, they would point at other code.
  if ("placement" in op && op.placement && "children" in op.placement) {
    const children = op.placement.children.map((c): [number, number] | null => {
      if (!c) return null;
      const at = move({ line: c[0], column: c[1] }, "A widget next to that spot");
      return [at.line, at.column];
    });
    out = { ...out, placement: { ...op.placement, children } };
  }
  return out;
}
