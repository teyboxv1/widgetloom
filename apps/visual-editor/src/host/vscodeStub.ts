/** The few parts of the VS Code API the controller's edit path uses, on in-memory documents. Tests only. */
import * as path from "node:path";

export interface Change {
  rangeOffset: number;
  rangeLength: number;
  text: string;
}

export class Uri {
  private constructor(readonly fsPath: string) {}
  static file = (p: string) => new Uri(path.normalize(p));
  toString = () => this.fsPath;
}

export class Position {
  constructor(readonly offset: number) {}
}
export class Range {
  constructor(readonly start: Position, readonly end: Position) {}
}

export class EventEmitter<T> {
  private readonly listeners = new Set<(e: T) => void>();
  event = (listener: (e: T) => void) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };
  fire = (e: T) => this.listeners.forEach((l) => l(e));
  dispose = () => this.listeners.clear();
}

const changed = new EventEmitter<{ document: TextDocument; contentChanges: Change[] }>();

export class TextDocument {
  version = 1;
  saves = 0;
  constructor(readonly uri: Uri, private text: string) {}
  getText = () => this.text;
  positionAt = (offset: number) => new Position(offset);
  save = async () => {
    this.saves++;
    return true;
  };
  edit(changes: Change[]): void {
    for (const c of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
      this.text = this.text.slice(0, c.rangeOffset) + c.text + this.text.slice(c.rangeOffset + c.rangeLength);
    }
    this.version++;
    changed.fire({ document: this, contentChanges: changes });
  }
}

export class WorkspaceEdit {
  readonly edits = new Map<string, Change[]>();
  readonly created = new Map<string, string>();
  readonly deleted: string[] = [];
  createFile(uri: Uri, { contents }: { contents: Uint8Array }): void {
    this.created.set(uri.fsPath, new TextDecoder().decode(contents));
  }
  deleteFile(uri: Uri): void {
    this.deleted.push(uri.fsPath);
  }
  replace(uri: Uri, range: Range, text: string): void {
    const list = this.edits.get(uri.fsPath) ?? [];
    list.push({ rangeOffset: range.start.offset, rangeLength: range.end.offset - range.start.offset, text });
    this.edits.set(uri.fsPath, list);
  }
}

export const documents = new Map<string, TextDocument>();
/** How many edits reached VS Code: each is one step of its undo. */
export const writes: WorkspaceEdit[] = [];
export const openDocument = (file: string, text: string) => {
  const uri = Uri.file(file);
  const document = new TextDocument(uri, text);
  documents.set(uri.fsPath, document);
  return document;
};

const nothing = () => ({ dispose() {} });
export const workspace = {
  isTrusted: true,
  workspaceFolders: [{ uri: Uri.file("C:/w") }],
  getWorkspaceFolder: (uri: Uri) => (uri.fsPath.startsWith(Uri.file("C:/w").fsPath) ? { uri: Uri.file("C:/w") } : undefined),
  onDidChangeTextDocument: changed.event,
  onDidChangeConfiguration: nothing,
  createFileSystemWatcher: () => ({ onDidChange: nothing, onDidCreate: nothing, onDidDelete: nothing, dispose() {} }),
  getConfiguration: () => ({ get: (_: string, fallback: unknown) => fallback }),
  openTextDocument: async (uri: Uri) => {
    const document = documents.get(uri.fsPath);
    if (!document) throw new Error(`no such file: ${uri.fsPath}`);
    return document;
  },
  applyEdit: async (edit: WorkspaceEdit) => {
    writes.push(edit);
    for (const [file, changes] of edit.edits) documents.get(file)!.edit(changes);
    for (const [file, text] of edit.created) openDocument(file, text);
    for (const file of edit.deleted) documents.delete(file);
    return true;
  },
};
export const debug = { onDidStartDebugSession: nothing, onDidTerminateDebugSession: nothing, onDidReceiveDebugSessionCustomEvent: nothing, onDidChangeActiveDebugSession: nothing };
export const extensions = { getExtension: () => undefined };
/** What was opened in a text editor: file and 1-based position. */
export const shown: { file: string; offset: unknown }[] = [];
export const ViewColumn = { Beside: -2 };
export const window = {
  showTextDocument: async (document: TextDocument, options: { selection: Range }) => {
    shown.push({ file: document.uri.fsPath, offset: options.selection.start.offset });
    return { document };
  },
};
export const commands = {};
