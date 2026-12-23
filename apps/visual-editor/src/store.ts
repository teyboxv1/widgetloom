import type {
  AppErrorReport,
  ColorTokenInfo,
  ComponentCanvasState,
  ConnectionState,
  EngineErrorCode,
  Frame,
  HistoryEntry,
  HistoryProgress,
  HostCommand,
  HostToWebview,
  ProjectSymbols,
  ImplementedOperation,
  ProjectComponent,
  RuntimeTextDirection,
  RuntimeTextStyle,
  StalePicture,
  WebviewToHost,
  StreamState,
  TransactionPhase,
  TransformResult,
  ViewLayout,
  WidgetLayout,
  WidgetProperty,
  SourcePhase,
  WidgetRecord,
} from "@widgetloom/protocol";
import { isComponentOperation, isPreviewOperation } from "@widgetloom/protocol";
import { create } from "zustand";
import { beginRequest, cancelRequest, dropRequested, receiveDrafts, requestIsCurrent, typedValues, useDrafts, type Item } from "./inspector/drafts";
import { lineCount } from "./lineCount";
import { liveVideo } from "./video";
import { send } from "./vscode";

/** Builds an operation for the widget's runtime id, which changes after every hot reload. */
export type OperationFor = (runtimeId: string) => ImplementedOperation;

export interface Selection {
  runtimeId: string;
  size?: { width: number; height: number };
  frame?: Frame;
  properties?: WidgetProperty[];
  textDirection?: RuntimeTextDirection;
  text?: RuntimeTextStyle;
  fromDevice?: boolean;
}

export interface Status {
  tone: "info" | "success" | "error";
  text: string;
  /** Engine refusal code, for a title and a hint. */
  code?: EngineErrorCode;
  /** The edit was saved but the app didn't reload: offer to undo it. */
  offerUndo?: boolean;
  /** The app didn't reload: offer to reload again (and to restart, for launched apps). */
  offerRetry?: boolean;
  /** Instead of the usual heading of an error. */
  title?: string;
}

/** A plain success (nothing to retry or undo from here) is a short line in the bar that clears itself. */
export const isQuiet = (s: Status | undefined) => !!s && s.tone === "success" && !s.offerRetry && !s.offerUndo;

/** The code of a change that is not written yet, for review. */
export interface Preview {
  previewId: number;
  runtimeId: string;
  label: string;
  result: Extract<TransformResult, { ok: true }>;
  /** How many widgets, or places that use a shared colour, it changes; only when more than one. */
  shared?: number;
  /** Asked for with "Review code", so the code is what the user wants to see. */
  asked?: boolean;
}

interface EditorState {
  connection: ConnectionState;
  records: Record<string, WidgetRecord>;
  rootIds: string[];
  frame?: Frame;
  /** The picture on the canvas is not up to date, and why. */
  stalePicture?: StalePicture;
  selection?: Selection;
  /** The widget asked for last, until the host says it is selected. [selection] is still the one before it. */
  selecting?: { runtimeId: string };
  /**
   * Two or more siblings selected together, in the order they are in, with the
   * one of [wantedId] among them. Undefined with one or none (`state/several.ts`).
   */
  several?: string[];
  /** Latest AST classification for [selection]. Cleared when the selection changes or the file is edited. */
  sourceInfo?: Extract<HostToWebview, { kind: "sourceInfo" }>;
  sourceSeq: number;
  /** Ignore sourceInfo whose seq is at or below this. Bumped when the file goes stale. */
  sourceFloor: number;
  sourcePhase: SourcePhase;
  /** `Icons` names from the project's Flutter SDK, for the icon picker. Empty until the host sends them. */
  iconNames: string[];
  /** The package's colour tokens (Phase 7 S3). */
  tokens: ColorTokenInfo[];
  /** The sidebar index of the user's package; undefined until the host sends one. */
  projectSymbols?: ProjectSymbols | null;
  /** Why the last index refresh failed (the previous index, if any, stays). */
  projectSymbolsError?: string;
  /** The insert palette's Project group; undefined until the host answers `listComponents`. */
  projectComponents?: { components: ProjectComponent[]; error?: string };
  preview?: Preview;
  history: { entries: HistoryEntry[]; cursor: number; trimmed?: boolean };
  status?: Status;
  busy: boolean;
  /** What was sent and is not answered yet: a change to write, or one to show the code of. */
  sending?: "apply" | "review";
  /** The review on its way was asked for with "Review code". */
  reviewAsked?: boolean;
  /** The host is undoing or redoing: more presses only make that longer. */
  historyAsked: boolean;
  /** Asked for while another change was under way: the host does it after that one. */
  historyWaiting?: "Undo" | "Redo" | "History";
  layout?: { rects: Record<string, WidgetLayout>; view: ViewLayout };
  stream: StreamState;
  /** Operations to apply one after another (each after the previous one reloaded). */
  queue: OperationFor[];
  /** What the host is doing for the current edit; cleared by its outcome. */
  transaction?: { phase: TransactionPhase; label?: string; history?: HistoryProgress };
  /** `widgetloom.previewBeforeApply`: edits stop at a diff preview. */
  previewBeforeApply: boolean;
  /** The component canvas (Phase 7 S5): open or not, previewer status, cells. */
  components: ComponentCanvasState;
  /** The `@Preview` around the selected widget, in the component canvas. */
  previewInfo?: Extract<HostToWebview, { kind: "previewInfo" }>;
  setBusy(busy: boolean): void;
  /**
   * The one way the webview asks for an edit: applied directly, or its code
   * shown first when "Review code before applying" is on (then Apply/Discard decides).
   */
  requestApply(operation: ImplementedOperation): void;
  /**
   * Writes the drafts [items] of [owner] together: one diff, one undo step, one
   * reload. Previewed first with [preview], or when any of them has to be.
   */
  applyPending(owner: string, items: readonly Item[], options?: { preview?: boolean }): void;
  /** Applies the pending preview exactly as shown. */
  applyPreview(): void;
  /** Sends a host command; edit and reload commands mark the editor busy until the host answers. */
  runCommand(command: HostCommand): void;
  /** Back or forward to the state right before or after a history entry. */
  goToHistory(entryId: number, side: "before" | "after"): void;
  /** Applies [ops] in order to the widget [runtimeId] (re-found after each reload). */
  applySequence(runtimeId: string, ops: OperationFor[]): void;
  /** Discards the change under review, with the values it was made of: every field shows the source again. */
  dismissPreview(): void;
  dismissStatus(): void;
  /** Selects this one widget. */
  select(runtimeId: string): void;
  /** Selects [ids], siblings, together. The first one selected before stays the first. */
  selectSeveral(ids: string[]): void;
  clearSelection(): void;
  receive(message: HostToWebview): void;
}

const verb = { apply: "Applied", undo: "Undid", redo: "Redid" } as const;

/** The widget every key and command is about: the one asked for last, even if the host has not answered yet. */
export const wantedId = (s: Pick<EditorState, "selecting" | "selection">) => s.selecting?.runtimeId ?? s.selection?.runtimeId;

/** The host answers within 8 s, also when the app doesn't. */
export const SELECT_TIMEOUT_MS = 10_000;
let selectTimer: ReturnType<typeof setTimeout> | undefined;
/** The "Still selecting" notice, which goes away by itself. */
let waitSign: Status | undefined;

/**
 * For what needs the values of the selected widget: says so and returns true
 * while the one asked for is not selected yet, so the one before it is left alone.
 */
export function stillSelecting(): boolean {
  const { selecting, selection, records } = useEditor.getState();
  if (!selecting || selecting.runtimeId === selection?.runtimeId) return false;
  waitSign = { tone: "info", text: `Still selecting the ${records[selecting.runtimeId]?.widgetType ?? "widget"}. Try again when it is selected.` };
  useEditor.setState({ status: waitSign });
  return true;
}

/**
 * For everything that works on one widget: says so and returns true while
 * several are selected, so that it never acts on just one of them.
 */
export function refuseSeveral(): boolean {
  const { several } = useEditor.getState();
  if (!several) return false;
  useEditor.setState({ status: { tone: "info", text: severalText(several.length) } });
  return true;
}
export const severalText = (n: number) => `${n} widgets are selected, and this works on one at a time. Click the one you mean.`;

/** Edits of several widgets, or of a colour, which is no edit of the widget it was asked from. */
const fitsSeveral = (op: ImplementedOperation) => "widgetIds" in op || op.type === "setTokenValue" || op.type === "linkColor";

/** [several] in a new tree, where every id is new: by their places in the code, all of them or none. */
function followSeveral(several: string[] | undefined, before: Record<string, WidgetRecord>, after: Record<string, WidgetRecord>): string[] | undefined {
  if (!several || several.every((id) => after[id])) return several;
  const key = (r: WidgetRecord) => r.source && `${r.widgetType}|${r.source.file}:${r.source.line}:${r.source.column}`;
  const same = (records: Record<string, WidgetRecord>, k: string) => Object.values(records).filter((r) => key(r) === k);
  const found = several.map((id) => {
    const k = before[id] && key(before[id]);
    return k ? same(after, k)[same(before, k).findIndex((r) => r.runtimeId === id)] : undefined;
  });
  const parent = found[0]?.parentRuntimeId;
  return parent && found.every((r) => r?.parentRuntimeId === parent) ? found.map((r) => r!.runtimeId) : undefined;
}

/** [note] next to an outcome that is still worth reading. */
const withNote = (status: Status | undefined, note: string): Status => {
  if (!status || status.tone === "info" || status.text.endsWith(note)) return status?.text.endsWith(note) ? status : { tone: "info", text: note };
  return { ...status, tone: status.tone === "error" ? "error" : "info", text: `${status.text}${/[.!?]$/.test(status.text) ? "" : "."} ${note}` };
};

/** What was done, for a sentence. [steps]: of the history; one, or not a history action, is told by its label. */
function didText(action: "apply" | "undo" | "redo", label: string, steps = 1): string {
  if (steps === 1) return `${verb[action]} “${label}”`;
  if (steps === 0) return "Went back and forward again: the code is as it was";
  return action === "undo" ? `Undid ${steps} steps, back to before “${label}”,` : `Redid ${steps} steps, up to “${label}”,`;
}

/** > 1 when [r]'s constructor builds several widgets on screen: an edit changes all of them. */
export const sharedCount = (r: WidgetRecord | undefined) => (r?.editKind === "repeated" && (r.repeatCount ?? 0) > 1 ? r.repeatCount : undefined);

/** The widget whose source an operation edits (the parent for reorder and insert). */
export const editedRecord = (records: Record<string, WidgetRecord>, op: ImplementedOperation) =>
  records["parentWidgetId" in op ? op.parentWidgetId : "widgetIds" in op ? op.widgetIds[0] : op.widgetId];

/** Whether [op] is shown as a diff before it is written: the setting, or an edit that changes several widgets. */
export const previewsFirst = (state: { previewBeforeApply: boolean; records: Record<string, WidgetRecord> }, op: ImplementedOperation) =>
  // It writes several files, or changes several places.
  state.previewBeforeApply || isComponentOperation(op) || op.type === "linkColor" || !!changedCopies(state.records, op);

/** How many widgets [op] changes at once, when more than one place's worth: they come from the same code. */
export function changedCopies(records: Record<string, WidgetRecord>, op: ImplementedOperation): number | undefined {
  // Preview operations edit the @Preview function, which is never shared.
  if (isPreviewOperation(op)) return undefined;
  const r = editedRecord(records, op);
  // One of the project's own components is not editable itself, but the values it is given are.
  if (op.type === "setComponentValue") return (r?.repeatCount ?? 0) > 1 ? r!.repeatCount : undefined;
  // Several siblings: one of them may be made in more places than the others.
  if ("widgetIds" in op) return op.widgetIds.map((id) => sharedCount(records[id])).reduce((a, b) => ((b ?? 0) > (a ?? 0) ? b : a));
  return sharedCount(r);
}

const errorText = (e: AppErrorReport) =>
  `${e.summary}${e.where ? ` (${e.where})` : ""}${e.more ? ` — and ${e.more} more error${e.more === 1 ? "" : "s"}` : ""}`;

/** The change was written and the app reloaded, but the app can't show the result. */
const brokeTheApp = (action: "apply" | "undo" | "redo", label: string, error: AppErrorReport, steps = 1): Status => ({
  tone: "error",
  title: "This change caused an error in the app",
  text: `${didText(action, label, steps)} and saved the file. The app now reports: ${errorText(error)}`,
  // One Undo would not take several steps back.
  offerUndo: action !== "undo" && steps === 1,
});

/** An undo or redo that was refused partway: where, why, and what the files and the app are now. */
function stoppedStatus(message: Extract<HostToWebview, { kind: "applied" }>, connected: boolean): Status {
  const { steps, stopped, note } = message.history!;
  const { label, message: why, left } = stopped!;
  const app = message.reloadError
    ? ` The files are saved, but hot reload failed: ${message.reloadError}`
    : message.appError?.fresh
      ? ` The files are saved. The app now reports: ${errorText(message.appError)}`
      : connected ? " The app shows the steps that were done." : " The files are saved (no app connected).";
  return {
    tone: "error",
    title: `Stopped after ${steps} of ${steps + left} steps`,
    text: `${didText(message.action, message.label, steps).replace(/,$/, "")}. Stopped at “${label}”: ${why}${app}${note ? ` ${note}` : ""}`,
    offerRetry: !!message.reloadError,
  };
}

function appliedStatus(message: Extract<HostToWebview, { kind: "applied" }>, connected = true): Status {
  const r = message.result;
  if (!r.ok) return { tone: "error", text: r.error.message, code: r.error.code };
  if (message.action === "apply" && r.edits.length === 0) {
    return { tone: "info", text: `Nothing to change: the source already has this value (${message.label}).` };
  }
  if (message.history?.stopped) return stoppedStatus(message, connected);
  const status = doneStatus(message, connected);
  return message.history?.note ? withNote(status, message.history.note) : status;
}

function doneStatus(message: Extract<HostToWebview, { kind: "applied" }>, connected: boolean): Status {
  const r = message.result;
  const steps = message.history?.steps ?? 1;
  if (message.reloadError) {
    return {
      tone: "error",
      text: `${didText(message.action, message.label, steps)} and saved the file, but hot reload failed: ${message.reloadError}`,
      offerUndo: message.action !== "undo" && steps === 1,
      offerRetry: true,
    };
  }
  if (message.appError?.fresh) return brokeTheApp(message.action, message.label, message.appError, steps);
  const lines = message.action === "apply" && r.ok ? ` · ${lineCount(r)}` : "";
  const did = steps === 1 ? `${verb[message.action]}: ${message.label}` : didText(message.action, message.label, steps).replace(/,$/, "");
  // Only a reload that finished may be reported as the app updating.
  const reload = message.reloadMs !== undefined ? ` · hot reload ${message.reloadMs} ms` : connected ? "" : " · saved (no app connected, so nothing reloaded)";
  if (message.appError) {
    return { tone: "info", text: `${did}${lines}${reload}. The app still has an error it had before this change: ${errorText(message.appError)}` };
  }
  return { tone: "success", text: `${did}${lines}${reload}` };
}

function reloadedStatus(message: Extract<HostToWebview, { kind: "reloaded" }>): Status {
  const what = message.action === "restart" ? "Hot restart" : "Hot reload";
  if (message.error) return { tone: "error", text: `${what} failed: ${message.error}`, offerRetry: true };
  if (message.appError) return { tone: "error", title: "The app has an error", text: `${what} done, and the app reports: ${errorText(message.appError)}` };
  return { tone: "success", text: `${what} done${message.ms !== undefined ? ` · ${message.ms} ms` : ""}` };
}

const busyCommands: ReadonlySet<HostCommand> = new Set(["retryReload", "hotRestart"]);

/** A change is over, unless an undo pressed during it comes next: then the editor stays busy for that one's own outcome. */
const over = (state: Pick<EditorState, "historyWaiting">) => ({
  busy: !!state.historyWaiting, historyAsked: !!state.historyWaiting, historyWaiting: undefined, sending: undefined, reviewAsked: undefined,
});

/** The refused change is still in the panel (UX-028). */
const kept = (status: Status, fromPanel: boolean): Status =>
  fromPanel && status.tone === "error" ? { ...status, text: `${status.text}${/[.!?]$/.test(status.text) ? "" : "."} Your changes are still in the panel, so you can correct them.` } : status;

function phaseOf(message: Extract<HostToWebview, { kind: "sourceInfo" }>): SourcePhase {
  if (message.ok) return "resolved";
  switch (message.status) {
    case "stale":
      return "stale";
    case "unresolved":
    case "noWidget":
    case "syntax":
      return "unresolved";
    default:
      return "failed";
  }
}

/** Never held back: the host counts every press, or says why one can't count. */
function askHistory(message: Extract<WebviewToHost, { kind: "command" | "historyJump" }>, what: "Undo" | "Redo" | "History"): void {
  const { busy, historyAsked } = useEditor.getState();
  if (!busy) {
    cancelRequest();
    useEditor.setState({ busy: true, historyAsked: true, status: undefined });
  } else if (!historyAsked) {
    // What is left of a sequence would come after the undo, on top of what it was meant to follow.
    useEditor.setState({ queue: [], historyWaiting: what });
  }
  send(message);
}

/** The widget asked for can't be selected. The one before it is not what the next key is about either. */
function notSelected(status: Status): void {
  useEditor.getState().clearSelection();
  useEditor.setState({ status });
}

export const useEditor = create<EditorState>((set, get) => ({
  connection: { mode: "none" },
  records: {},
  rootIds: [],
  history: { entries: [], cursor: 0 },
  sourceSeq: 0,
  sourceFloor: 0,
  sourcePhase: "idle",
  iconNames: [],
  tokens: [],
  busy: false,
  historyAsked: false,
  stream: { status: "off" },
  queue: [],
  previewBeforeApply: false,
  components: { open: false, status: "off", cells: [], groups: [], surface: { w: 0, h: 0 } },
  setBusy: (busy) => set({ busy }),
  requestApply: (operation) => {
    const { selection, selecting } = get();
    if (!fitsSeveral(operation) && refuseSeveral()) return;
    if (selecting && "widgetId" in operation && operation.widgetId === selection?.runtimeId && stillSelecting()) return;
    cancelRequest();
    const first = previewsFirst(get(), operation);
    set({ busy: true, sending: first ? "review" : "apply", reviewAsked: undefined, status: undefined });
    send({ kind: first ? "previewOperation" : "applyOperation", operation });
  },
  applyPending: (owner, items, { preview } = {}) => {
    const operations = items.flatMap((i) => (i.operation ? [i.operation] : []));
    if (get().busy || operations.length === 0 || operations.length < items.length || refuseSeveral() || stillSelecting()) return;
    beginRequest(owner, items.map((i) => i.id));
    const first = preview || operations.some((op) => previewsFirst(get(), op));
    set({ busy: true, sending: first ? "review" : "apply", reviewAsked: preview, status: undefined });
    if (operations.length === 1) send({ kind: first ? "previewOperation" : "applyOperation", operation: operations[0] });
    else send({ kind: first ? "previewOperations" : "applyOperations", operations });
  },
  applyPreview: () => {
    const p = get().preview;
    if (!p || !p.result.ok || get().busy || stillSelecting()) return;
    set({ busy: true, sending: "apply", status: undefined });
    send({ kind: "applyPreview", previewId: p.previewId });
  },
  runCommand: (command) => {
    if (command === "undo" || command === "redo") {
      const { busy, history, status } = get();
      const nothing = command === "undo" ? history.cursor === 0 : history.cursor >= history.entries.length;
      if (!busy && nothing) return set({ status: withNote(status, `Nothing to ${command}.`) });
      return askHistory({ kind: "command", command }, command === "undo" ? "Undo" : "Redo");
    }
    if (busyCommands.has(command)) {
      cancelRequest();
      set({ busy: true, status: undefined });
    }
    send({ kind: "command", command });
  },
  goToHistory: (entryId, side) => askHistory({ kind: "historyJump", entryId, side }, "History"),
  applySequence: (runtimeId, ops) => {
    const [first, ...rest] = ops;
    if (!first) return;
    // Every canvas gesture is one operation today, so preview mode can stop it at a diff.
    // A longer sequence can't be previewed as one diff and is applied step by step.
    const op = first(runtimeId);
    if (!fitsSeveral(op) && refuseSeveral()) return;
    if (rest.length === 0 && previewsFirst(get(), op)) return get().requestApply(op);
    cancelRequest();
    set({ busy: true, sending: "apply", queue: rest, status: undefined });
    send({ kind: "applyOperation", operation: op });
  },
  dismissPreview: () => {
    // Being written: too late to discard.
    if (get().busy || !get().preview) return;
    set({ preview: undefined });
    dropRequested();
  },
  dismissStatus: () => set({ status: undefined }),
  select: (runtimeId) => {
    if (get().several) set({ several: undefined });
    if (wantedId(get()) === runtimeId) return;
    const selecting = { runtimeId };
    set({ selecting });
    clearTimeout(selectTimer);
    selectTimer = setTimeout(() => {
      if (get().selecting !== selecting) return;
      notSelected({ tone: "info", text: `The ${get().records[runtimeId]?.widgetType ?? "widget"} could not be selected: no answer. Nothing is selected now; click it again.` });
    }, SELECT_TIMEOUT_MS);
    send({ kind: "selectWidget", runtimeId });
  },
  selectSeveral: (ids) => {
    if (ids.length === 0) return get().clearSelection();
    const wanted = wantedId(get());
    if (!wanted || !ids.includes(wanted)) get().select(ids[0]);
    // The code under review is about what was selected before.
    closeReview();
    const { records } = get();
    const order = records[records[ids[0]]?.parentRuntimeId ?? ""]?.children ?? [];
    set({ several: ids.length > 1 ? [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b)) : undefined });
  },
  clearSelection: () => {
    if (!get().selection && !get().selecting) return;
    set({ selecting: undefined, selection: undefined, several: undefined, sourceInfo: undefined, sourcePhase: "idle", preview: undefined, previewInfo: undefined });
    send({ kind: "clearSelection" });
  },
  receive: (message) => {
    if (message.kind === "error" && message.notSelected) {
      const { selecting } = get();
      // Another widget was asked for since.
      if (!selecting || selecting.runtimeId === message.notSelected) notSelected({ tone: "error", text: message.message });
      return;
    }
    // Before the drafts take the answer in: what it is about.
    const fromPanel = !!useDrafts.getState().request;
    const outdated = message.kind === "preview" && message.result.ok && !requestIsCurrent();
    receiveDrafts(message);
    if (message.kind === "applied") {
      const [next, ...rest] = get().queue;
      if (next && message.result.ok && message.runtimeId && !message.reloadError && !message.appError?.fresh) {
        set({ queue: rest, status: appliedStatus(message, get().connection.mode !== "none") });
        send({ kind: "applyOperation", operation: next(message.runtimeId) });
        return;
      }
    }
    if (message.kind === "stream") void liveVideo.setState(message.state);
    set((state): Partial<EditorState> => {
      switch (message.kind) {
        case "connection":
          return message.state.mode === "none"
            ? { connection: message.state, sourceInfo: undefined, sourcePhase: "idle" }
            : { connection: message.state };
        case "widgetTree": {
          const records = Object.fromEntries(message.records.map((r) => [r.runtimeId, r]));
          // The widget asked for has a new id, or is gone: the host says which. Until then nothing is selected.
          const lost = !!state.selecting && !records[state.selecting.runtimeId];
          const keep = state.selection && !lost && records[state.selection.runtimeId] ? state.selection : undefined;
          // An edit changed the code they are in: what is selected next is its outcome.
          const several = state.busy ? undefined : followSeveral(state.several, state.records, records);
          return {
            records,
            several,
            ...(state.several && !several && !state.busy && message.records.length && !state.status
              ? { status: { tone: "info", text: "Not all of the selected widgets are in the app any more. Select them again." } as const }
              : {}),
            selecting: lost ? undefined : state.selecting,
            rootIds: message.rootIds,
            selection: keep,
            sourceInfo: keep ? state.sourceInfo : undefined,
            sourcePhase: keep ? state.sourcePhase : "idle",
            frame: message.records.length ? state.frame : undefined,
            layout: message.records.length ? state.layout : undefined,
          };
        }
        case "sourceMoved": {
          const to = new Map(message.moves.map((m) => [`${m.from.line}:${m.from.column}`, m.to]));
          return {
            records: Object.fromEntries(
              Object.entries(state.records).map(([id, r]) => {
                const at = r.source?.file === message.file ? to.get(`${r.source.line}:${r.source.column}`) : undefined;
                return [id, at ? { ...r, source: { file: message.file, ...at } } : r];
              }),
            ),
          };
        }
        case "layout":
          return { layout: { rects: message.rects, view: message.view } };
        case "stream":
          return { stream: message.state };
        case "videoChunk":
        case "testInput":
          return {};
        case "frame":
          return { frame: message.frame };
        case "selection": {
          const { kind: _kind, ...selection } = message;
          const same = state.selection?.runtimeId === message.runtimeId;
          const waits = !!state.selecting && !message.fromDevice && state.selecting.runtimeId !== message.runtimeId;
          return {
            selection,
            several: waits || (!message.fromDevice && state.several?.includes(message.runtimeId)) ? state.several : undefined,
            selecting: waits ? state.selecting : undefined,
            status: !waits && waitSign && state.status === waitSign ? undefined : state.status,
            previewInfo: same ? state.previewInfo : undefined,
            sourceInfo: undefined,
            sourcePhase: "loading",
            sourceFloor: state.sourceSeq,
            preview: same ? state.preview : undefined,
          };
        }
        case "iconNames":
          return { iconNames: message.names };
        case "tokens":
          return { tokens: message.tokens };
        case "projectSymbols":
          return { projectSymbols: message.symbols, projectSymbolsError: message.error };
        case "projectComponents":
          return { projectComponents: { components: message.components, error: message.error } };
        case "sourcePhase": {
          if (!state.selection || message.runtimeId !== state.selection.runtimeId) return {};
          return { sourcePhase: "stale", sourceInfo: undefined, sourceFloor: state.sourceSeq };
        }
        case "sourceInfo": {
          if (!state.selection || message.runtimeId !== state.selection.runtimeId) return {};
          if (message.seq <= state.sourceFloor || message.seq < state.sourceSeq) return {};
          return { sourceInfo: message, sourceSeq: message.seq, sourcePhase: phaseOf(message) };
        }
        case "selectionLost": {
          const lost = message.widgetType ?? "selected widget";
          const ancestor = message.ancestorRuntimeId ? state.records[message.ancestorRuntimeId] : undefined;
          const text = ancestor
            ? `The ${lost} is gone after the change; selected ${ancestor.widgetType}, the closest widget around it that is still there.`
            : `The ${lost} is gone after the change.`;
          // An edit in flight reports its own outcome; don't replace it.
          const keepStatus = state.busy || state.status?.tone === "error";
          return { selection: undefined, several: undefined, sourceInfo: undefined, sourcePhase: "idle", preview: undefined, previewInfo: undefined, status: keepStatus ? state.status : { tone: "info", text } };
        }
        case "preview": {
          const { result } = message;
          // The host previews a shared edit even when it was asked to apply it: nothing more of a sequence runs.
          const done = { ...over(state), queue: [], preview: undefined, transaction: undefined };
          if (!result.ok || result.edits.length === 0) return { ...done, status: kept(appliedStatus({ ...message, kind: "applied", action: "apply" }), fromPanel) };
          if (outdated) return { ...done, status: { tone: "info", text: "You changed a value in the meantime. Press Enter in the field to see the code with it. Nothing was written." } };
          const { previewId, runtimeId, label, shared } = message;
          return { ...done, status: undefined, preview: { previewId, runtimeId, label, result, shared, asked: state.reviewAsked } };
        }
        case "screenOpened":
          return { status: { tone: "info", text: message.text } };
        case "applied":
          return { ...over(state), queue: [], preview: undefined, transaction: undefined, status: kept(appliedStatus(message, state.connection.mode !== "none"), fromPanel && !message.result.ok) };
        case "historyNotice":
          return { ...over(state), transaction: undefined, status: withNote(state.status, message.message) };
        case "reloaded":
          return { ...over(state), transaction: undefined, status: reloadedStatus(message) };
        // Another change is under way: its own outcome counts what the app reports by then.
        case "appError":
          return state.busy ? {} : { status: brokeTheApp(message.action, message.label, message.error, message.steps) };
        case "picture":
          return { stalePicture: message.stale };
        case "transaction":
          return {
            transaction: { phase: message.phase, label: message.label, history: message.history },
            // Also when it was not asked for here, or the answer to the presses before it just came in.
            ...(message.history ? { busy: true, historyAsked: true, historyWaiting: undefined } : {}),
          };
        case "settings":
          return { previewBeforeApply: message.previewBeforeApply };
        case "componentCanvas":
          return message.state.open === state.components.open
            ? { components: message.state }
            : // Switching canvases: the other canvas's picture and rects don't apply.
              { components: message.state, frame: undefined, layout: undefined, selecting: undefined, selection: undefined, several: undefined, sourceInfo: undefined, sourcePhase: "idle", preview: undefined, previewInfo: undefined };
        case "previewInfo":
          return state.selection?.runtimeId === message.runtimeId ? { previewInfo: message } : {};
        case "history":
          return { history: { entries: message.entries, cursor: message.cursor, trimmed: message.trimmed } };
        case "error":
          return {
            ...over(state), queue: [], transaction: undefined,
            // The host takes the code under review once: what is still shown could not be applied any more.
            preview: state.sending === "apply" ? undefined : state.preview,
            status: kept({ tone: "error", text: message.message, code: message.code }, fromPanel && !!state.sending),
          };
      }
    });
  },
}));

/** Code under review is about the values it was made from. Typing another one closes it; the changes stay pending. */
export function closeReview(): void {
  const { preview, busy } = useEditor.getState();
  if (!preview || busy) return;
  useEditor.setState({ preview: undefined });
  cancelRequest();
}
useDrafts.subscribe((now, before) => {
  if (useEditor.getState().preview && now.owners !== before.owners && typedValues(now) !== typedValues(before)) closeReview();
});
