import * as path from "node:path";
import * as vscode from "vscode";
import type { SourceEdit } from "@widgetloom/protocol";

export class StaleDocumentError extends Error {}

/** Edits that turn the result of applying `edits` to `original` back into `original` (offsets in the edited text). */
export function invertEdits(original: string, edits: readonly SourceEdit[]): SourceEdit[] {
  let delta = 0;
  return [...edits]
    .sort((a, b) => a.offset - b.offset)
    .map((e) => {
      const inverse = { offset: e.offset + delta, length: e.replacement.length, replacement: original.slice(e.offset, e.offset + e.length) };
      delta += e.replacement.length - e.length;
      return inverse;
    });
}

/**
 * Applies engine edits (offsets into `basedOn`'s text at `version`) through
 * VS Code, so they land in the undo stack and in any open editor buffer.
 * Refuses if the document moved on since the edits were computed.
 */
export async function applySourceEdits(
  document: vscode.TextDocument,
  version: number,
  edits: readonly SourceEdit[],
  { save = true }: { save?: boolean } = {},
): Promise<void> {
  if (document.version !== version) {
    throw new StaleDocumentError("the file changed while the edit was being computed; try again");
  }
  const edit = new vscode.WorkspaceEdit();
  for (const e of edits) {
    const range = new vscode.Range(document.positionAt(e.offset), document.positionAt(e.offset + e.length));
    edit.replace(document.uri, range, e.replacement);
  }
  if (document.version !== version) {
    throw new StaleDocumentError("the file changed while the edit was being prepared; try again");
  }
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error("The editor did not accept the change, so nothing was written. Try again.");
  }
  if (save && !(await document.save())) {
    throw new Error("The change is in the file, but the file could not be saved. Save it with Ctrl+S.");
  }
}

/** `edits` (offsets into `text`) applied to `text`. */
export function applyEditsToText(text: string, edits: readonly SourceEdit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.offset - a.offset)) {
    out = out.slice(0, e.offset) + e.replacement + out.slice(e.offset + e.length);
  }
  return out;
}

/** One more file in a multi-file edit (Phase 7 S7): edited, created or removed. */
export type FileWrite =
  | { uri: vscode.Uri; document: vscode.TextDocument; version: number; edits: readonly SourceEdit[] }
  | { uri: vscode.Uri; create: string }
  | { uri: vscode.Uri; remove: true };

/**
 * Applies the main file's edits and [others] in one WorkspaceEdit (one step
 * in VS Code's undo), then saves every edited document. Refuses if a
 * document moved on since its edits were computed.
 */
export async function applyFileEdits(
  main: { document: vscode.TextDocument; version: number; edits: readonly SourceEdit[] },
  others: readonly FileWrite[],
  { save = true }: { save?: boolean } = {},
): Promise<void> {
  const edited = [main, ...others.filter((o): o is Extract<FileWrite, { document: vscode.TextDocument }> => "document" in o)];
  for (const e of edited) {
    if (e.document.version !== e.version) {
      throw new StaleDocumentError(`${e.document.uri.fsPath} changed while the edit was being computed; try again`);
    }
  }
  const edit = new vscode.WorkspaceEdit();
  for (const { document, edits } of edited) {
    for (const e of edits) {
      edit.replace(document.uri, new vscode.Range(document.positionAt(e.offset), document.positionAt(e.offset + e.length)), e.replacement);
    }
  }
  for (const o of others) {
    if ("create" in o) edit.createFile(o.uri, { overwrite: false, contents: Buffer.from(o.create, "utf8") });
    else if ("remove" in o) edit.deleteFile(o.uri, { ignoreIfNotExists: false });
  }
  if (!(await vscode.workspace.applyEdit(edit))) throw new Error("The editor did not accept the change, so nothing was written. Try again.");
  if (!save) return;
  for (const { document } of edited) {
    if (!(await document.save())) throw new Error(`The change is in ${path.basename(document.uri.fsPath)}, but the file could not be saved. Save it with Ctrl+S.`);
  }
}
