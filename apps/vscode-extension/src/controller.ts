import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  anchorAt,
  cellFactsFromProperties,
  applyTextEdits,
  cellOf,
  diffOfEdits,
  enginePlacement,
  isPreviewCellRecord,
  isComponentOperation,
  isPreviewOperation,
  layoutComponentCanvas,
  mapOffset,
  offsetAt,
  positionAt,
  previewNameFromDescription,
  parseWebviewToHost,
  toEngineOperation,
  usedIn,
  type AppErrorInfo,
  type AppState,
  type BatchRefusal,
  type CellFacts,
  type ChildAnchor,
  type EnginePlacement,
  type ComponentCanvasState,
  type PreviewCell,
  type PreviewValue,
  type PreviewOperation,
  type ComponentOperation,
  type OtherFileChange,
  type WidgetLayout,
  type CompanionNotifications,
  type ConnectionState,
  type EdgeValues,
  type EditAction,
  type EngineOperation,
  type FillFacts,
  type Frame,
  type HistoryEntry,
  type HistoryOutcome,
  type HistoryProgress,
  type HostCommand,
  type HostToWebview,
  type ImplementedOperation,
  type LiveValue,
  type PlacedOperation,
  type ProjectComponent,
  type SourceEdit,
  type SourcePosition,
  type StalePicture,
  type CanvasPointerEvent,
  type StreamState,
  type InspectRequest,
  type ProjectSymbols,
  type ProjectSymbolsResult,
  type TransformRequest,
  type TransformResult,
  type WebviewToHost,
  type ValueOrigin,
  type WidgetRecord,
} from "@widgetloom/protocol";
import { AppErrorWatch } from "./appErrors";
import { CompanionClient, CompanionError } from "./companion";
import { DartCodeSessions, type DartDebugSession } from "./dartCode";
import { adbDevices, DeviceStream, findAdb } from "./deviceStream";
import { batchLabel, batchOrder, EditBatch, relocate } from "./editBatch";
import { fillOption, fillRefusal, fillVerdict } from "./fill";
import { openScreen } from "./openScreen";
import { EditorPanel } from "./panel";
import { staleText } from "./picture";
import { HistoryAsks, plural, type PendingWrite } from "./historySteps";
import { Previewer, PreviewerError } from "./previewer";
import { findFlutterSdk, type FlutterSdk } from "./sdk";
import { LAST_START_STEP, NO_PICTURE_STEP, startStep, SLOW_ANSWER_STEP } from "./startProgress";
import { applyEditsToText, applyFileEdits, applySourceEdits, invertEdits, StaleDocumentError, type FileWrite } from "./workspaceEdit";

export interface ComputedEdit {
  document: vscode.TextDocument;
  version: number;
  result: TransformResult;
}

/** A computed (not yet written) operation and the widget to keep selected. */
export interface PendingEdit {
  computed: ComputedEdit;
  selected: WidgetRecord;
  label: string;
  /** The edited constructor builds this many widgets on screen (> 1): always previewed first. */
  shared?: number;
  /** Writes other files too (S7 component operations): always previewed first. */
  confirm?: boolean;
  /** Where to select after the write, when the batch worked it out itself. */
  keyAfter?: SourceKey;
  /** A batch that writes nothing, because this operation of it was refused. */
  refused?: BatchRefusal;
}

/** > 1 when [r]'s constructor builds several widgets on screen, so editing it changes them all. */
export const sharedCount = (r: WidgetRecord | undefined) => (r?.editKind === "repeated" && (r.repeatCount ?? 0) > 1 ? r.repeatCount : undefined);

function markShared(p: PendingEdit, source: WidgetRecord): PendingEdit {
  const n = sharedCount(source);
  return n ? { ...p, shared: n, label: `${p.label} · all ${n}` } : p;
}

interface HistoryItem extends HistoryEntry {
  uri: vscode.Uri;
  result: TransformResult;
  forward: readonly SourceEdit[];
  inverse: readonly SourceEdit[];
  /** Content hashes: undo/redo only run when the file is exactly as Widgetloom left it. */
  beforeSha: string;
  afterSha: string;
  keyBefore?: SourceKey;
  keyAfter?: SourceKey;
  /** Other files the edit wrote (S7): undone and redone with the main file. */
  others?: OtherFileHistory[];
}

interface OtherFileHistory {
  uri: vscode.Uri;
  created: boolean;
  forward: readonly SourceEdit[];
  inverse: readonly SourceEdit[];
  beforeSha: string;
  afterSha: string;
  /** A created file's content, to create it again on redo. */
  content?: string;
}

/** Undo and redo steps on their way to one place in the history, with one reload at the end. */
interface HistoryRun {
  /** Cursor when it began, and where it is going. */
  from: number;
  target: number;
  notes: Set<string>;
  /** Steps in the current direction. */
  leg?: "undo" | "redo";
  done: number;
  progress?: HistoryProgress;
  last?: { action: "undo" | "redo"; entry: HistoryItem };
  stopped?: { label: string; error: Error };
  watches: readonly AppErrorWatch[];
  began: boolean;
  /** Written in the editor, not on disk yet. */
  unsaved: Map<string, vscode.TextDocument>;
  dirtySince: number;
  /** Files the app has to reload. */
  touched: Set<string>;
}

/** The steps stand, but they are not on disk. */
class SaveError extends Error {}

const MAX_HISTORY = 50;
/** VS Code opens a tab for a file that stays unsaved for 800 ms. */
const MAX_UNSAVED_MS = 400;
const RELOAD_TIMEOUT_MS = 60_000;
/** Nothing that only draws the canvas may hold up an edit for longer than this. */
const PICTURE_TIMEOUT_MS = 3000;
/** The app says it isn't being drawn: a picture is unlikely, so don't wait for it. */
const HIDDEN_PICTURE_TIMEOUT_MS = 1000;
const RECTS_TIMEOUT_MS = 8000;
const TREE_TIMEOUT_MS = 20_000;
/** The first look at an app: longer than the companion's own limit (30 s), so a new try never queues behind the last. */
const FIRST_TREE_TIMEOUT_MS = 35_000;
const FIRST_TREE_TRIES = 5;
const FIRST_TREE_PAUSE_MS = 1000;
/** A tap has to have led to a new picture by then, or the canvas says it is old. */
const TAP_PICTURE_MS = 1700;
const STALE_RETRY_MS = 2000;
const STALE_RETRY_MAX_MS = 15_000;
/** Errors this soon after a change was reported as fine still count as its doing. */
const LATE_ERROR_MS = 2500;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)));
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function formatEdges(v: EdgeValues): string {
  if (v.left === v.top && v.top === v.right && v.right === v.bottom) return `all ${v.left}`;
  if (v.left === v.right && v.top === v.bottom) return `horizontal ${v.left}, vertical ${v.top}`;
  return `${v.left}, ${v.top}, ${v.right}, ${v.bottom}`;
}

/** A value as the history names it. */
function describeValue(value: PreviewValue): string {
  switch (value.kind) {
    case "string":
      return `"${value.value.length > 40 ? `${value.value.slice(0, 39)}…` : value.value}"`;
    case "color":
      return value.value.toUpperCase();
    case "null":
      return "nothing";
    case "absent":
      return "its default";
    default:
      return String(value.value);
  }
}

export function describeOperation(op: ImplementedOperation, record: WidgetRecord, parent?: WidgetRecord): string {
  if (isPreviewOperation(op)) return describePreviewOperation(op, record);
  if (op.type === "extractWidget") return `Create component ${op.name} from ${record.widgetType}`;
  if (op.type === "addComponentParameter") return `${record.widgetType} ${op.argument} → parameter ${op.name}`;
  const w = record.widgetType;
  switch (op.type) {
    case "setComponentValue":
      return `${w} ${op.name} → ${describeValue(op.value)}`;
    case "linkColor":
      return `Link copies to ${op.token}`;
    case "setPadding":
      return `${w} padding → ${formatEdges(op.value)}`;
    case "setDimension":
      return `${w} ${op.dimension} → ${op.value === "infinity" ? "fill" : op.value === "hug" ? "hug" : op.value}`;
    case "setTextLayout":
      return `${w} ${[op.textAlign ? `align ${op.textAlign}` : "", op.maxLines !== undefined ? `max lines ${op.maxLines}` : "", op.overflow ? `overflow ${op.overflow}` : ""].filter(Boolean).join(", ")}`;
    case "setFlex":
      return `${w} ${[op.flex !== undefined ? `flex ${op.flex}` : "", op.fit ? `fit ${op.fit}` : ""].filter(Boolean).join(", ")}`;
    case "setAlignment2D":
      return `${w} alignment → ${op.value}`;
    case "setSpacing":
      return `${w} spacing → ${op.value}`;
    case "setMargin":
      return `${w} margin → ${formatEdges(op.value)}`;
    case "setSize":
      return `${w} size → ${op.width !== undefined && op.height !== undefined ? `${op.width} × ${op.height}` : op.width !== undefined ? `width ${op.width}` : `height ${op.height}`}`;
    case "setRadius":
      return `${w} corner radius → ${typeof op.value === "number" ? op.value : `${op.value.topLeft}, ${op.value.topRight}, ${op.value.bottomRight}, ${op.value.bottomLeft}`}`;
    case "setVisible":
      return `${op.visible ? "Show" : "Hide"} ${w}`;
    case "setOpacity":
      return `${w} opacity → ${Math.round(op.value * 100)}%`;
    case "setBorder":
      return op.width === 0 ? `Remove ${w} border` : `${w} border → ${op.width} ${op.colorToken ?? op.color?.toUpperCase()}`;
    case "setShadow":
      return op.value === null ? `Remove ${w} shadow` : `${w} shadow → blur ${op.value.blur}, offset ${op.value.x}, ${op.value.y}`;
    case "setClip":
      return `${w} clip → ${op.value}`;
    case "setIcon":
      return `${w} icon → ${op.value}`;
    case "setText":
      return `${w} ${w === "Text" ? "text" : "label"} → "${op.value.length > 40 ? `${op.value.slice(0, 39)}…` : op.value}"`;
    case "setTextStyle":
      return `${w} font → ${[op.fontSize !== undefined ? `size ${op.fontSize}` : "", op.fontWeight ?? "", op.lineHeight !== undefined ? `line height ${op.lineHeight}` : ""].filter(Boolean).join(", ")}`;
    case "setColor":
      return `${w} ${op.property === "color" ? "color" : "background"} → ${op.token ?? op.value?.toUpperCase()}`;
    case "setTokenValue":
      return `${op.token} value → ${op.value.toUpperCase()}`;
    case "setAlignment":
      return `${w} ${op.axis} axis → ${op.value}`;
    case "reorderChild":
      return `Move ${w} to position ${op.targetIndex + 1} in ${parent?.widgetType ?? "its parent"}`;
    case "moveWidget":
      return `Move ${w} into ${parent?.widgetType ?? "another widget"}${op.targetIndex > 0 ? ` at position ${op.targetIndex + 1}` : ""}`;
    case "setPosition":
      return `${op.width !== undefined || op.height !== undefined ? "Resize" : "Move"} ${w} → ${(["left", "top", "right", "bottom", "width", "height"] as const)
        .filter((e) => op[e] !== undefined)
        .map((e) => `${e} ${op[e]}`)
        .join(", ")}`;
    case "deleteWidget":
      return `Delete ${w}`;
    case "deleteWidgets":
      return `Delete ${op.widgetIds.length} widgets`;
    case "wrapWidgets":
      return `Wrap ${op.widgetIds.length} widgets with ${op.wrapper}`;
    case "unwrapWidget":
      return `Unwrap ${w}`;
    case "wrapWidget":
      return `Wrap ${w} with ${op.wrapper}`;
    case "insertWidget":
      return `Insert ${op.template === "component" ? op.className : op.template} into ${parent?.widgetType ?? w}`;
  }
}

/** Where a widget comes from: survives hot reloads, unlike runtime ids. */
export interface SourceKey {
  file: string;
  line: number;
  column: number;
  repeatIndex: number;
  /**
   * Lines shift during edits; the type keeps a stale lookup from latching onto
   * another widget. Omitted after structural edits (delete/wrap/…) where the
   * type at the new location is different.
   */
  widgetType?: string;
}

const samePath = (a: string, b: string) =>
  process.platform === "win32" ? path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase() : path.normalize(a) === path.normalize(b);

const fileKey = (file: string) => path.normalize(file).toLowerCase();

/** What a size change did besides the size itself. */
const expandedNote = (r: TransformResult) =>
  r.ok && r.expanded ? (r.expanded === "added" ? " (wrapped in Expanded)" : " (Expanded removed)") : "";

/** The label without the "all n" a shared widget adds: a batch says it once. */
const plainLabel = (p: PendingEdit) => p.label.replace(` · all ${p.shared}`, "");

/** A batch stopped by one operation: nothing of it is written. */
function refusedBatch(selected: WidgetRecord, label: string, index: number, error: Extract<TransformResult, { ok: false }>["error"]): PendingEdit {
  const message = `Nothing was written, because “${label}” was refused: ${error.message}`;
  return {
    computed: { document: undefined as never, version: 0, result: { ok: false, file: selected.source?.file ?? "", error: { code: error.code, message } } },
    selected,
    label,
    refused: { index, message: error.message },
  };
}

/** What VS Code reported as changed, or one block around the difference if that doesn't add up (line endings). */
function editsBetween(before: string, after: string, changes: readonly vscode.TextDocumentContentChangeEvent[]): SourceEdit[] {
  const edits = changes.map((c) => ({ offset: c.rangeOffset, length: c.rangeLength, replacement: c.text }));
  try {
    if (applyTextEdits(before, edits) === after) return edits;
  } catch {
    // Overlapping: fall through.
  }
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return [{ offset: start, length: before.length - start - end, replacement: after.slice(start, after.length - end) }];
}

export function sourceKeyOf(r: WidgetRecord): SourceKey | undefined {
  return r.source ? { ...r.source, repeatIndex: r.repeatIndex ?? 0, widgetType: r.widgetType } : undefined;
}

/** Finds the widget built by the same constructor call (and the same list position if repeated). */
export function findBySource(
  records: Iterable<WidgetRecord>,
  key: Pick<SourceKey, "file" | "line" | "column"> & Partial<Pick<SourceKey, "repeatIndex" | "widgetType">>,
) {
  let first: WidgetRecord | undefined;
  for (const r of records) {
    if (!r.source || r.source.line !== key.line || r.source.column !== key.column || !samePath(r.source.file, key.file)) {
      continue;
    }
    if (key.widgetType !== undefined && r.widgetType !== key.widgetType) continue;
    if ((r.repeatIndex ?? 0) === (key.repeatIndex ?? 0)) return r;
    first ??= r;
  }
  return first;
}

/**
 * The closest ancestor of [lostId] (in the previous tree) whose constructor
 * call is still in [next]. Repeated ancestors must match their list position.
 */
export function survivingAncestor(
  previous: ReadonlyMap<string, WidgetRecord>,
  lostId: string | undefined,
  next: Iterable<WidgetRecord>,
): WidgetRecord | undefined {
  const nextRecords = [...next];
  for (let id = lostId && previous.get(lostId)?.parentRuntimeId; id; id = previous.get(id)?.parentRuntimeId) {
    const ancestor = previous.get(id);
    const key = ancestor && sourceKeyOf(ancestor);
    if (!key) continue;
    const found = findBySource(nextRecords, key);
    if (found && (found.repeatIndex ?? 0) === key.repeatIndex) return found;
  }
  return undefined;
}

/** Owns the companion, the connection state and the editor panel. */
export class Controller implements vscode.Disposable {
  private companion: CompanionClient | undefined;
  private starting: Promise<CompanionClient> | undefined;
  private sdk: FlutterSdk | undefined;
  private panel: EditorPanel | undefined;
  private connection: ConnectionState = { mode: "none" };
  private records = new Map<string, WidgetRecord>();
  private rootIds: string[] = [];
  private selectedKey: SourceKey | undefined;
  private selectedId: string | undefined;
  private frameId = 0;
  private refreshing: Promise<void> | undefined;
  private refreshAgain = false;
  private applying = false;
  private reloadTimer: NodeJS.Timeout | undefined;
  private previewSeq = 0;
  private pendingPreview: (PendingEdit & { id: number }) | undefined;
  private history: HistoryItem[] = [];
  private historyCursor = 0;
  private historySeq = 0;
  /** Entries were dropped from the start of the history. */
  private historyTrimmed = false;
  private readonly asks = new HistoryAsks();
  private historyRun: Promise<Error | undefined> | undefined;
  /** Edits, undo and reloads one after another. */
  private turn: Promise<void> = Promise.resolve();
  /** The edit asked for last, until it is over. */
  private latestEdit: PendingWrite | undefined;
  private writingEdit: PendingWrite | undefined;
  /** When the app last finished a compile we know of (launch, attach, or any reload). */
  private lastReloadAt = 0;
  private treeTimeout = TREE_TIMEOUT_MS;
  /** Dart files saved since the running app last loaded its code. */
  private readonly savedFiles = new Set<string>();
  /** When each file a reload was made for had last been written. */
  private readonly reloadedAs = new Map<string, number>();
  private readonly dartCode = new DartCodeSessions();
  /** Runtime ids that had a screen rect in the last layout, and whether each was painted. One disappearing, or a screen being shown or covered, means the tree changed. */
  private laidOut = new Map<string, boolean>();
  private layoutBusy: Promise<void> | undefined;
  private stream: DeviceStream | undefined;
  private streamStarting = false;
  private streamState: StreamState = { status: "off" };
  private liveWanted = true;
  private videoSupport: { h264: boolean; detail: string } | undefined;
  /** Test hook: what the webview's decoder last reported. */
  readonly videoStats = { decoded: 0, errors: 0, width: 0, height: 0 };

  /** Rejected webview messages, kept for diagnostics and tests. */
  readonly rejectedMessages: string[] = [];
  /** How many times a webview reported `ready` (the bundle loaded under the CSP). */
  webviewReadyCount = 0;
  /** Test hooks: counters for automatic refreshes and device selections. */
  readonly stats = {
    autoRefreshes: 0,
    deviceSelections: 0,
    lastFrameMs: 0,
    lastTreeMs: 0,
    refreshes: 0,
    lastReloadMessage: "",
    layouts: 0,
    lastLayoutMs: 0,
    frameEvents: 0,
    frameScreenshots: 0,
    livePictures: 0,
    cellScreenshots: 0,
    previewReloadMs: 0,
  };
  /** Test hook: the last layout sent to the webview. */
  lastLayout: Extract<HostToWebview, { kind: "layout" }> | undefined;
  /** Test hook: the last preview sent to the webview. */
  lastPreview: { id: number; label: string; result: TransformResult } | undefined;
  /** Test hook: the buffer the engine was last asked to analyze, and the hash sent with it. */
  lastComputeRequest: { expectedSha256: string; content: string } | undefined;
  /** Text of the files read for the panel, as of their last change: what a document change is measured against. */
  private readonly sourceTexts = new Map<string, string>();
  /** Every `source` position sent to the webview, by file: a draft may wait on a widget of another screen. */
  private readonly sentPositions = new Map<string, Map<string, SourcePosition>>();
  /** Test hook: how many source inspections were sent, and the last warm elapsed time. */
  readonly inspectStats = { requests: 0, lastElapsedMs: 0 };
  private inspectSeq = 0;
  /** Where the selected widget's text is declared, from the last `sourceInfo`. */
  private textOrigin?: ValueOrigin & { runtimeId: string };
  private startedAt = 0;
  /** Stop App was used during the start. */
  private startStopped = false;
  private inspectTimer: NodeJS.Timeout | undefined;
  private readonly documentChanges: vscode.Disposable;
  private readonly configChanges: vscode.Disposable;
  private readonly libWatcher: vscode.FileSystemWatcher;
  /** Last sidebar index (absolute paths stay here; the webview gets ids and package-relative paths). */
  private symbols: Extract<ProjectSymbolsResult, { ok: true }> | undefined;
  private symbolsTimer: NodeJS.Timeout | undefined;
  private symbolsRun: Promise<void> | undefined;
  private symbolsAgain = false;
  /** Package Widgetloom launched, if it did. */
  private launchedProject: string | undefined;
  /** Files of the last edit whose hot reload failed; Retry reload makes sure the tool sees them. */
  private unreloadedFiles: readonly string[] = [];

  // ---- component canvas (Phase 7 S5)
  /** Which canvas the panel shows: the running app, or the @Preview cells. */
  private canvasMode: "app" | "components" = "app";
  private previewer: Previewer | undefined;
  private previewCompanion: CompanionClient | undefined;
  private previewStarting: Promise<void> | undefined;
  private componentState: ComponentCanvasState = { open: false, status: "off", cells: [], groups: [], surface: { w: 0, h: 0 } };
  /** Cell facts (name, group, size…) by the cell root's source location: unchanged across reloads. */
  private readonly cellFacts = new Map<string, CellFacts>();
  private cellFrameId = 0;
  /** The app canvas's selection, restored on "Back to main canvas". */
  private appSelectedKey: SourceKey | undefined;
  private previewFrameWaiters: (() => void)[] = [];
  private lastPreviewFrameAt = 0;

  // ---- what the app reports about itself
  private readonly appErrors = new AppErrorWatch();
  private readonly previewErrors = new AppErrorWatch();
  /** What the app last said about being drawn. */
  private appState: AppState | undefined;
  private stale: StalePicture | undefined;
  /** Why the last request for widget positions failed. */
  private layoutError: string | undefined;
  /** The last request for the tree failed, so the widgets we know may be from before a change. */
  private treeOld = false;
  private pictures = 0;
  private staleTimer: NodeJS.Timeout | undefined;
  private staleTries = 0;
  /** Bumped when the canvas shows another app: answers about the old one are dropped. */
  private pictureEpoch = 0;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.OutputChannel,
  ) {
    this.dartCode.onDidAdd((s) => {
      this.log.appendLine(`[dart-code] session "${s.name}" at ${s.vmServiceUri}`);
      if (this.panel && this.autoAttachEnabled && this.connection.mode === "none" && !this.connection.busy) {
        void this.attachToDartSession(s).catch((e) => this.log.appendLine(`[dart-code] attach failed: ${errorMessage(e)}`));
      }
    });
    this.dartCode.onDidRemove((s) => {
      if (this.connection.debugSession === s.name) {
        this.setConnection({ mode: "none" });
        this.clearTree();
      }
    });
    this.configChanges = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("widgetloom.previewBeforeApply")) this.postSettings();
    });
    this.libWatcher = vscode.workspace.createFileSystemWatcher("**/lib/**/*.dart");
    const onLibChange = (uri: vscode.Uri) => {
      if (!this.symbols || isWithin(this.symbols.packageRoot, uri.fsPath)) this.scheduleSymbols();
    };
    this.libWatcher.onDidChange((uri) => {
      if (this.connection.mode === "launched" && !this.isReloaded(uri.fsPath)) this.savedFiles.add(uri.fsPath);
      onLibChange(uri);
    });
    this.libWatcher.onDidCreate(onLibChange);
    this.libWatcher.onDidDelete(onLibChange);
    this.documentChanges = vscode.workspace.onDidChangeTextDocument((e) => {
      this.followSource(e);
      const selected = this.selectedId ? this.records.get(this.selectedId) : undefined;
      if (!selected?.source) return;
      let selectedPath: string;
      try {
        selectedPath = this.workspaceUri(selected.source.file).fsPath;
      } catch {
        return;
      }
      if (e.document.uri.fsPath !== selectedPath) return;
      const runtimeId = this.selectedId!;
      // Drop an in-flight classification of the buffer from before this edit.
      this.inspectSeq += 1;
      this.post({ kind: "sourcePhase", runtimeId, phase: "stale" });
      clearTimeout(this.inspectTimer);
      this.inspectTimer = setTimeout(() => {
        if (this.selectedId === runtimeId) void this.inspectSource(runtimeId);
      }, 200);
    });
  }

  /** Test hook: current widget records. */
  get widgetRecords(): WidgetRecord[] {
    return [...this.records.values()];
  }

  /** Test hook: root ids of the current tree. */
  get widgetRootIds(): string[] {
    return this.rootIds;
  }

  get selectedRuntimeId(): string | undefined {
    return this.selectedId;
  }

  get connectionState(): ConnectionState {
    return this.connection;
  }

  get dartCodeSessions(): DartDebugSession[] {
    return this.dartCode.all;
  }

  /** The companion whose inspector the canvas shows: the app's, or the previewer's. */
  private get runtime(): CompanionClient | undefined {
    return this.canvasMode === "components" ? this.previewCompanion : this.companion;
  }

  /** Whether the canvas has a running app to read a tree from. */
  private get runtimeConnected(): boolean {
    if (this.canvasMode === "components") return this.componentState.status === "ready" && !!this.previewCompanion?.isRunning;
    return this.connection.mode !== "none" && !!this.companion;
  }

  /** Test hook: the component canvas as last sent to the webview. */
  get componentCanvas(): { mode: "app" | "components"; state: ComponentCanvasState } {
    return { mode: this.canvasMode, state: this.componentState };
  }

  private get previewBeforeApply(): boolean {
    return vscode.workspace.getConfiguration("widgetloom").get<boolean>("previewBeforeApply", false);
  }

  private postSettings(): void {
    this.post({ kind: "settings", previewBeforeApply: this.previewBeforeApply });
  }

  private get autoAttachEnabled(): boolean {
    return vscode.workspace.getConfiguration("widgetloom").get<boolean>("autoAttachToDartCode", true);
  }

  // ---------------------------------------------------------------- companion

  findSdk(): FlutterSdk {
    const sdk = (this.sdk ??= findFlutterSdk() ?? undefined);
    if (!sdk) {
      throw new Error(
        "Flutter SDK not found. Set widgetloom.flutterSdkPath, dart.flutterSdkPath or FLUTTER_ROOT, or put flutter on PATH.",
      );
    }
    return sdk;
  }

  async ensureCompanion(): Promise<CompanionClient> {
    if (this.companion?.isRunning) return this.companion;
    this.starting ??= (async () => {
      const sdk = this.findSdk();
      this.log.appendLine(`[sdk] ${sdk.root} (from ${sdk.source})`);
      const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? this.context.extensionPath;
      const { client } = await CompanionClient.start(this.context.extensionPath, sdk, cwd, this.log);
      client.onNotification((n) => {
        switch (n.method) {
          case "session.log":
            if (n.params.message) this.log.appendLine(`[app] ${n.params.message}`);
            this.onStartEvent(n.params.event, n.params.message);
            return;
          case "session.exited":
            this.log.appendLine(`[app] exited (${n.params.exitCode})`);
            this.setConnection({ mode: "none" });
            if (this.canvasMode === "app") this.clearTree();
            return;
          case "app.error":
            this.onAppError(this.appErrors, n.params);
            return;
          case "app.reloaded":
            this.appErrors.reloaded();
            if (this.canvasMode === "app") this.onAppReloaded();
            else this.lastReloadAt = Math.max(this.lastReloadAt, Date.now());
            return;
          case "app.frame":
            if (this.canvasMode === "app") this.onAppFrame();
            return;
          case "app.picture":
            this.onLivePicture(n.params);
            return;
          case "app.pictureEnd":
            this.livePictures = false;
            // One sharp picture, and the outlines that belong to it.
            if (this.canvasMode === "app") void this.repaint();
            return;
          case "inspector.deviceSelection":
            void this.onDeviceSelection(n.params).catch((e) => this.log.appendLine(`[device] ${errorMessage(e)}`));
            return;
        }
      });
      client.onExit(() => {
        this.companion = undefined;
        this.setConnection({ mode: "none" });
      });
      this.companion = client;
      return client;
    })().finally(() => (this.starting = undefined));
    return this.starting;
  }

  // ----------------------------------------------------------------- commands

  async startApp(): Promise<void> {
    const projectDir = await pickFlutterProject();
    if (!projectDir) return;
    const companion = await this.ensureCompanion();
    const devices = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Widgetloom: looking for devices" },
      () => companion.request("devices.list", {}),
    );
    if (devices.length === 0) {
      void vscode.window.showWarningMessage("Widgetloom: no devices found. Start an emulator or connect a device.");
      return;
    }
    const pick =
      devices.length === 1
        ? devices[0]
        : (
            await vscode.window.showQuickPick(
              devices.map((d) => ({ label: d.name, description: `${d.id} · ${d.platform}`, device: d })),
              { title: "Widgetloom: run on which device?" },
            )
          )?.device;
    if (!pick) return;
    await this.launch(projectDir, pick.id, pick.name);
  }

  async launch(projectDir: string, deviceId: string, deviceName = deviceId): Promise<void> {
    const companion = await this.ensureCompanion();
    this.launchedProject = projectDir;
    this.openEditor({ autoAttach: false });
    this.startedAt = Date.now();
    this.startStopped = false;
    this.setConnection({ mode: "none", busy: `Starting app on ${deviceName}…`, starting: { step: "Starting the Flutter tools…", elapsedMs: 0 } });
    try {
      const status = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Widgetloom: starting ${path.basename(projectDir)} on ${deviceName}`,
        },
        () => companion.request("session.start", { projectDir, deviceId }),
      );
      this.setConnection({ mode: status.mode, deviceId: status.deviceId });
      await this.firstRefresh();
    } catch (e) {
      // An app that runs stays connected: Refresh tries again, and Stop App can end it.
      if (!this.runtimeConnected) this.setConnection({ mode: "none" });
      // Stopped on purpose: nothing went wrong.
      if (this.startStopped) return;
      throw e;
    }
  }

  /**
   * The first look at an app that just started. On a busy computer the first
   * answer can take very long, and the app is fine: it is asked again.
   */
  private async firstRefresh(): Promise<void> {
    const connection = this.connection;
    this.treeTimeout = FIRST_TREE_TIMEOUT_MS;
    try {
      for (let tries = 1; ; tries++) {
        try {
          await this.refresh();
          break;
        } catch (e) {
          this.log.appendLine(`[start] first look ${tries} of ${FIRST_TREE_TRIES}: ${errorMessage(e)}`);
          // Stopped or gone meanwhile.
          if (!this.runtimeConnected || tries === FIRST_TREE_TRIES) throw e;
          this.connection = { ...connection, busy: "Your app is starting…", starting: { step: SLOW_ANSWER_STEP, elapsedMs: Date.now() - this.startedAt } };
          this.post({ kind: "connection", state: this.connection });
          await new Promise((r) => setTimeout(r, FIRST_TREE_PAUSE_MS));
          if (!this.runtimeConnected) throw e;
        }
      }
    } finally {
      this.treeTimeout = TREE_TIMEOUT_MS;
      if (this.runtimeConnected && this.connection.starting) this.setConnection(connection);
    }
  }

  /** The canvas says what a start is at. Only the words change: nothing is reset, as `setConnection` does. */
  private onStartEvent(event: string, message?: string): void {
    const now = this.connection.starting;
    const step = now && startStep(event, message);
    if (!step || step === now.step || now.step === NO_PICTURE_STEP) return;
    if (now.step === LAST_START_STEP && step !== NO_PICTURE_STEP) return;
    this.connection = { ...this.connection, starting: { step, elapsedMs: Date.now() - this.startedAt } };
    this.post({ kind: "connection", state: this.connection });
  }

  /** Connect: pick a Dart-Code debug session, or enter a VM Service URI. */
  async connect(uri?: string, debugSession?: string, deviceId?: string): Promise<void> {
    let input = uri;
    if (!input) {
      const sessions = this.dartCode.all;
      if (sessions.length > 0) {
        const manual = { label: "$(link) Enter a VM Service URI…", session: undefined as DartDebugSession | undefined };
        const pick = await vscode.window.showQuickPick(
          [
            ...sessions.map((s) => ({ label: `$(debug) ${s.name}`, description: "Dart-Code debug session", session: s })),
            manual,
          ],
          { title: "Widgetloom: connect to a running app" },
        );
        if (!pick) return;
        if (pick.session) return this.attachToDartSession(pick.session);
      }
      input = await vscode.window.showInputBox({
        title: "Widgetloom: connect to a running app",
        prompt: "VM Service URI printed by `flutter run` (localhost only)",
        placeHolder: "http://127.0.0.1:12345/abcd=/",
        validateInput: (v) => (normalizeVmServiceUri(v) ? undefined : "Enter a localhost http:// or ws:// VM Service URI"),
      });
    }
    if (!input) return;
    const wsUri = normalizeVmServiceUri(input);
    if (!wsUri) throw new Error("Only localhost VM Service URIs are accepted.");
    const companion = await this.ensureCompanion();
    this.openEditor({ autoAttach: false });
    this.startedAt = Date.now();
    this.startStopped = false;
    this.setConnection({ mode: "none", busy: debugSession ? `Attaching to ${debugSession}…` : "Connecting…" });
    try {
      const status = await companion.request("session.attach", { wsUri });
      this.setConnection({ mode: status.mode, debugSession, deviceId });
      await this.firstRefresh();
    } catch (e) {
      if (!this.runtimeConnected) this.setConnection({ mode: "none" });
      if (this.startStopped) return;
      throw e;
    }
  }

  attachToDartSession(session: DartDebugSession): Promise<void> {
    return this.connect(session.vmServiceUri, session.name, session.deviceId);
  }

  async stopApp(): Promise<void> {
    if (!this.companion) return;
    this.startStopped = !!this.connection.starting;
    await this.companion.request("session.stop", {});
    this.setConnection({ mode: "none" });
    this.clearTree();
  }

  async toggleDeviceSelect(enabled = !this.connection.deviceSelect): Promise<boolean> {
    if (this.connection.mode === "none" || !this.companion) throw new Error("No app is running. Start your app first.");
    const r = await this.companion.request("inspector.setSelectMode", { enabled });
    this.setConnection({ ...this.connection, deviceSelect: r.enabled });
    return r.enabled;
  }

  openEditor({ autoAttach = true }: { autoAttach?: boolean } = {}): EditorPanel {
    if (!this.panel) {
      this.panel = new EditorPanel(this.context.extensionUri, (msg) => this.handleWebviewMessage(msg));
      this.panel.onDidDispose(() => {
        this.panel = undefined;
        this.showLive([]);
        this.stopStream();
      });
      const latest = this.dartCode.all.at(-1);
      if (autoAttach && latest && this.autoAttachEnabled && this.connection.mode === "none" && !this.connection.busy) {
        void this.attachToDartSession(latest).catch((e) => this.log.appendLine(`[dart-code] attach failed: ${errorMessage(e)}`));
      }
    } else {
      this.panel.reveal();
    }
    return this.panel;
  }

  get panelOpen(): boolean {
    return this.panel !== undefined;
  }

  // --------------------------------------------------------------- tree/frame

  /** Reloads tree + frame and re-selects the previously selected widget by source location. */
  refresh(): Promise<void> {
    if (!this.runtimeConnected) return Promise.resolve();
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.refreshAgain = false;
        await this.refreshOnce();
      } while (this.refreshAgain);
    })().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private screenSeq = 0;
  /** Clicks on widgets. A screen that opens later does not take the selection from a newer one. */
  private pickSeq = 0;

  /** Screens list: opens the source, and shows the screen in the app where that is certain (see openScreen.ts). */
  private async openScreen(symbolId: string): Promise<void> {
    const seq = ++this.screenSeq;
    const picks = this.pickSeq;
    const screen = this.symbols?.screens.find((s) => s.id === symbolId);
    await this.revealSymbol(symbolId);
    if (!screen) return;
    const result = await openScreen(screen, {
      screens: this.symbols!.screens,
      ownClasses: this.symbols!.components.map((c) => c.name),
      state: () => ({
        connected: this.runtimeConnected,
        starting: !!this.connection.busy,
        components: this.canvasMode === "components",
        deviceSelect: !!this.connection.deviceSelect,
        // An undo walks through the files before the app reloads.
        applying: this.applying || !!this.writingEdit || !!this.historyRun,
        drawing: this.appState?.frames !== false,
      }),
      superseded: () => seq !== this.screenSeq,
      tree: () => ({ records: this.records, rects: this.lastLayout?.rects ?? {} }),
      refresh: () => this.refresh(),
      tabRoute: (params) => this.companion!.request("inspector.tabRoute", params),
      tap: (x, y) => this.tapApp(x, y),
    });
    if (!result) return;
    if (result.runtimeId && picks === this.pickSeq && this.records.has(result.runtimeId)) await this.select(result.runtimeId);
    this.post({ kind: "screenOpened", symbolId, showing: result.showing, text: result.text });
  }

  /** Interact tool: the tap goes to the app itself (gesture arena and all), then the canvas catches up. */
  private async tapApp(x: number, y: number): Promise<void> {
    if (!this.runtimeConnected || this.canvasMode === "components") return;
    // Whatever goes wrong from here on may be the tap's doing, not the last edit's.
    this.appErrors.stopLate();
    const stopWatching = this.expectPicture();
    try {
      try {
        await this.runtime!.request("inspector.tap", { x, y });
      } catch (e) {
        this.post({ kind: "error", message: `The app did not get the tap: ${errorMessage(e)}` });
        this.markStale("noAnswer");
        return;
      }
      await new Promise((r) => setTimeout(r, 450));
      await this.refresh();
    } finally {
      stopWatching();
    }
  }

  // ------------------------------------------------------- is the picture old

  /** Test hook: what the canvas says about its picture. */
  get stalePicture(): StalePicture | undefined {
    return this.stale;
  }

  /**
   * After a tap: the canvas has to get a new picture soon, or say that it is
   * old. An app that says it is being drawn gets longer: it is only slow.
   */
  private expectPicture(): () => void {
    if (this.streamLive) return () => {};
    const { pictures, pictureEpoch } = this;
    const late = () => {
      if (this.pictures === pictures && this.pictureEpoch === pictureEpoch && this.runtimeConnected) this.markStale("noAnswer");
    };
    let timer = setTimeout(late, TAP_PICTURE_MS);
    let stopped = false;
    void this.probeApp().then((s) => {
      if (stopped || !s?.frames) return;
      clearTimeout(timer);
      timer = setTimeout(late, PICTURE_TIMEOUT_MS + TAP_PICTURE_MS);
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  /** Asks the app whether it is being drawn. Never throws; undefined: no answer. */
  private async probeApp(): Promise<AppState | undefined> {
    // The previewer's window is often hidden on purpose; its cells report their own failures.
    if (this.canvasMode === "components" || !this.runtimeConnected) return undefined;
    const epoch = this.pictureEpoch;
    try {
      const state = await withTimeout(this.runtime!.request("inspector.appState", {}), TAP_PICTURE_MS - 200, "no answer");
      if (epoch !== this.pictureEpoch) return undefined;
      this.noteAppState(state);
      return state;
    } catch {
      return undefined;
    }
  }

  private noteAppState(state: AppState): void {
    this.appState = state;
    if (!state.frames) this.markStale("hidden");
    // Live video is always the device's own picture; only the app being behind another one makes it wrong.
    else if (this.stale?.reason === "hidden" && this.streamLive) this.clearStale();
  }

  private markStale(reason: StalePicture["reason"], detail?: string): void {
    // Being hidden explains every other failure.
    if (this.stale?.reason === "hidden" && this.appState?.frames === false) return this.retryPicture();
    const text = staleText(reason, this.appState, detail);
    if (this.stale?.text !== text) {
      this.log.appendLine(`[picture] out of date: ${reason}${detail ? ` (${detail})` : ""}`);
      this.stale = { reason, text };
      this.post({ kind: "picture", stale: this.stale });
    }
    this.retryPicture();
  }

  private clearStale(): void {
    clearTimeout(this.staleTimer);
    this.staleTimer = undefined;
    this.staleTries = 0;
    if (!this.stale) return;
    this.stale = undefined;
    this.log.appendLine("[picture] up to date again");
    this.post({ kind: "picture" });
  }

  /** Another app, or none: nothing said about the old picture holds. */
  private resetPicture(): void {
    this.pictureEpoch++;
    this.appState = undefined;
    this.layoutError = undefined;
    this.treeOld = false;
    this.clearStale();
  }

  /** While the picture is old, looks now and then whether the app is back: it doesn't always say so. */
  private retryPicture(): void {
    if (this.staleTimer || !this.panel) return;
    const epoch = this.pictureEpoch;
    this.staleTimer = setTimeout(async () => {
      this.staleTries++;
      const state = await this.probeApp();
      if (epoch !== this.pictureEpoch) return;
      this.staleTimer = undefined;
      if (!this.stale || !this.runtimeConnected) return;
      if (this.canvasMode === "components" || state?.frames) await this.repaint(true);
      if (this.stale && epoch === this.pictureEpoch) this.retryPicture();
    }, Math.min(STALE_RETRY_MS * 1.5 ** Math.max(0, this.staleTries - 5), STALE_RETRY_MAX_MS));
  }

  /** Sends a picture of the app, or says that the one on the canvas is old. */
  private async sendPicture(): Promise<void> {
    const root = this.rootIds[0];
    if (!root || this.streamLive) {
      if (this.layoutError !== undefined) this.markStale("layout", this.layoutError);
      else if (this.stale && this.streamLive && this.appState?.frames !== false) this.clearStale();
      return;
    }
    const runtime = this.runtime!;
    const epoch = this.pictureEpoch;
    const n = this.pictures;
    const show = (shot: { pngBase64: string; logicalWidth: number; logicalHeight: number; elapsedMs: number }) => {
      if (this.livePictures) return;
      this.stats.lastFrameMs = shot.elapsedMs;
      this.pictures++;
      this.post({ kind: "frame", frame: { frameId: ++this.frameId, ...shot } });
      if (this.appState?.frames === false) this.markStale("hidden");
      else if (this.layoutError !== undefined) this.markStale("layout", this.layoutError);
      else this.clearStale();
    };
    const shot = runtime.request("inspector.screenshot", { runtimeId: root, pixelRatio: 1.5 });
    try {
      const wait = this.appState?.frames === false ? HIDDEN_PICTURE_TIMEOUT_MS : PICTURE_TIMEOUT_MS;
      const first = await Promise.race([shot, new Promise<undefined>((r) => setTimeout(r, wait, undefined))]);
      if (epoch !== this.pictureEpoch) return;
      if (first) return show(first);
      this.markStale("noAnswer");
      // It may still come, unless a newer one did.
      shot.then(
        (late) => epoch === this.pictureEpoch && this.pictures === n && show(late),
        (e) => this.log.appendLine(`[frame] ${errorMessage(e)}`),
      );
    } catch (e) {
      this.log.appendLine(`[frame] ${errorMessage(e)}`);
      if (epoch === this.pictureEpoch) this.markStale("failed", errorMessage(e));
    }
  }

  // ------------------------------------------------------------ live values

  private liveNext: LiveValue[] | undefined;
  private liveSending = false;
  private liveShown = 0;
  /** Chrome is sending its own pictures, during a live change. */
  private livePictures = false;

  /** Shows [values] in the app, only the latest when they come faster than it draws. */
  private showLive(values: LiveValue[]): void {
    this.liveNext = values;
    if (!this.liveSending) void this.sendLive();
  }

  private async sendLive(): Promise<void> {
    this.liveSending = true;
    try {
      while (this.liveNext) {
        const values = this.liveNext;
        this.liveNext = undefined;
        const companion = this.companion;
        // Nothing to show and nothing to put back.
        if (!companion || this.connection.mode === "none" || (values.length === 0 && this.liveShown === 0)) continue;
        // Before the answer: a late one may have been shown all the same, and then has to go back.
        if (values.length > 0) this.liveShown = values.length;
        try {
          const r = await companion.request("inspector.live", { values });
          this.liveShown = values.length;
          if (r.shown < values.length) this.log.appendLine(`[live] ${r.shown} of ${values.length} values can be shown before they are written`);
        } catch (e) {
          // It is only a look ahead: the change itself is written as always.
          this.log.appendLine(`[live] ${errorMessage(e)}`);
        }
      }
    } finally {
      this.liveSending = false;
    }
  }

  private onLivePicture(p: { jpegBase64: string; logicalWidth: number; logicalHeight: number }): void {
    // While a change is written the canvas keeps what it shows until the new code runs.
    if (this.canvasMode !== "app" || this.applying || this.streamLive || this.rootIds.length === 0) return;
    this.livePictures = true;
    this.pictures++;
    this.stats.livePictures++;
    this.post({ kind: "frame", frame: { frameId: ++this.frameId, pngBase64: p.jpegBase64, jpeg: true, logicalWidth: p.logicalWidth, logicalHeight: p.logicalHeight } });
    if (this.stale) this.clearStale();
  }

  // -------------------------------------------------------------- app errors

  private onAppError(watch: AppErrorWatch, e: AppErrorInfo): void {
    this.log.appendLine(`[app error] ${e.library ? `${e.library}: ` : ""}${e.summary}${e.widget ? ` (${e.widget}${e.file ? ` ${e.file}:${e.line ?? ""}` : ""})` : ""}`);
    watch.add(e);
  }

  /** What the app reports after a change, and a follow-up if something new arrives just after. */
  private appErrorAfter(watch: AppErrorWatch, reloadError: string | undefined, action?: EditAction, label = "", steps?: number) {
    if (reloadError !== undefined) {
      watch.notReloaded();
      return undefined;
    }
    const error = watch.outcome();
    if (!error?.fresh && action) watch.watchLate(LATE_ERROR_MS, (late) => this.post({ kind: "appError", action, label, error: late, ...(steps === undefined ? {} : { steps }) }));
    return error;
  }

  /** Refreshes after a write. The write and the reload stand whatever happens here, so it is reported on the canvas instead. */
  private async refreshAfterChange(): Promise<void> {
    try {
      await this.refresh();
    } catch (e) {
      this.log.appendLine(`[refresh] ${errorMessage(e)}`);
      this.markStale("failed", errorMessage(e));
    }
  }

  private async refreshOnce(): Promise<void> {
    const components = this.canvasMode === "components";
    this.treeOld = true;
    const tree = await withTimeout(this.runtime!.request("inspector.tree", {}), this.treeTimeout, `The app did not answer within ${this.treeTimeout / 1000} s.`);
    this.treeOld = false;
    if (components) tree.records = tree.records.map(asPreviewCellRecord);
    this.stats.refreshes++;
    this.stats.lastTreeMs = tree.elapsedMs;
    const previous = this.records;
    this.records = new Map(tree.records.map((r) => [r.runtimeId, r]));
    this.rootIds = tree.rootIds;
    this.rememberPositions(tree.records);
    this.post({ kind: "widgetTree", records: tree.records, rootIds: tree.rootIds });
    if (!this.symbols && tree.records.length > 0) this.scheduleSymbols(0);
    this.laidOut.clear();
    await this.refreshLayout().catch((e) => this.log.appendLine(`[layout] ${errorMessage(e)}`));
    if (components) {
      await this.refreshCells().catch((e) => {
        this.log.appendLine(`[components] ${errorMessage(e)}`);
        this.markStale("failed", errorMessage(e));
      });
    } else await this.sendPicture();
    if (this.selectedKey) {
      const again = findBySource(this.records.values(), this.selectedKey);
      if (again) {
        await this.select(again.runtimeId);
      } else if (this.records.size > 0) {
        // An empty tree is a restart in progress: keep the key and try again next refresh.
        const ancestor = survivingAncestor(previous, this.selectedId, this.records.values());
        const widgetType = (this.selectedId && previous.get(this.selectedId)?.widgetType) ?? this.selectedKey.widgetType;
        this.selectedId = undefined;
        this.selectedKey = undefined;
        this.post({ kind: "selectionLost", widgetType, ancestorRuntimeId: ancestor?.runtimeId });
        if (ancestor) await this.select(ancestor.runtimeId);
      } else {
        this.selectedId = undefined;
      }
    }
  }

  private onAppReloaded(): void {
    this.lastReloadAt = Math.max(this.lastReloadAt, Date.now());
    if (this.applying) return;
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.stats.autoRefreshes++;
      void this.refresh().catch((e) => this.log.appendLine(`[refresh] ${errorMessage(e)}`));
    }, 300);
  }

  /**
   * Screen rects for every widget in the tree. Returns true if a widget that
   * was on screen has gone (e.g. scrolled away and disposed), or if one
   * started or stopped being painted (another tab, a route on top): the tree
   * itself changed, and a new route's widgets are not in our records yet.
   */
  private async refreshLayout(): Promise<boolean> {
    const runtime = this.runtime;
    if (!runtime || this.records.size === 0) return false;
    const ids = [...this.records.keys()];
    const components = this.canvasMode === "components";
    let r: Awaited<ReturnType<Controller["previewRects"]>>;
    try {
      r = components
        ? await this.previewRects(runtime, ids)
        : await withTimeout(runtime.request("inspector.rects", { runtimeIds: ids }), RECTS_TIMEOUT_MS, `no answer within ${RECTS_TIMEOUT_MS / 1000} s`);
      this.layoutError = undefined;
    } catch (e) {
      // Said on the canvas when the picture is, or fails to be, updated.
      this.layoutError = errorMessage(e);
      throw e;
    }
    if (r.app && !components) this.noteAppState(r.app);
    this.stats.layouts++;
    this.stats.lastLayoutMs = r.elapsedMs;
    const now = new Map(Object.entries(r.rects).map(([id, l]) => [id, l.painted !== false]));
    const lost = [...this.laidOut].some(([id, painted]) => now.get(id) !== painted);
    this.laidOut = now;
    let rects = r.rects;
    if (this.canvasMode === "components") {
      this.previewRawRects = r.rects;
      this.cellFactsSnapshot = await this.ensureCellFacts();
      rects = this.placeCells();
    }
    this.lastLayout = {
      kind: "layout",
      rects,
      view: { devicePixelRatio: r.devicePixelRatio, physicalWidth: r.physicalWidth, physicalHeight: r.physicalHeight },
    };
    this.post(this.lastLayout);
    return lost;
  }

  /** The app drew new frames (scrolling, animations, typing): update rects, and the screenshot unless video is live. */
  private onAppFrame(): void {
    this.stats.frameEvents++;
    // Chrome sends its own pictures now, and one repaint follows them.
    if (this.livePictures) return;
    if (this.connection.mode !== "none") void this.repaint();
  }

  /** New rects and a new picture, unless something that brings both is already under way. */
  private repaint(retry = false): Promise<void> {
    if (this.applying || this.refreshing || this.layoutBusy || !this.panel) return Promise.resolve();
    if (this.canvasMode === "components") return this.repaintCells();
    this.layoutBusy = (async () => {
      let changed = false;
      try {
        changed = await this.refreshLayout();
      } catch (e) {
        this.log.appendLine(`[layout] ${errorMessage(e)}`);
      }
      if (changed || (retry && this.treeOld)) {
        this.stats.autoRefreshes++;
        await this.refresh();
        return;
      }
      if (this.rootIds[0] && !this.streamLive) this.stats.frameScreenshots++;
      await this.sendPicture();
    })()
      .catch((e) => {
        this.log.appendLine(`[layout] ${errorMessage(e)}`);
        this.markStale("failed", errorMessage(e));
      })
      .finally(() => (this.layoutBusy = undefined));
    return this.layoutBusy;
  }

  // ------------------------------------------------------------------ video

  private get streamLive(): boolean {
    return this.streamState.status === "live";
  }

  /** Test hook. */
  get liveStream(): { state: StreamState; chunks: number; serial?: string; support?: { h264: boolean; detail: string } } {
    return { state: this.streamState, chunks: this.stream?.chunks ?? 0, serial: this.stream?.serial, support: this.videoSupport };
  }

  /** Test hook: what each pointer-down of the last replay landed on. */
  lastTestInput: string[] | undefined;

  /** Test hook: replays pointer input on the webview canvas, at app (logical) coordinates. */
  simulateCanvasInput(events: CanvasPointerEvent[]): void {
    this.lastTestInput = undefined;
    this.post({ kind: "testInput", events });
  }

  private postStream(state: StreamState): void {
    this.streamState = state;
    this.post({ kind: "stream", state });
  }

  /** Starts the device video if wanted, possible (WebCodecs H.264 in the webview, an Android device) and not running. */
  private async maybeStartStream(): Promise<void> {
    if (this.stream || this.streamStarting || !this.liveWanted || !this.panel || !this.videoSupport) return;
    if (this.connection.mode === "none" || this.connection.busy) return;
    if (!this.videoSupport.h264) {
      return this.postStream({
        status: "unavailable",
        reason: `This editor can't play live video (${this.videoSupport.detail}). You see pictures of the app instead.`,
      });
    }
    this.streamStarting = true;
    try {
      const adb = findAdb();
      if (!adb) {
        return this.postStream({
          status: "unavailable",
          reason: "Live video needs the Android SDK tools (adb), which were not found. You see pictures of the app instead.",
        });
      }
      const serials = await adbDevices(adb).catch(() => [] as string[]);
      const wanted = this.connection.deviceId;
      const serial = wanted ? serials.find((s) => s === wanted) : serials.length === 1 ? serials[0] : undefined;
      if (!serial) {
        return this.postStream({
          status: "unavailable",
          reason: wanted
            ? `Live video works for Android devices; adb doesn't list ${wanted}. Showing inspector screenshots instead.`
            : "Couldn't tell which Android device runs the app. Showing inspector screenshots instead.",
        });
      }
      const stream = new DeviceStream(
        adb,
        serial,
        (state) => {
          if (this.stream !== stream) return;
          this.postStream(state);
          if (state.status === "error") {
            this.stream = undefined;
            void this.refresh().catch(() => {});
          }
        },
        (chunk) => this.post({ kind: "videoChunk", ...chunk }),
        (line) => this.log.appendLine(line),
      );
      this.stream = stream;
      await stream.start();
      this.log.appendLine(`[stream] ${serial}: ${JSON.stringify(stream.state)}`);
    } catch (e) {
      this.stream?.stop();
      this.stream = undefined;
      this.postStream({ status: "error", reason: errorMessage(e) });
    } finally {
      this.streamStarting = false;
    }
  }

  private stopStream(): void {
    const stream = this.stream;
    this.stream = undefined;
    stream?.stop();
    if (this.streamState.status !== "off") this.postStream({ status: "off" });
  }

  private async setLive(enabled: boolean): Promise<void> {
    this.liveWanted = enabled;
    if (enabled) return this.maybeStartStream();
    this.stopStream();
    await this.refresh();
  }

  private async onDeviceSelection(at: CompanionNotifications["inspector.deviceSelection"]): Promise<void> {
    if (!at.file || !at.line || !at.column) return;
    const key = { file: at.file, line: at.line, column: at.column };
    let record = findBySource(this.records.values(), key);
    if (!record) {
      await this.refresh();
      record = findBySource(this.records.values(), key);
    }
    if (!record) {
      this.log.appendLine(`[device] no widget in the tree for ${at.file}:${at.line}:${at.column}`);
      return;
    }
    this.stats.deviceSelections++;
    await this.select(record.runtimeId, { fromDevice: true });
  }

  private clearTree(): void {
    this.records.clear();
    this.rootIds = [];
    this.selectedId = undefined;
    this.selectedKey = undefined;
    this.post({ kind: "widgetTree", records: [], rootIds: [] });
  }

  private setConnection(state: ConnectionState): void {
    if (state.mode === "none") {
      this.livePictures = false;
      this.liveShown = 0;
    }
    if (state.mode === "none") {
      this.appErrors.reset();
      if (this.canvasMode === "app") this.resetPicture();
    }
    if (state.mode !== "none" && this.connection.mode === "none") {
      this.lastReloadAt = Date.now();
      this.savedFiles.clear();
    }
    this.connection = state;
    this.post({ kind: "connection", state });
    if (state.mode === "none") this.stopStream();
    else if (!state.busy) void this.maybeStartStream();
  }

  private post(message: HostToWebview): void {
    if (message.kind === "applied") this.trace(`→ applied ${message.result.ok ? "ok" : message.result.error.code}${message.appError ? ` ${message.appError.fresh ? "new" : "old"} app error ${message.appError.summary}` : ""}`);
    if (message.kind === "appError") this.trace(`→ appError ${message.error.summary}`);
    if (message.kind === "picture") this.trace(`→ picture ${message.stale?.reason ?? "current"}`);
    if (message.kind === "error") this.trace(`→ error ${message.message}`);
    if (message.kind === "transaction") this.trace(`→ transaction ${message.phase}${message.history ? ` ${message.history.action} ${message.history.step}/${message.history.of}` : ""}`);
    if (message.kind === "historyNotice") this.trace(`→ historyNotice ${message.message}`);
    if (message.kind === "settings") this.trace(`→ settings previewBeforeApply=${message.previewBeforeApply}`);
    if (message.kind === "projectSymbols") this.trace(`→ projectSymbols ${message.symbols?.components.length ?? "none"}${message.error ? ` error ${message.error}` : ""}`);
    if (message.kind === "projectComponents") this.trace(`→ projectComponents ${message.components.length}${message.error ? ` error ${message.error}` : ""}`);
    this.panel?.post(message);
  }

  /** Test hook: recent webview traffic that matters for edits (newest last). */
  readonly messageTrace: string[] = [];

  private trace(line: string): void {
    this.messageTrace.push(line);
    if (this.messageTrace.length > 40) this.messageTrace.shift();
  }

  // ----------------------------------------------------------------- webview

  /** Entry point for every message from the webview: validated first. */
  async handleWebviewMessage(raw: unknown): Promise<void> {
    const parsed = parseWebviewToHost(raw);
    if (!parsed.ok) {
      this.rejectedMessages.push(parsed.error);
      this.log.appendLine(`[webview] rejected message: ${parsed.error}`);
      // The editor waits for the outcome of an edit.
      const kind = (raw as { kind?: WebviewToHost["kind"] } | null | undefined)?.kind;
      if (kind && editMessages.has(kind)) this.post({ kind: "error", message: "This value can't be written. Nothing was written. Try another value." });
      return;
    }
    const m = parsed.value;
    if (m.kind !== "videoStats" && m.kind !== "videoKeyFrame") {
      this.trace(`← ${m.kind}${m.kind === "applyOperation" || m.kind === "previewOperation" ? ` ${JSON.stringify(m.operation)}` : ""}${m.kind === "applyOperations" || m.kind === "previewOperations" ? ` ${JSON.stringify(m.operations)}` : ""}`);
    }
    try {
      await this.dispatch(parsed.value);
    } catch (e) {
      this.log.appendLine(`[webview] ${parsed.value.kind} failed: ${errorMessage(e)}`);
      this.post({
        kind: "error",
        message: errorMessage(e),
        code: e instanceof StaleDocumentError ? "staleSource" : undefined,
        ...(parsed.value.kind === "selectWidget" ? { notSelected: parsed.value.runtimeId } : {}),
      });
    }
  }

  private async dispatch(msg: WebviewToHost): Promise<void> {
    // Editing against a picture the app stopped updating is warned about from the first step on.
    if (editMessages.has(msg.kind) || (msg.kind === "command" && editCommands.has(msg.command))) void this.probeApp();
    switch (msg.kind) {
      case "ready":
        this.webviewReadyCount++;
        this.post({ kind: "connection", state: this.connection });
        this.postSettings();
        this.postHistory();
        this.sendComponents();
        this.post({ kind: "picture", ...(this.stale ? { stale: this.stale } : {}) });
        if (this.stream) {
          // A reloaded webview needs a key frame: restart screenrecord, which begins with one.
          this.stopStream();
          void this.maybeStartStream();
        }
        if (this.records.size > 0) {
          this.post({ kind: "widgetTree", records: [...this.records.values()], rootIds: this.rootIds });
        }
        if (this.symbols) this.post({ kind: "projectSymbols", symbols: toWebviewSymbols(this.symbols) });
        this.scheduleSymbols(0);
        if (this.runtimeConnected) await this.refresh();
        return;
      case "command":
        return this.runCommand(msg.command);
      case "selectWidget":
        this.pickSeq++;
        return this.select(msg.runtimeId);
      case "clearSelection":
        this.pickSeq++;
        this.selectedId = undefined;
        this.selectedKey = undefined;
        return;
      case "revealSource":
        await this.reveal(this.record(msg.runtimeId));
        return;
      case "revealOrigin":
        await this.revealOrigin(msg.runtimeId);
        return;
      case "revealColorCopy":
        await this.revealColorCopy(msg.symbolId, msg.index);
        return;
      case "revealSymbol":
        await this.revealSymbol(msg.symbolId);
        return;
      case "openScreen":
        return this.openScreen(msg.symbolId);
      case "tapApp":
        return this.tapApp(msg.x, msg.y);
      case "listComponents":
        return this.listComponents(msg.runtimeId);
      case "previewOperation":
        return this.exclusive(() => this.preview(msg.operation));
      case "applyOperation":
        return this.edit(() => this.apply(msg.operation));
      case "previewOperations":
        return this.exclusive(async () => {
          this.post({ kind: "transaction", phase: "validating" });
          this.showPreview(await this.computeBatch(msg.operations));
        });
      case "applyOperations":
        return this.edit(() => this.applyBatch(msg.operations));
      case "applyPreview":
        return this.edit(() => this.applyPreview(msg.previewId));
      case "historyJump":
        await this.askHistory(() => this.asks.jump(msg.entryId, msg.side, this.latestEdit));
        return;
      case "setLive":
        return this.setLive(msg.enabled);
      case "liveValues":
        this.showLive(msg.values);
        return;
      case "setPreviewBeforeApply":
        // The change event posts the new value back.
        await vscode.workspace.getConfiguration("widgetloom").update("previewBeforeApply", msg.enabled, vscode.ConfigurationTarget.Global);
        return;
      case "videoSupport":
        this.videoSupport = { h264: msg.h264, detail: msg.detail };
        this.log.appendLine(`[video] WebCodecs H.264 in this webview: ${msg.h264 ? "yes" : "no"} (${msg.detail})`);
        if (!msg.h264 && this.stream) {
          this.stopStream();
          await this.refresh();
        }
        return this.maybeStartStream();
      case "videoKeyFrame":
        this.stream?.requestKeyFrame();
        return;
      case "testInputResult":
        this.lastTestInput = msg.targets;
        return;
      case "videoStats":
        Object.assign(this.videoStats, { decoded: msg.decoded, errors: msg.errors, width: msg.width ?? 0, height: msg.height ?? 0 });
        if (msg.errors > 0 && msg.decoded === 0 && this.stream) {
          this.videoSupport = { h264: false, detail: "the decoder rejected the device's stream" };
          this.stopStream();
          await this.refresh();
          return this.maybeStartStream();
        }
        return;
    }
  }

  private async runCommand(command: HostCommand): Promise<void> {
    switch (command) {
      case "startApp":
        return this.startApp();
      case "connect":
        return this.connect();
      case "stopApp":
        return this.stopApp();
      case "refresh":
        // Code saved in the editor: nobody else reloads an app that was started here.
        if (this.connection.mode === "launched" && this.canvasMode === "app" && this.savedFiles.size > 0) return this.exclusive(() => this.retryReload());
        return this.refresh();
      case "toggleDeviceSelect":
        await this.toggleDeviceSelect();
        return;
      // The run answers the webview itself, once for all presses.
      case "undo":
        await this.askHistory(() => this.asks.press(-1, this.latestEdit));
        return;
      case "redo":
        await this.askHistory(() => this.asks.press(1, this.latestEdit));
        return;
      case "retryReload":
        return this.exclusive(() => this.retryReload());
      case "hotRestart":
        return this.exclusive(() => this.hotRestart());
      case "openComponentCanvas":
        return this.openComponentCanvas();
      case "closeComponentCanvas":
        return this.closeComponentCanvas();
      case "cancelComponentCanvas":
        return this.cancelComponentCanvas();
    }
  }

  private record(runtimeId: string): WidgetRecord {
    const record = this.records.get(runtimeId);
    if (!record) throw new Error("That widget is not in the app any more. Press Refresh, then select it again.");
    return record;
  }

  async select(runtimeId: string, { fromDevice = false }: { fromDevice?: boolean } = {}): Promise<void> {
    const record = this.record(runtimeId);
    clearTimeout(this.inspectTimer);
    this.selectedId = runtimeId;
    this.selectedKey = sourceKeyOf(record);
    const companion = this.runtime!;
    const slow = "no answer from the app";
    const [layout, props] = await Promise.all([
      withTimeout(companion.request("inspector.layout", { runtimeId }), RECTS_TIMEOUT_MS, slow).catch(() => undefined),
      withTimeout(companion.request("inspector.properties", { runtimeId }), RECTS_TIMEOUT_MS, slow).catch((e) => {
        this.log.appendLine(`[properties] ${errorMessage(e)}`);
        return undefined;
      }),
    ]);
    // Something else was selected, or nothing: an old answer must not bring this one back.
    if (this.selectedId !== runtimeId) return;
    const size = layout?.size ? { width: Number(layout.size.width), height: Number(layout.size.height) } : undefined;
    this.post({
      kind: "selection",
      runtimeId,
      size,
      properties: props?.properties,
      textDirection: props?.textDirection,
      text: props?.text,
      fromDevice,
    });
    void this.inspectSource(runtimeId);
    if (this.canvasMode === "components") void this.sendPreviewInfo(runtimeId);
  }

  /**
   * Classifies the selected constructor from the current editor buffer.
   * Not called from frame or pointer traffic. A newer selection or edit
   * supersedes an in-flight response, which is then not posted.
   */
  async inspectSource(runtimeId: string): Promise<void> {
    if (this.selectedId !== runtimeId) return;
    const seq = ++this.inspectSeq;
    this.textOrigin = undefined;
    this.inspectStats.requests += 1;
    const record = this.records.get(runtimeId);
    const postIfCurrent = (message: HostToWebview) => {
      if (seq !== this.inspectSeq || this.selectedId !== runtimeId) return;
      this.post(message);
    };
    if (!record?.source) {
      postIfCurrent({
        kind: "sourceInfo",
        seq,
        runtimeId,
        ok: false,
        file: "",
        status: "noWidget",
        elapsedMs: 0,
        error: { code: "noWidgetAtLocation", message: "This widget is built by Flutter or a package, not by your code. Select a widget around it." },
      });
      return;
    }
    try {
      if (!vscode.workspace.isTrusted) {
        postIfCurrent({
          kind: "sourceInfo",
          seq,
          runtimeId,
          ok: false,
          file: record.source.file,
          status: "unresolved",
          elapsedMs: 0,
          error: { code: "invalidOperation", message: "This folder is not trusted yet, so nothing can be changed. Run Workspaces: Manage Workspace Trust from the Command Palette, then try again." },
        });
        return;
      }
      const uri = this.workspaceUri(record.source.file);
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder) {
        postIfCurrent({
          kind: "sourceInfo",
          seq,
          runtimeId,
          ok: false,
          file: record.source.file,
          status: "outside",
          elapsedMs: 0,
          error: { code: "outsideWorkspace", message: "The code of this widget is not in the folder that is open. Open its folder to change it here." },
        });
        return;
      }
      const document = await vscode.workspace.openTextDocument(uri);
      if (seq !== this.inspectSeq || this.selectedId !== runtimeId) return;
      const content = document.getText();
      this.sourceTexts.set(fileKey(uri.fsPath), content);
      const companion = await this.ensureCompanion();
      const request: InspectRequest = {
        file: uri.fsPath,
        line: record.source.line,
        column: record.source.column,
        workspaceRoot: folder.uri.fsPath,
        content,
        expectedSha256: sha256(content),
      };
      const fills = fillTypes.has(record.widgetType);
      const [result, facts] = await Promise.all([companion.request("engine.inspect", request), fills ? this.fillFacts(record) : []]);
      if (seq !== this.inspectSeq || this.selectedId !== runtimeId) return;
      this.inspectStats.lastElapsedMs = result.elapsedMs;
      const origin = result.ok ? result.properties.find((p) => p.name === "text")?.origin : undefined;
      this.textOrigin = origin && { ...origin, runtimeId };
      const option = (axis: "width" | "height") => fillOption(facts, result.ok ? result.flex : undefined, axis, record.widgetType);
      this.post({ kind: "sourceInfo", seq, runtimeId, ...result, ...(fills && result.ok ? { fill: { width: option("width"), height: option("height") } } : {}) });
      if (result.ok && result.properties.some((p) => p.name === "icon" && p.editableBy === "setIcon")) {
        void this.sendIconNames(companion, request);
      }
      if (result.ok && result.properties.some((p) => p.editableBy === "setColor" || p.editableBy === "setBorder" || p.editableBy === "setShadow")) {
        void this.sendTokens(companion, uri.fsPath);
      }
    } catch (e) {
      postIfCurrent({
        kind: "sourceInfo",
        seq,
        runtimeId,
        ok: false,
        file: record.source.file,
        status: "unresolved",
        elapsedMs: 0,
        error: { code: "invalidRequest", message: errorMessage(e) },
      });
    }
  }

  /** What the running layout allows for every widget the constructor call of [record] built. */
  private async fillFacts(record: WidgetRecord): Promise<(FillFacts | null)[]> {
    const { source } = record;
    const runtime = this.runtime;
    if (!source || !runtime || !this.runtimeConnected) return [];
    const same = [...this.records.values()].filter(
      (r) => r.source && r.source.line === source.line && r.source.column === source.column && samePath(r.source.file, source.file),
    );
    try {
      const r = await withTimeout(runtime.request("inspector.fill", { runtimeIds: same.map((x) => x.runtimeId) }), PICTURE_TIMEOUT_MS, "no answer from the app");
      return r.facts;
    } catch (e) {
      this.log.appendLine(`[fill] ${errorMessage(e)}`);
      return same.map(() => null);
    }
  }

  /**
   * The insert palette's Project group: the widget classes of the package the
   * widget at [runtimeId] belongs to (read from disk by the engine).
   */
  private async listComponents(runtimeId: string): Promise<void> {
    const reply = (components: ProjectComponent[], error?: string) => this.post({ kind: "projectComponents", components, error });
    const file = this.records.get(runtimeId)?.source?.file;
    if (!file) return reply([], "This widget is built by Flutter or a package, not by your code. Select a widget around it.");
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file));
    if (!folder) return reply([], `${path.basename(file)} is not in the folder that is open. Open its folder first.`);
    const packageRoot = packageRootOf(file, folder.uri.fsPath);
    if (!packageRoot) return reply([], `${path.basename(file)} is not part of a Flutter app: no pubspec.yaml was found.`);
    try {
      const companion = await this.ensureCompanion();
      const result = await companion.request("engine.components", { packageRoot, workspaceRoot: folder.uri.fsPath });
      if (result.ok) reply(result.components);
      else reply([], result.error.message);
    } catch (e) {
      reply([], errorMessage(e));
    }
  }

  /** The icon picker's list, fetched once per companion from the project's own Flutter SDK. */
  private iconNamesFor?: unknown;
  private async sendIconNames(companion: Awaited<ReturnType<Controller["ensureCompanion"]>>, request: InspectRequest): Promise<void> {
    if (this.iconNamesFor === companion) return;
    this.iconNamesFor = companion;
    try {
      const result = await companion.request("engine.iconNames", request);
      if (result.ok) this.post({ kind: "iconNames", names: result.names });
      else this.iconNamesFor = undefined;
    } catch {
      this.iconNamesFor = undefined;
    }
  }

  /** The package's colour tokens for the colour pickers (Phase 7 S3). Re-read on every inspection: values change with edits. */
  private async sendTokens(companion: Awaited<ReturnType<Controller["ensureCompanion"]>>, file: string): Promise<void> {
    try {
      const result = await companion.request("engine.tokens", { file });
      if (result.ok) this.post({ kind: "tokens", tokens: result.tokens });
    } catch {
      // The pickers keep the last list.
    }
  }

  async reveal(record: WidgetRecord): Promise<vscode.TextEditor> {
    if (!record.source) throw new Error(`This ${record.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
    const uri = this.workspaceUri(record.source.file);
    const doc = await vscode.workspace.openTextDocument(uri);
    const pos = new vscode.Position(record.source.line - 1, record.source.column - 1);
    return vscode.window.showTextDocument(doc, {
      viewColumn: vscode.ViewColumn.Beside,
      preserveFocus: true,
      selection: new vscode.Range(pos, pos),
    });
  }

  /** Opens the declaration that the text of the selected widget comes from. */
  async revealOrigin(runtimeId: string): Promise<vscode.TextEditor> {
    if (this.textOrigin?.runtimeId !== runtimeId) throw new Error("The place this text comes from is not known any more. Select the text again.");
    return this.openPlace(this.textOrigin);
  }

  // ----------------------------------------------------------------- sidebar

  /** Test hook: the last sidebar index. */
  get projectSymbols(): ProjectSymbols | undefined {
    return this.symbols && toWebviewSymbols(this.symbols);
  }

  /** The package the sidebar indexes: the launched one, else the one the running app's widgets come from, else the only app in the workspace. */
  private async symbolsRoot(): Promise<string | undefined> {
    if (this.launchedProject) return this.launchedProject;
    const local = [...this.records.values()].find((r) => r.createdByLocalProject && r.source)?.source?.file;
    const fromApp = local && packageRootOf(local);
    if (fromApp) return fromApp;
    const apps = await flutterApps();
    return apps.length === 1 ? apps[0] : undefined;
  }

  private scheduleSymbols(delay = 500): void {
    if (!this.panel) return;
    clearTimeout(this.symbolsTimer);
    this.symbolsTimer = setTimeout(() => void this.refreshSymbols(), delay);
  }

  /** Re-indexes the package (read-only) and posts it; one run at a time, coalescing requests. */
  refreshSymbols(): Promise<void> {
    if (this.symbolsRun) {
      this.symbolsAgain = true;
      return this.symbolsRun;
    }
    this.symbolsRun = (async () => {
      do {
        this.symbolsAgain = false;
        await this.indexOnce().catch((e) => {
          this.log.appendLine(`[symbols] ${errorMessage(e)}`);
          this.post({ kind: "projectSymbols", symbols: this.symbols ? toWebviewSymbols(this.symbols) : null, error: errorMessage(e) });
        });
      } while (this.symbolsAgain);
    })().finally(() => (this.symbolsRun = undefined));
    return this.symbolsRun;
  }

  private async indexOnce(): Promise<void> {
    // The engine shares the companion with the app session: don't compete with a launch or attach.
    while (this.connection.busy) await new Promise((r) => setTimeout(r, 500));
    const root = await this.symbolsRoot();
    if (!root) return;
    const workspaceRoot = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root))?.uri.fsPath;
    if (!workspaceRoot) throw new Error(`${path.basename(root)} is not in the folder that is open. Open its folder first.`);
    const companion = await this.ensureCompanion();
    const result = await companion.request("engine.projectSymbols", { packageRoot: root, workspaceRoot });
    if (!result.ok) throw new Error(result.error.message);
    this.symbols = result;
    this.log.appendLine(`[symbols] ${result.components.length} components, ${result.screens.length} screens, ${result.colors.length} colours in ${result.elapsedMs} ms`);
    this.post({ kind: "projectSymbols", symbols: toWebviewSymbols(result) });
  }

  /** Opens a colour that is written out with the value of a project colour. */
  async revealColorCopy(id: string, index: number): Promise<vscode.TextEditor> {
    const copy = this.symbols?.colors.find((c) => c.id === id)?.copies?.[index];
    if (!copy) throw new Error("That colour is not in your code any more. Press Refresh, then pick it again.");
    return this.openPlace({ ...copy, file: path.join(this.symbols!.packageRoot, copy.relPath) });
  }

  /** Opens a sidebar item's declaration beside the editor. */
  async revealSymbol(id: string): Promise<vscode.TextEditor> {
    const s = this.symbols;
    const item = s && [...s.components, ...s.screens, ...s.colors].find((x) => x.id === id);
    if (!item) throw new Error("That is not in your code any more: it was renamed or moved. Press Refresh, then pick it again.");
    return this.openPlace(item);
  }

  private async openPlace({ file, line, column }: { file: string; line: number; column: number }): Promise<vscode.TextEditor> {
    const doc = await vscode.workspace.openTextDocument(this.workspaceUri(file));
    const pos = new vscode.Position(line - 1, column - 1);
    return vscode.window.showTextDocument(doc, {
      viewColumn: vscode.ViewColumn.Beside,
      preserveFocus: true,
      selection: new vscode.Range(pos, pos),
    });
  }

  // ------------------------------------------------------------------- edits

  private rememberPositions(records: readonly WidgetRecord[]): void {
    for (const { source } of records) {
      if (!source) continue;
      let known = this.sentPositions.get(source.file);
      if (!known) this.sentPositions.set(source.file, (known = new Map()));
      known.set(`${source.line}:${source.column}`, { line: source.line, column: source.column });
    }
  }

  /**
   * A file with widgets changed, here or in VS Code: tells the webview where
   * each constructor call went, and moves the records with them, so what is
   * selected and drafted keeps pointing at the same code until the next reload.
   */
  private followSource(e: vscode.TextDocumentChangeEvent): void {
    const key = fileKey(e.document.uri.fsPath);
    const before = this.sourceTexts.get(key);
    if (before === undefined) return;
    const after = e.document.getText();
    if (after === before) return;
    this.sourceTexts.set(key, after);
    const edits = editsBetween(before, after, e.contentChanges);
    for (const [file, positions] of this.sentPositions) {
      if (!samePath(file, e.document.uri.fsPath)) continue;
      const moves: { from: SourcePosition; to?: SourcePosition }[] = [];
      const next = new Map<string, SourcePosition>();
      const moved = new Map<string, SourcePosition>();
      for (const [id, from] of positions) {
        const offset = offsetAt(before, from);
        const at = offset === undefined ? undefined : mapOffset(before, edits, offset);
        const to = at === undefined ? undefined : positionAt(after, at);
        if (to) next.set(`${to.line}:${to.column}`, to);
        if (to && to.line === from.line && to.column === from.column) continue;
        moves.push({ from, ...(to ? { to } : {}) });
        if (to) moved.set(id, to);
      }
      this.sentPositions.set(file, next);
      const follow = <T extends { file: string; line: number; column: number }>(at: T): T => {
        const to = at.file === file ? moved.get(`${at.line}:${at.column}`) : undefined;
        return to ? { ...at, ...to } : at;
      };
      this.records = new Map([...this.records].map(([id, r]) => [id, r.source ? { ...r, source: follow(r.source) } : r]));
      if (this.selectedKey) this.selectedKey = follow(this.selectedKey);
      if (this.appSelectedKey) this.appSelectedKey = follow(this.appSelectedKey);
      this.post({ kind: "sourceMoved", file, beforeSha256: sha256(before), afterSha256: sha256(after), moves });
    }
  }

  /** Maps a companion-reported path to a workspace file, refusing anything outside. */
  private workspaceUri(file: string): vscode.Uri {
    const uri = vscode.Uri.file(file);
    if (!vscode.workspace.getWorkspaceFolder(uri)) {
      throw new Error(`${path.basename(file)} is not in the folder that is open. Open its folder to change it here.`);
    }
    return uri;
  }

  /**
   * Resolves an operation to source locations and runs the engine; nothing is
   * written. With [batch], it is computed against the text the batch's earlier
   * operations left, and added to it.
   */
  async computeOperation(op: ImplementedOperation, batch?: EditBatch): Promise<PendingEdit> {
    if (isPreviewOperation(op)) return this.computePreviewOperation(op, batch);
    if (isComponentOperation(op)) return this.computeComponentOperation(op);
    if (op.type === "moveWidget") {
      const target = this.record(op.newParentWidgetId);
      const child = this.record(op.widgetId);
      // Same parent: a reorder, which the engine handles separately.
      if (child.parentRuntimeId === target.runtimeId) {
        return this.computeOperation({ type: "reorderChild", parentWidgetId: target.runtimeId, widgetId: child.runtimeId, targetIndex: op.targetIndex, anchor: op.anchor }, batch);
      }
      if (!target.supportedOperations.includes("moveWidget")) {
        throw new Error(target.unsupportedReason ?? `Nothing can be dropped into this ${target.widgetType}. Drop it next to the ${target.widgetType} instead.`);
      }
      if (!target.source || !child.source) throw new Error(`This ${child.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
      if (path.resolve(target.source.file) !== path.resolve(child.source.file)) {
        throw new Error(`This ${child.widgetType} and this ${target.widgetType} are in different files, so it can't be moved there. Move it in the code.`);
      }
      const computed = await this.computeAt(target.source.file, target.source.line, target.source.column, {
        type: "moveWidget",
        childLine: child.source.line,
        childColumn: child.source.column,
        targetIndex: op.targetIndex,
        placement: this.placement(target, op.anchor ?? anchorAt(target, op.targetIndex)),
      }, batch);
      return markShared({ computed, selected: child, label: describeOperation(op, child, target) }, target);
    }
    if (op.type === "reorderChild") {
      const parent = this.record(op.parentWidgetId);
      const child = this.record(op.widgetId);
      if (child.parentRuntimeId !== parent.runtimeId) {
        throw new Error(`This ${child.widgetType} is not in that ${parent.widgetType} any more. Press Refresh, then try again.`);
      }
      if (!parent.supportedOperations.includes("reorderChild")) {
        throw new Error(parent.unsupportedReason ?? `The order in this ${parent.widgetType} can't be changed here. Change it in the code.`);
      }
      if (!parent.source || !child.source) throw new Error(`This ${child.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
      const computed = await this.computeAt(parent.source.file, parent.source.line, parent.source.column, {
        type: "reorderChild",
        childLine: child.source.line,
        childColumn: child.source.column,
        targetIndex: op.targetIndex,
        placement: this.placement(parent, op.anchor ?? anchorAt(parent, op.targetIndex, child.runtimeId)),
      }, batch);
      return markShared({ computed, selected: child, label: describeOperation(op, child, parent) }, parent);
    }
    if (op.type === "setTokenValue") {
      // Phase 7 S3: the edit lands at the token's definition, and every use changes; always previewed first.
      const record = this.record(op.widgetId);
      if (!record.source) throw new Error(`This ${record.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
      const companion = await this.ensureCompanion();
      const listed = await companion.request("engine.tokens", { file: this.workspaceUri(record.source.file).fsPath });
      if (!listed.ok) throw new Error(listed.error.message);
      const token = listed.tokens.find((t) => t.name === op.token);
      if (!token?.file || !token.line) throw new Error(`The colour ${op.token} is not in your app's code any more. Press Refresh, then pick another one.`);
      const computed = await this.computeAt(token.file, token.line, 1, op, batch);
      // The same count the panels show.
      const uses = this.symbols?.colors.find((c) => c.name === op.token)?.uses;
      return {
        computed,
        selected: record,
        confirm: true,
        ...(uses !== undefined && uses > 1 ? { shared: uses } : {}),
        label: `${describeOperation(op, record)}${uses === undefined ? "" : ` · ${usedIn(uses).replace(/^./, (c) => c.toLowerCase())}`}`,
      };
    }
    if (op.type === "linkColor") return this.computeLinkColor(op);
    if (op.type === "deleteWidgets" || op.type === "wrapWidgets") return this.computeSeveral(op, batch);
    if (op.type === "insertWidget") {
      const parent = this.record(op.parentWidgetId);
      if (!parent.editable) throw new Error(parent.unsupportedReason ?? `This ${parent.widgetType} can't be changed here. Change it in the code.`);
      if (!parent.supportedOperations.includes("insertWidget")) {
        throw new Error(parent.unsupportedReason ?? `Nothing can be inserted into this ${parent.widgetType}. Select a Row or Column instead.`);
      }
      if (!parent.source) throw new Error(`This ${parent.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
      const placement = this.placement(parent, op.anchor ?? anchorAt(parent, op.index));
      const computed = await this.computeAt(
        parent.source.file,
        parent.source.line,
        parent.source.column,
        op.template === "component"
          ? { type: "insertWidget", template: "component", className: op.className, libraryUri: op.libraryUri, index: op.index, placement }
          : { type: "insertWidget", template: op.template, index: op.index, placement },
        batch,
      );
      return markShared({ computed, selected: parent, label: describeOperation(op, parent, parent) }, parent);
    }
    const record = this.record(op.widgetId);
    if (!record.source) throw new Error(`This ${record.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
    if (op.type === "setComponentValue") {
      // The engine checks that it is one of the project's own.
      const computed = await this.computeAt(record.source.file, record.source.line, record.source.column, op, batch);
      const label = describeOperation(op, record);
      const n = record.repeatCount ?? 1;
      return { computed, selected: record, ...(n > 1 ? { shared: n, label: `${label} · all ${n}` } : { label }) };
    }
    if (!record.editable) throw new Error(record.unsupportedReason ?? `This ${record.widgetType} can't be changed here. Change it in the code.`);
    if (!record.supportedOperations.includes(op.type)) {
      throw new Error(`This ${record.widgetType} can't be changed that way here. Change it in the code.`);
    }
    let sized: Parameters<Controller["computeAt"]>[3] = op;
    if (op.type === "setDimension" && op.value === "infinity" && fillTypes.has(record.widgetType)) {
      // Fill along a Row or Column with a limited size needs an Expanded; where nothing limits it, Flutter throws.
      const facts = await this.fillFacts(record);
      const verdict = fillVerdict(facts, op.dimension);
      const refused = fillRefusal(verdict, op.dimension, record.widgetType, facts.length);
      if (refused) {
        return {
          computed: { document: undefined as never, version: 0, result: { ok: false, file: record.source.file, error: { code: "unsupportedOperation", message: refused } } },
          selected: record,
          label: describeOperation(op, record),
        };
      }
      if (verdict === "expand") sized = { type: "setDimension", dimension: op.dimension, value: "infinity", expand: true };
    }
    const computed = await this.computeAt(record.source.file, record.source.line, record.source.column, sized, batch);
    // Distances nobody asked to change are read before they are written.
    const unasked = computed.result.ok && !!computed.result.notes?.length;
    return markShared({ computed, selected: record, ...(unasked ? { confirm: true } : {}), label: `${describeOperation(op, record)}${expandedNote(computed.result)}` }, record);
  }

  /** One edit of several siblings: the engine gets all their places and writes all of them or nothing. */
  private async computeSeveral(op: Extract<ImplementedOperation, { type: "deleteWidgets" | "wrapWidgets" }>, batch?: EditBatch): Promise<PendingEdit> {
    const records = op.widgetIds.map((id) => this.record(id));
    const [first, ...rest] = records;
    const needs = op.type === "deleteWidgets" ? "deleteWidget" : "wrapWidget";
    for (const r of records) {
      if (r.parentRuntimeId !== first.parentRuntimeId) throw new Error("These widgets are not next to each other in one parent any more. Press Refresh, then select them again.");
      if (!r.source) throw new Error(`One of these widgets (the ${r.widgetType}) is built by Flutter or a package, not by your code. Leave it out.`);
      if (!r.editable) throw new Error(r.unsupportedReason ?? `One of these widgets (the ${r.widgetType}) can't be changed here. Leave it out, or change it in the code.`);
      if (!r.supportedOperations.includes(needs)) throw new Error(`One of these widgets (the ${r.widgetType}) can't be changed that way here. Leave it out, or change it in the code.`);
      if (!samePath(r.source.file, first.source!.file)) throw new Error("These widgets are in different files, so they can't be changed together. Change them one at a time.");
    }
    const siblings = rest.map((r): [number, number] => [r.source!.line, r.source!.column]);
    const { file, line, column } = first.source!;
    const computed = await this.computeAt(file, line, column, op.type === "deleteWidgets" ? { type: op.type, siblings } : { type: op.type, siblings, wrapper: op.wrapper }, batch);
    // One of them may be made in more places than the others.
    const most = records.reduce((a, b) => ((sharedCount(b) ?? 0) > (sharedCount(a) ?? 0) ? b : a));
    return markShared({ computed, selected: first, label: describeOperation(op, first) }, most);
  }

  /**
   * Computes [operations] as one edit, each against the text the earlier ones
   * left. All or nothing: a refusal is returned as a failed result that names it.
   */
  async computeBatch(operations: readonly ImplementedOperation[]): Promise<PendingEdit> {
    const batch = new EditBatch();
    const done: { op: ImplementedOperation; pending: PendingEdit }[] = [];
    let elapsedMs = 0;
    for (const { op, index } of batchOrder(operations)) {
      let pending: PendingEdit;
      try {
        pending = await this.computeOperation(op, batch);
      } catch (e) {
        // The companion failing or the file changing is not about this operation.
        if (e instanceof CompanionError || e instanceof StaleDocumentError || !this.companion?.isRunning) throw e;
        const record = this.record("widgetId" in op ? op.widgetId : "widgetIds" in op ? op.widgetIds[0] : op.parentWidgetId);
        return refusedBatch(record, describeOperation(op, record), index, { code: "invalidOperation", message: errorMessage(e) });
      }
      const { result } = pending.computed;
      if (!result.ok) return refusedBatch(pending.selected, plainLabel(pending), index, result.error);
      elapsedMs += result.elapsedMs;
      done.push({ op, pending });
    }

    // Unwrapping is about the parent; the widget being edited stays selected.
    const { selected } = (done.find((d) => d.op.type !== "unwrapWidget") ?? done[0]).pending;
    const files = [...batch.files.values()].map((f) => ({ f, edits: f.edits() }));
    const written = files.filter((x) => x.edits.length > 0);
    const main = written.find((x) => selected.source && samePath(x.f.document.uri.fsPath, selected.source.file)) ?? written[0] ?? files[0];
    const target = done.map((d) => d.pending.computed.result).find((r) => r.ok && samePath(r.file, main.f.file)) as Extract<TransformResult, { ok: true }>;
    const others = written.filter((x) => x !== main);
    const diffs = [main, ...others].map((x) => diffOfEdits(x.f.before, x.edits, path.basename(x.f.file)));

    const key = sourceKeyOf(selected);
    const own = key && files.find((x) => samePath(x.f.document.uri.fsPath, key.file));
    const now = key && (own ? own.f.locate(key) : key);
    const notes = done.flatMap(({ pending: { computed: { result } } }) => (result.ok ? result.notes ?? [] : []));
    const shared = Math.max(0, ...done.map((d) => d.pending.shared ?? 0));
    const copies = Math.max(0, ...done.map((d) => (d.op.type === "setTokenValue" ? 0 : (d.pending.shared ?? 0))));
    return {
      computed: {
        document: main.f.document,
        version: main.f.version,
        result: {
          ok: true,
          file: main.f.file,
          sourceSha256: sha256(main.f.before),
          newSha256: sha256(main.f.text),
          target: target.target,
          edits: main.edits,
          changedLines: diffs.reduce((n, d) => n + d.changedLines, 0),
          removedLines: diffs.reduce((n, d) => n + d.removedLines, 0),
          addedLines: diffs.reduce((n, d) => n + d.addedLines, 0),
          diff: diffs.map((d) => d.diff).join("\n"),
          elapsedMs,
          ...(notes.length > 0 ? { notes } : {}),
          ...(others.length > 0
            ? { otherFiles: others.map((x) => ({ file: x.f.file, created: false, sourceSha256: sha256(x.f.before), newSha256: sha256(x.f.text), edits: x.edits })) }
            : {}),
        },
      },
      selected,
      label: batchLabel(done.map((d) => plainLabel(d.pending)), selected.widgetType) + (copies > 1 ? ` · all ${copies}` : ""),
      ...(shared > 1 ? { shared } : {}),
      ...(done.some((d) => d.pending.confirm) ? { confirm: true } : {}),
      ...(key && now ? { keyAfter: { ...key, ...now } } : {}),
    };
  }

  private placement(parent: WidgetRecord, anchor: ChildAnchor): EnginePlacement {
    return enginePlacement(parent, (id) => this.records.get(id), anchor);
  }

  /** Runs the engine against the current editor buffer (saved or not). */
  async computeAt(
    file: string,
    line: number,
    column: number,
    op: EngineOperation | Exclude<ImplementedOperation, { type: PlacedOperation }>,
    batch?: EditBatch,
  ): Promise<ComputedEdit> {
    if (!vscode.workspace.isTrusted) throw new Error("This folder is not trusted yet, so nothing can be changed. Run Workspaces: Manage Workspace Trust from the Command Palette, then try again.");
    const uri = this.workspaceUri(file);
    const folder = vscode.workspace.getWorkspaceFolder(uri)!;
    const document = await vscode.workspace.openTextDocument(uri);
    const staged = batch?.file(document);
    const version = staged?.version ?? document.version;
    const content = staged?.text ?? document.getText();
    const at = !staged ? { line, column } : op.type === "setTokenValue" ? { line: staged.locateLine(line), column } : staged.locate({ line, column });
    if (!at) throw new Error("This widget can't be found after the other changes. Apply them one at a time.");
    const located = staged ? relocate(op, staged) : op;
    const companion = await this.ensureCompanion();
    const request: TransformRequest = {
      file: uri.fsPath,
      ...at,
      operation: "widgetId" in located ? toEngineOperation(located as Parameters<typeof toEngineOperation>[0]) : located,
      workspaceRoot: folder.uri.fsPath,
      content,
      expectedSha256: sha256(content),
    };
    this.lastComputeRequest = { expectedSha256: request.expectedSha256!, content };
    const result = await companion.request("engine.compute", request);
    if (staged && result.ok) staged.add(op, result, "childLine" in located ? { line: located.childLine, column: located.childColumn } : at);
    return { document, version, result };
  }

  /** Computes and applies through WorkspaceEdit (undoable), then saves. */
  async applyAt(
    file: string,
    line: number,
    column: number,
    op: Exclude<ImplementedOperation, { type: PlacedOperation }>,
  ): Promise<TransformResult> {
    const { document, version, result } = await this.computeAt(file, line, column, op);
    if (result.ok) await applySourceEdits(document, version, result.edits);
    return result;
  }

  private async preview(op: ImplementedOperation): Promise<void> {
    this.post({ kind: "transaction", phase: "validating" });
    this.showPreview(await this.computeOperation(op));
  }

  private showPreview(pending: PendingEdit): void {
    const id = ++this.previewSeq;
    this.pendingPreview = pending.computed.result.ok ? { ...pending, id } : undefined;
    this.lastPreview = { id, label: pending.label, result: pending.computed.result };
    this.post({ kind: "preview", previewId: id, runtimeId: pending.selected.runtimeId, label: pending.label, result: pending.computed.result, ...(pending.shared ? { shared: pending.shared } : {}), ...(pending.refused ? { refused: pending.refused } : {}) });
  }

  /** Applies exactly the previewed edits, refusing if the file changed since the preview. */
  async applyPreview(previewId: number): Promise<void> {
    const pending = this.pendingPreview;
    if (!pending || pending.id !== previewId) {
      throw new StaleDocumentError("This code is out of date. Nothing was written. Review the change again.");
    }
    this.pendingPreview = undefined;
    if (pending.computed.document.version !== pending.computed.version) {
      throw new StaleDocumentError(
        `${path.basename(pending.computed.document.uri.fsPath)} changed after you reviewed the code. Nothing was written. Review the change again to see its code now.`,
      );
    }
    await this.commit(pending);
  }

  private async apply(op: ImplementedOperation): Promise<void> {
    this.pendingPreview = undefined;
    this.post({ kind: "transaction", phase: "validating" });
    await this.commitOrPreview(await this.computeOperation(op));
  }

  /** Several changes as one write, one history entry and one reload. */
  private async applyBatch(operations: readonly ImplementedOperation[]): Promise<void> {
    this.pendingPreview = undefined;
    this.post({ kind: "transaction", phase: "validating" });
    await this.commitOrPreview(await this.computeBatch(operations));
  }

  private async commitOrPreview(pending: PendingEdit): Promise<void> {
    // An edit that changes several widgets at once is never applied unseen.
    if ((pending.shared || pending.confirm) && pending.computed.result.ok && pending.computed.result.edits.length > 0) return this.showPreview(pending);
    await this.commit(pending);
  }

  /** Writes a computed edit, records it in the history, then hot reloads and refreshes. */
  private async commit(pending: PendingEdit): Promise<void> {
    const { document, version, result } = pending.computed;
    if (!result.ok || result.edits.length === 0) {
      this.post({ kind: "applied", action: "apply", runtimeId: pending.selected.runtimeId, label: pending.label, result, ...(pending.refused ? { refused: pending.refused } : {}) });
      return;
    }
    const before = document.getText();
    const others = await this.prepareOtherFiles(result.otherFiles ?? []);
    this.post({ kind: "transaction", phase: "applying", label: pending.label });
    await this.waitPastLastReload();
    await this.writeChange(() =>
      others.length === 0
        ? applySourceEdits(document, version, result.edits)
        : applyFileEdits({ document, version, edits: result.edits }, others.map((o) => o.write)),
    );
    const after = document.getText();
    const keyBefore = sourceKeyOf(pending.selected);
    // selectAfter moves the caret (wrap/unwrap/delete/insert/reorder); the widget type at that spot often changes.
    const keyAfter =
      pending.keyAfter ??
      (keyBefore && result.selectAfter
        ? { file: keyBefore.file, repeatIndex: result.expanded ? keyBefore.repeatIndex : 0, ...result.selectAfter }
        : keyBefore);
    this.history.splice(this.historyCursor);
    this.history.push({
      id: ++this.historySeq,
      label: pending.label,
      widget: pending.selected.widgetType,
      uri: document.uri,
      file: path.basename(document.uri.fsPath),
      line: result.target.line,
      changedLines: result.changedLines,
      removedLines: result.removedLines,
      addedLines: result.addedLines,
      result,
      forward: result.edits,
      inverse: invertEdits(before, result.edits),
      beforeSha: sha256(before),
      afterSha: sha256(after),
      keyBefore,
      keyAfter,
      ...(others.length > 0 ? { others: others.map((o) => o.history) } : {}),
    });
    if (this.writingEdit) this.writingEdit.wrote = true;
    if (this.history.length > MAX_HISTORY) {
      this.history.shift();
      this.historyTrimmed = true;
    }
    this.historyCursor = this.history.length;
    await this.reloadAfterEdit("apply", pending.label, result, keyAfter);
  }

  /**
   * Checks the other files of an S7 edit against what the engine read (a
   * created file must not exist yet) and returns how to write and undo them.
   */
  private async prepareOtherFiles(changes: readonly OtherFileChange[]): Promise<{ write: FileWrite; history: OtherFileHistory }[]> {
    const out: { write: FileWrite; history: OtherFileHistory }[] = [];
    for (const change of changes) {
      const uri = this.workspaceUri(change.file);
      const name = path.basename(uri.fsPath);
      if (change.created) {
        if (fs.existsSync(uri.fsPath)) throw new StaleDocumentError(`${name} appeared after the edit was computed. Try again.`);
        const content = change.edits.map((e) => e.replacement).join("");
        out.push({
          write: { uri, create: content },
          history: { uri, created: true, forward: change.edits, inverse: [], beforeSha: "", afterSha: sha256(content), content },
        });
        continue;
      }
      const document = await vscode.workspace.openTextDocument(uri);
      const text = document.getText();
      if (sha256(text) !== change.sourceSha256) {
        throw new StaleDocumentError(`${name} changed after the edit was computed (unsaved changes?). Save it and try again.`);
      }
      const after = applyEditsToText(text, change.edits);
      out.push({
        write: { uri, document, version: document.version, edits: change.edits },
        history: { uri, created: false, forward: change.edits, inverse: invertEdits(text, change.edits), beforeSha: sha256(text), afterSha: sha256(after) },
      });
    }
    return out;
  }

  /** The other files of a history entry, checked, as writes for [action]. */
  private async replayOtherFiles(entry: HistoryItem, action: "undo" | "redo"): Promise<FileWrite[]> {
    const writes: FileWrite[] = [];
    for (const o of entry.others ?? []) {
      const name = path.basename(o.uri.fsPath);
      const refuse = () =>
        new StaleDocumentError(`${name} changed after this edit, so Widgetloom won't ${action} it automatically. Use Ctrl+Z / Ctrl+Y in the editor instead.`);
      if (o.created) {
        if (action === "undo") {
          if (!fs.existsSync(o.uri.fsPath)) throw refuse();
          const document = await vscode.workspace.openTextDocument(o.uri);
          if (sha256(document.getText()) !== o.afterSha) throw refuse();
          writes.push({ uri: o.uri, remove: true });
        } else {
          if (fs.existsSync(o.uri.fsPath)) throw refuse();
          writes.push({ uri: o.uri, create: o.content ?? "" });
        }
        continue;
      }
      const document = await vscode.workspace.openTextDocument(o.uri);
      if (sha256(document.getText()) !== (action === "undo" ? o.afterSha : o.beforeSha)) throw refuse();
      writes.push({ uri: o.uri, document, version: document.version, edits: action === "undo" ? o.inverse : o.forward });
    }
    return writes;
  }

  /** Every written out copy of a project colour becomes that colour, in all files, as one reviewed edit. */
  private async computeLinkColor(op: Extract<ImplementedOperation, { type: "linkColor" }>): Promise<PendingEdit> {
    const record = this.record(op.widgetId);
    const copy = this.symbols?.colors.find((c) => c.name === op.token && c.copies?.length)?.copies![0];
    if (!copy) throw new Error(`No copies of ${op.token} are left in your code. Press Refresh to see it as it is now.`);
    const computed = await this.computeAt(path.join(this.symbols!.packageRoot, copy.relPath), copy.line, copy.column, op);
    const { result } = computed;
    if (!result.ok) return { computed, selected: record, label: describeOperation(op, record), confirm: true };
    const n = result.callSites ?? 0;
    // An import that is added moves the code below it.
    const key = sourceKeyOf(record);
    const edits = key && [{ file: result.file, edits: result.edits }, ...(result.otherFiles ?? [])].find((f) => samePath(f.file, key.file))?.edits;
    let keyAfter = key;
    if (key && edits) {
      const text = (await vscode.workspace.openTextDocument(this.workspaceUri(key.file))).getText();
      const from = offsetAt(text, key);
      const to = from === undefined ? undefined : mapOffset(text, edits, from);
      const at = to === undefined ? undefined : positionAt(applyTextEdits(text, edits), to);
      if (at) keyAfter = { ...key, ...at };
    }
    return { computed, selected: record, label: `Link ${n} ${n === 1 ? "copy" : "copies"} to ${op.token}`, confirm: true, ...(keyAfter ? { keyAfter } : {}) };
  }

  /** Create component / Add parameter (S7): computed at the selected widget, always previewed first. */
  private async computeComponentOperation(op: ComponentOperation): Promise<PendingEdit> {
    const record = this.record(op.widgetId);
    if (!record.source) throw new Error(`This ${record.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
    if (!record.createdByLocalProject) throw new Error(`This ${record.widgetType} is built by Flutter or a package, not by your code. Select a widget around it.`);
    if (this.canvasMode === "components" && op.type === "extractWidget" && isPreviewCellRecord(record)) {
      throw new Error("This is the whole cell. Select a widget inside it, then try again.");
    }
    const computed = await this.computeAt(record.source.file, record.source.line, record.source.column, op);
    const r = computed.result;
    let label = describeOperation(op, record);
    if (r.ok && op.type === "addComponentParameter" && r.callSites !== undefined) {
      const places = r.callSites - (r.previewSites ?? 0);
      const parts = [places > 0 ? `${places} place${places === 1 ? "" : "s"}` : "", r.previewSites ? `${r.previewSites} preview${r.previewSites === 1 ? "" : "s"}` : ""].filter(Boolean);
      if (parts.length > 0) label += ` · updates ${parts.join(" and ")}`;
    }
    return { computed, selected: record, label, confirm: true };
  }

  /** Reverts the last applied edit (if its file still holds exactly what Widgetloom wrote). Rejects when nothing was undone. */
  undo(): Promise<void> {
    return this.askHistoryOrThrow(() => this.asks.press(-1, this.latestEdit));
  }

  /** Re-applies the last undone edit. */
  redo(): Promise<void> {
    return this.askHistoryOrThrow(() => this.asks.press(1, this.latestEdit));
  }

  private async askHistoryOrThrow(ask: () => void): Promise<void> {
    const problem = await this.askHistory(ask);
    if (problem) throw problem;
  }

  /**
   * Every press and jump comes through here. One run at a time walks to
   * wherever the asks lead, including those made while it is under way. The
   * run tells the webview how it went; the result says why nothing was done.
   */
  private askHistory(ask: () => void): Promise<Error | undefined> {
    ask();
    return this.startHistoryRun();
  }

  private startHistoryRun(): Promise<Error | undefined> {
    this.historyRun ??= this.exclusive(() => this.runHistory()).then((problem) => {
      this.historyRun = undefined;
      // Asked for in the moment it ended, or about an edit that came after it.
      if (this.asks.waiting) void this.startHistoryRun();
      return problem;
    });
    return this.historyRun;
  }

  /** Whatever writes source or reloads the app takes turns, so a step never lands in the middle of an edit. */
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.turn.then(run);
    this.turn = result.then(() => {}, () => {});
    return result;
  }

  /** An edit asked for by the webview: an Undo pressed before it is written is about this edit. */
  private edit(run: () => Promise<void>): Promise<void> {
    const edit: PendingWrite = { done: false, wrote: false };
    this.latestEdit = edit;
    return this.exclusive(async () => {
      this.writingEdit = edit;
      try {
        await run();
      } finally {
        edit.done = true;
        this.writingEdit = undefined;
        if (this.latestEdit === edit) this.latestEdit = undefined;
      }
    });
  }

  /** Takes what was asked for meanwhile; true when there are steps left to do. */
  private moreSteps(run: HistoryRun): boolean {
    const { target, notes } = this.asks.take(run.target, this.history);
    run.target = target;
    notes.forEach((n) => run.notes.add(n));
    return !run.stopped && this.historyCursor !== run.target;
  }

  private async runHistory(): Promise<Error | undefined> {
    const run: HistoryRun = {
      from: this.historyCursor, target: this.historyCursor, notes: new Set(), done: 0,
      watches: this.canvasMode === "components" ? [this.appErrors, this.previewErrors] : [this.appErrors],
      began: false, unsaved: new Map(), dirtySince: 0, touched: new Set(),
    };
    try {
      if (this.moreSteps(run)) {
        if (!vscode.workspace.isTrusted) throw new Error("This folder is not trusted yet, so nothing can be changed. Run Workspaces: Manage Workspace Trust from the Command Palette, then try again.");
        this.postProgress(run);
        do {
          await this.takeSteps(run);
          if (!run.last) break;
          await this.saveSteps(run);
          const { action, entry } = this.outcomeOf(run);
          await this.reloadAfterEdit(action, entry.label, entry.result, this.selectedKey, run);
        } while (this.moreSteps(run));
      }
      if (run.last) return undefined;
      if (run.stopped) throw run.stopped.error;
      const message = [...run.notes].join(" ") || "Nothing changed: the code is already at that step.";
      this.post({ kind: "historyNotice", message });
      return new Error(message);
    } catch (e) {
      if (run.began) for (const w of run.watches) w.notReloaded();
      this.log.appendLine(`[history] ${errorMessage(e)}`);
      const left = Math.abs(run.target - this.historyCursor);
      const none = !run.last && left > 1 ? ` None of the ${left} steps was ${run.target < this.historyCursor ? "undone" : "redone"}.` : "";
      this.post({ kind: "error", message: `${errorMessage(e)}${none}`, code: e instanceof StaleDocumentError ? "staleSource" : undefined });
      return e instanceof Error ? e : new Error(String(e));
    }
  }

  /** The step under way, or being about to start. */
  private postProgress(run: HistoryRun): void {
    const action = run.target < this.historyCursor ? "undo" : "redo";
    if (run.leg !== action) {
      run.leg = action;
      run.done = 0;
    }
    const entry = this.history[action === "undo" ? this.historyCursor - 1 : this.historyCursor];
    run.progress = { action, step: run.done + 1, of: run.done + Math.abs(run.target - this.historyCursor) };
    this.post({ kind: "transaction", phase: "applying", label: `${action === "undo" ? "Undo" : "Redo"} ${entry.label}`, history: run.progress });
  }

  /**
   * Walks to the target one entry at a time, each checked against the files as
   * they are at that moment and each one step of VS Code's own undo. Returns
   * when it is there and no more presses follow, or when an entry is refused.
   */
  private async takeSteps(run: HistoryRun): Promise<void> {
    await this.waitPastLastReload();
    for (;;) {
      if (run.unsaved.size > 0 && Date.now() - run.dirtySince >= MAX_UNSAVED_MS) await this.saveSteps(run);
      if (this.moreSteps(run)) {
        this.postProgress(run);
        const { action } = run.progress!;
        const entry = this.history[action === "undo" ? this.historyCursor - 1 : this.historyCursor];
        try {
          await this.takeStep(run, entry, action);
        } catch (e) {
          if (e instanceof SaveError) throw e;
          run.stopped = { label: entry.label, error: e instanceof Error ? e : new Error(String(e)) };
        }
        continue;
      }
      // Nothing was written yet: there is nothing to wait with.
      const quiet = run.stopped || !run.last ? 0 : this.asks.quietFor();
      if (quiet === 0) return;
      await new Promise((r) => setTimeout(r, Math.min(quiet, 50)));
    }
  }

  private async takeStep(run: HistoryRun, entry: HistoryItem, action: "undo" | "redo"): Promise<void> {
    // Creating and deleting files goes straight to disk, so the text before it has to be there too.
    const straight = !!entry.others?.some((o) => o.created);
    if (straight) await this.saveSteps(run);
    const document = await vscode.workspace.openTextDocument(entry.uri);
    const { version } = document;
    if (sha256(document.getText()) !== (action === "undo" ? entry.afterSha : entry.beforeSha)) {
      throw new StaleDocumentError(
        `${entry.file} changed after this edit, so Widgetloom won't ${action} it automatically. Use Ctrl+Z / Ctrl+Y in the editor instead.`,
      );
    }
    const others = await this.replayOtherFiles(entry, action);
    // From here on the app may report errors because of this: saving alone can reload it.
    for (const w of run.watches) {
      if (!run.began) w.begin();
    }
    run.began = true;
    const edits = action === "undo" ? entry.inverse : entry.forward;
    if (others.length === 0) await applySourceEdits(document, version, edits, { save: false });
    else await applyFileEdits({ document, version, edits }, others, { save: false });

    this.pendingPreview = undefined;
    this.historyCursor += action === "undo" ? -1 : 1;
    run.done++;
    run.last = { action, entry };
    // Set per step, so that a later change to the file or a click on another widget still counts.
    // Typed in already: the entry's place is not where the widget is, and the selection has followed the text.
    if (sha256(document.getText()) === (action === "undo" ? entry.beforeSha : entry.afterSha)) {
      this.selectedKey = action === "undo" ? entry.keyBefore : entry.keyAfter;
    }
    if (run.unsaved.size === 0) run.dirtySince = Date.now();
    for (const d of [document, ...others.flatMap((o) => ("document" in o ? [o.document] : []))]) {
      run.unsaved.set(d.uri.fsPath, d);
      run.touched.add(d.uri.fsPath);
    }
    for (const o of others) {
      if ("create" in o) run.touched.add(o.uri.fsPath);
      else if ("remove" in o) run.touched.delete(o.uri.fsPath);
    }
    this.postHistory();
    if (straight) await this.saveSteps(run);
  }

  private async saveSteps(run: HistoryRun): Promise<void> {
    const documents = [...run.unsaved.values()];
    run.unsaved.clear();
    const failed: string[] = [];
    for (const d of documents) {
      if (!(await d.save())) failed.push(path.basename(d.uri.fsPath));
    }
    if (failed.length === 0) return;
    const { action, steps } = this.outcomeOf(run);
    throw new SaveError(
      `${action === "undo" ? "Undid" : "Redid"} ${plural(steps, "step")} in the editor, but ${failed.join(" and ")} could not be saved, so the app was not reloaded. Save the file yourself.`,
    );
  }

  /** What a run came to so far, as the webview is told. Only after its first step. */
  private outcomeOf(run: HistoryRun): { action: "undo" | "redo"; entry: HistoryItem; steps: number; history: HistoryOutcome } {
    const { entry, action: lastAction } = run.last!;
    const moved = this.historyCursor - run.from;
    const steps = Math.abs(moved);
    const note = [...run.notes].map((n) => n.replace(/^Nothing to/, "There was nothing more to")).join(" ");
    return {
      action: moved === 0 ? lastAction : moved < 0 ? "undo" : "redo",
      entry,
      steps,
      history: {
        steps,
        ...(run.stopped ? { stopped: { label: run.stopped.label, message: errorMessage(run.stopped.error), left: Math.abs(run.target - this.historyCursor) } } : {}),
        ...(note ? { note } : {}),
      },
    };
  }

  /**
   * The Flutter tool only reloads files modified after its previous compile
   * started, and Dart reads file times in whole seconds on Windows: an edit
   * saved within the same second as the last reload would be skipped. Called
   * before writing, so the save itself lands in a later second and the reload
   * can follow it immediately (a delayed reload races Dart-Code's reload-on-save).
   */
  private async waitPastLastReload(): Promise<void> {
    if (this.connection.mode === "none") return;
    const wait = Math.floor(this.lastReloadAt / 1000) * 1000 + 1000 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait + 10));
  }

  private ensureReloadSeesFile(file: string): void {
    const next = Math.floor(this.lastReloadAt / 1000) * 1000 + 1000;
    if (fs.statSync(file).mtimeMs < next) {
      const now = new Date(Math.max(Date.now(), next + 10));
      fs.utimesSync(file, now, now);
    }
    this.reloadedAs.set(fileKey(file), fs.statSync(file).mtimeMs);
  }

  /** Whether [file] is as a reload from here last took it: a change made here, not one saved in the editor. */
  private isReloaded(file: string): boolean {
    try {
      return this.reloadedAs.get(fileKey(file)) === fs.statSync(file).mtimeMs;
    } catch {
      return true; // Gone again.
    }
  }

  private async reloadAfterEdit(
    action: EditAction,
    label: string,
    result: TransformResult,
    key: SourceKey | undefined,
    run?: HistoryRun,
  ): Promise<void> {
    this.postHistory();
    if (this.canvasMode === "components" && this.runtimeConnected) {
      return this.reloadComponentsAfterEdit(action, label, result, key, run);
    }
    if (this.connection.mode === "none" || !this.companion) {
      this.appErrors.notReloaded();
      this.post({ kind: "applied", action, label, result, ...(run ? { history: this.outcomeOf(run).history } : {}) });
      return;
    }
    this.applying = true;
    clearTimeout(this.reloadTimer);
    this.post({ kind: "transaction", phase: "reloading", label, ...(run ? { history: run.progress } : {}) });
    try {
      this.selectedKey = key;
      const { ms: reloadMs, error: reloadError } = await this.hotReload(run ? [...run.touched] : [result.file], action);
      // Pressed again meanwhile: the outcome is told once, after the last step.
      if (run && this.moreSteps(run)) return run.watches.forEach((w) => w.again());
      // Its answers come after everything the app reported while it rebuilt.
      await this.refreshAfterChange();
      if (run && this.moreSteps(run)) return run.watches.forEach((w) => w.again());
      const history = run && this.outcomeOf(run).history;
      const appError = this.appErrorAfter(this.appErrors, reloadError, action, label, history?.steps);
      this.post({ kind: "applied", action, runtimeId: this.selectedId, label, result, reloadMs, reloadError, ...(appError ? { appError } : {}), ...(history ? { history } : {}) });
    } finally {
      this.applying = false;
    }
  }

  /**
   * Writes a change. What the app reports from here on may be the change's
   * doing: saving alone can make an editor or the previewer reload it.
   */
  private async writeChange(write: () => Promise<void>): Promise<void> {
    const watches = this.canvasMode === "components" ? [this.appErrors, this.previewErrors] : [this.appErrors];
    for (const w of watches) w.begin();
    try {
      await write();
    } catch (e) {
      for (const w of watches) w.notReloaded();
      throw e;
    }
  }

  /** Hot reloads after a write to [files]; failures are returned, not thrown, because the write stands. */
  private async hotReload(files: readonly string[], reason: string): Promise<{ ms?: number; error?: string }> {
    // Saved while it reloads: may have come too late for it.
    const saved = [...this.savedFiles];
    try {
      for (const file of files) this.ensureReloadSeesFile(file);
      const reload = await withTimeout(
        this.companion!.request("session.hotReload", {}),
        RELOAD_TIMEOUT_MS,
        `Hot reload did not finish within ${RELOAD_TIMEOUT_MS / 1000} s.`,
      );
      this.lastReloadAt = Date.now();
      this.unreloadedFiles = [];
      for (const file of saved) this.savedFiles.delete(file);
      this.stats.lastReloadMessage = reload.message;
      this.log.appendLine(`[reload] ${reason}: ${reload.message} (${reload.ms} ms)`);
      return { ms: reload.ms };
    } catch (e) {
      const error = errorMessage(e);
      this.unreloadedFiles = files;
      this.log.appendLine(`[reload] ${error}`);
      return { error };
    }
  }

  /** Reloads again after a failed reload. Writes nothing: the saved edit and the history stay as they are. */
  async retryReload(): Promise<void> {
    if (this.connection.mode === "none" || !this.companion) throw new Error("No app is running. Start your app first.");
    this.applying = true;
    clearTimeout(this.reloadTimer);
    this.post({ kind: "transaction", phase: "reloading", label: "Hot reload" });
    this.appErrors.begin();
    try {
      const { ms, error } = await this.hotReload([...new Set([...this.unreloadedFiles, ...this.savedFiles])].filter((f) => fs.existsSync(f)), "retry");
      await this.refreshAfterChange();
      const appError = this.appErrorAfter(this.appErrors, error);
      this.post({ kind: "reloaded", action: "reload", ms, error, ...(appError ? { appError } : {}) });
    } finally {
      this.applying = false;
    }
  }

  /**
   * Full restart, for edits hot reload can't show (const widgets, initState).
   * Launched sessions only: attached apps are restarted by the tool that owns them.
   */
  async hotRestart(): Promise<void> {
    if (this.connection.mode !== "launched" || !this.companion) {
      throw new Error("Hot restart is only available for apps started by Widgetloom. Restart from your debugger.");
    }
    this.applying = true;
    clearTimeout(this.reloadTimer);
    this.post({ kind: "transaction", phase: "reloading", label: "Hot restart" });
    this.appErrors.begin();
    try {
      let ms: number | undefined;
      let error: string | undefined;
      const saved = [...this.savedFiles];
      try {
        const r = await withTimeout(
          this.companion.request("session.hotRestart", {}),
          RELOAD_TIMEOUT_MS,
          `Hot restart did not finish within ${RELOAD_TIMEOUT_MS / 1000} s.`,
        );
        ms = r.ms;
        this.lastReloadAt = Date.now();
        this.unreloadedFiles = [];
        for (const file of saved) this.savedFiles.delete(file);
        this.log.appendLine(`[restart] ${r.message} (${r.ms} ms)`);
      } catch (e) {
        error = errorMessage(e);
        this.log.appendLine(`[restart] ${error}`);
      }
      // A restart drops the on-device select mode with the rest of the app state.
      if (this.connection.deviceSelect) this.setConnection({ ...this.connection, deviceSelect: false });
      await this.refreshAfterChange();
      const appError = this.appErrorAfter(this.appErrors, error);
      this.post({ kind: "reloaded", action: "restart", ms, error, ...(appError ? { appError } : {}) });
    } finally {
      this.applying = false;
    }
  }

  private postHistory(): void {
    this.post({
      kind: "history",
      cursor: this.historyCursor,
      ...(this.historyTrimmed ? { trimmed: true } : {}),
      entries: this.history.map(({ id, label, file, line, changedLines, removedLines, addedLines, widget }) => ({ id, label, file, line, changedLines, removedLines, addedLines, widget })),
    });
  }

  /** Test hook. */
  get historyState(): { labels: string[]; cursor: number } {
    return { labels: this.history.map((h) => h.label), cursor: this.historyCursor };
  }


  // --------------------------------------------------------- component canvas

  /** Previewer-coordinate rects of the last layout, before the cells are placed. */
  private previewRawRects: Record<string, WidgetLayout> = {};
  private componentLayout: ReturnType<typeof layoutComponentCanvas> | undefined;

  private postComponents(patch: Partial<ComponentCanvasState>): void {
    this.componentState = { ...this.componentState, ...patch };
    this.sendComponents();
  }

  private sendComponents(): void {
    const { status } = this.componentState;
    this.post({
      kind: "componentCanvas",
      state: {
        ...this.componentState,
        ...(status === "starting" ? { elapsedMs: Date.now() - this.previewStartedAt } : {}),
        ...((status === "starting" || status === "error") && this.previewLog.length > 0 ? { log: [...this.previewLog] } : {}),
      },
    });
  }

  private previewStartedAt = 0;
  /** Goes up with every start and cancel, so an earlier start knows it is over. */
  private previewRun = 0;
  /** What the previewer printed last, for "Details". */
  private previewLog: string[] = [];

  /** Goes to the output channel as always, and is kept for "Details" too. */
  private readonly previewOutput = {
    appendLine: (line: string): void => {
      this.log.appendLine(line);
      this.previewLog = [...this.previewLog, line.replace(/^\[previewer\] /, "").slice(0, 500)].slice(-PREVIEW_LOG_LINES);
      if (this.componentState.status === "starting") this.sendComponents();
    },
  };

  /** The Flutter package to preview: the running app's, else one picked from the workspace. */
  private async previewProjectDir(): Promise<string | undefined> {
    if (this.previewer) return this.previewer.projectDir;
    for (const r of this.records.values()) {
      const dir = r.source?.file ? packageRootOf(r.source.file) : undefined;
      if (dir) return dir;
    }
    return pickFlutterProject();
  }

  /**
   * Shows the `@Preview` cells instead of the app. Starts `flutter widget-preview`
   * the first time (a cold start of about a minute) and keeps it running.
   */
  async openComponentCanvas(): Promise<void> {
    this.openEditor({ autoAttach: false });
    if (this.canvasMode !== "components") {
      this.appSelectedKey = this.selectedKey;
      this.canvasMode = "components";
      this.resetTree();
    }
    this.postComponents({ open: true });
    if (!(this.componentState.status === "ready" && this.previewCompanion?.isRunning)) await this.startPreviewer();
    if (this.canvasMode === "components") await this.refresh();
  }

  /** Back to the running app. The previewer keeps running for the next visit. */
  async closeComponentCanvas(): Promise<void> {
    if (this.canvasMode === "app") return;
    this.canvasMode = "app";
    this.resetTree();
    this.selectedKey = this.appSelectedKey;
    this.postComponents({ open: false });
    if (this.runtimeConnected) await this.refresh();
  }

  /** Gives up preparing the previews, or puts a failed start away. */
  async cancelComponentCanvas(): Promise<void> {
    if (this.componentState.status === "starting") {
      this.previewRun++;
      this.previewStarting = undefined;
      this.stopPreviewer();
      this.previewOutput.appendLine("[previewer] cancelled");
    }
    if (this.componentState.status !== "ready") this.postComponents({ status: "off", detail: undefined });
    await this.closeComponentCanvas();
  }

  private resetTree(): void {
    this.resetPicture();
    this.records.clear();
    this.rootIds = [];
    this.selectedId = undefined;
    this.selectedKey = undefined;
    this.laidOut.clear();
    this.post({ kind: "widgetTree", records: [], rootIds: [] });
  }

  private startPreviewer(): Promise<void> {
    if (this.previewStarting) return this.previewStarting;
    const run = ++this.previewRun;
    const starting = (async () => {
      this.previewLog = [];
      this.previewStartedAt = Date.now();
      // Said at once: finding the project and starting the tool take a moment of their own.
      this.postComponents({ status: "starting", detail: undefined });
      let projectDir: string | undefined;
      let sdk: FlutterSdk;
      try {
        projectDir = await this.previewProjectDir();
        // Cancelled while the project was picked.
        if (this.previewRun !== run) return;
        if (!projectDir) return this.postComponents({ status: "off", detail: undefined });
        sdk = this.findSdk();
      } catch (e) {
        if (this.previewRun === run) this.postComponents({ status: "error", detail: errorMessage(e) });
        throw e;
      }
      this.stopPreviewer();
      this.previewStartedAt = Date.now();
      const previewer = new Previewer(sdk, projectDir, this.previewOutput);
      this.previewer = previewer;
      let client: CompanionClient | undefined;
      const progress = (detail: string) => {
        if (this.previewer === previewer) this.postComponents({ status: "starting", detail });
      };
      progress("Starting Flutter's preview tool…");
      try {
        const { wsUri } = await previewer.start(progress);
        if (this.previewer !== previewer) return;
        progress("Reading the previews…");
        const started = (client = (await CompanionClient.start(this.context.extensionPath, sdk, projectDir, this.log)).client);
        started.onNotification((n) => {
          if (n.method === "app.frame") this.onPreviewFrame();
          if (n.method === "app.error") this.onAppError(this.previewErrors, n.params);
          if (n.method === "app.reloaded") this.previewErrors.reloaded();
        });
        started.onExit(() => {
          if (this.previewCompanion !== started) return;
          this.previewCompanion = undefined;
          this.postComponents({ status: "error", detail: "The previews stopped answering. Choose Try again." });
        });
        await started.request("session.attach", { wsUri });
        if (this.previewer !== previewer) return started.dispose();
        this.previewCompanion = started;
        previewer.onExit((code) => {
          if (this.previewer !== previewer) return;
          this.previewOutput.appendLine(`[previewer] exited with code ${code}`);
          this.postComponents({ status: "error", detail: "The previews stopped. Choose Try again." });
        });
        this.postComponents({ status: "ready", detail: undefined });
      } catch (e) {
        if (this.previewCompanion !== client) client?.dispose();
        // Cancelled: whatever it says while it is being stopped is no failure.
        if (this.previewer !== previewer) return;
        const why = e instanceof PreviewerError ? e.message : "The previews could not be prepared. Choose Try again.";
        if (!(e instanceof PreviewerError)) this.previewOutput.appendLine(`[previewer] ${errorMessage(e)}`);
        this.stopPreviewer();
        this.postComponents({ status: "error", detail: why });
        throw new Error(why);
      }
    })().finally(() => {
      if (this.previewStarting === starting) this.previewStarting = undefined;
    });
    this.previewStarting = starting;
    return starting;
  }

  private stopPreviewer(): void {
    this.previewErrors.reset();
    const companion = this.previewCompanion;
    this.previewCompanion = undefined;
    companion?.dispose();
    const previewer = this.previewer;
    this.previewer = undefined;
    previewer?.dispose();
    this.cellFacts.clear();
  }

  /** Rects in the previewer, with a timeout and one retry (expression evaluation can stall after a preview is added). */
  private async previewRects(runtime: CompanionClient, ids: string[]) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await withTimeout(runtime.request("inspector.rects", { runtimeIds: ids }), PREVIEW_RECTS_TIMEOUT_MS, "Preview layout did not answer in time.");
      } catch (e) {
        if (attempt >= 2) throw e;
        this.log.appendLine(`[components] rects: ${errorMessage(e)}; retrying`);
      }
    }
  }

  /** Name, group, size… of each cell, from the previewer's wrapper properties (cached by the cell's source). */
  private async ensureCellFacts(): Promise<Record<string, CellFacts>> {
    const out: Record<string, CellFacts> = {};
    const runtime = this.runtime;
    for (const cell of this.records.values()) {
      if (!isPreviewCellRecord(cell)) continue;
      const root = cell.children.map((c) => this.records.get(c)).find(Boolean);
      const key = root?.source ? `${root.source.file}:${root.source.line}:${root.source.column}` : cell.runtimeId;
      let facts = this.cellFacts.get(key);
      if (!facts && runtime) {
        const props = await runtime.request("inspector.properties", { runtimeId: cell.runtimeId }).catch(() => undefined);
        facts = cellFactsFromProperties(props?.properties);
        if (props) this.cellFacts.set(key, facts);
      }
      out[cell.runtimeId] = facts ?? {};
    }
    return out;
  }

  private cellFactsSnapshot: Record<string, CellFacts> = {};

  /** Places the cells on the canvas surface; returns the moved rects. */
  private placeCells(): Record<string, WidgetLayout> {
    this.componentLayout = layoutComponentCanvas(this.records, this.rootIds, this.previewRawRects, this.cellFactsSnapshot);
    return this.componentLayout.rects;
  }

  /**
   * How far each cell overflows. Asked of the cells themselves: Flutter's
   * report names the component's code, which every cell of it shares, and is
   * cut short after the first one.
   */
  private async cellOverflows(runtimeIds: string[]): Promise<(string | null)[]> {
    if (runtimeIds.length === 0) return [];
    try {
      return (await withTimeout(this.runtime!.request("inspector.overflows", { runtimeIds }), PICTURE_TIMEOUT_MS, "no answer from the previews")).pixels;
    } catch (e) {
      this.log.appendLine(`[components] overflow: ${errorMessage(e)}`);
      return [];
    }
  }

  /** Screenshots every cell and sends the canvas. */
  private async refreshCells(): Promise<void> {
    const layout = this.componentLayout;
    if (!layout || this.canvasMode !== "components") return;
    const cells: PreviewCell[] = [];
    let failed: string | undefined;
    const overflows = await this.cellOverflows(layout.cells.map((c) => c.rootId));
    for (const cell of layout.cells) {
      // One cell that never answers says enough: don't wait as long for every other one.
      const wait = failed === undefined ? PICTURE_TIMEOUT_MS * 2 : HIDDEN_PICTURE_TIMEOUT_MS;
      const shot = await withTimeout(
        this.runtime!.request("inspector.screenshot", { runtimeId: cell.rootId, pixelRatio: 2 }), wait, "no picture in time",
      ).catch((e) => {
        this.log.appendLine(`[components] screenshot ${cell.name}: ${errorMessage(e)}`);
        failed ??= `${cell.name}: ${errorMessage(e)}`;
        return undefined;
      });
      const overflow = overflows[cells.length];
      cells.push({ ...cell, frameId: ++this.cellFrameId, ...(shot ? { pngBase64: shot.pngBase64 } : {}), ...(overflow ? { overflow } : {}) });
    }
    this.stats.cellScreenshots += cells.length;
    this.postComponents({ cells, groups: layout.groups, surface: layout.surface });
    if (failed !== undefined) this.markStale("failed", failed);
    else if (this.layoutError !== undefined) this.markStale("layout", this.layoutError);
    else this.clearStale();
  }

  /** The previewer drew frames (it reloads by itself when a file is saved). */
  private onPreviewFrame(): void {
    this.lastPreviewFrameAt = Date.now();
    const waiters = this.previewFrameWaiters;
    this.previewFrameWaiters = [];
    waiters.forEach((w) => w());
    if (this.canvasMode === "components") void this.repaint();
  }

  private repaintCells(): Promise<void> {
    this.layoutBusy = (async () => {
      if (await this.refreshLayout()) {
        this.stats.autoRefreshes++;
        await this.refresh();
        return;
      }
      await this.refreshCells();
    })()
      .catch((e) => {
        this.log.appendLine(`[components] ${errorMessage(e)}`);
        this.markStale("failed", errorMessage(e));
      })
      .finally(() => (this.layoutBusy = undefined));
    return this.layoutBusy;
  }

  /**
   * Waits for the previewer's own reload after a save: its first frame at
   * least [PREVIEW_SETTLE_MS] after [since] (the previewer sends no reload
   * event), or [PREVIEW_RELOAD_TIMEOUT_MS] at most.
   */
  private async waitForPreviewReload(since: number): Promise<void> {
    const deadline = since + PREVIEW_RELOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const frame = new Promise<void>((resolve) => this.previewFrameWaiters.push(resolve));
      await Promise.race([frame, new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now())))]);
      if (this.lastPreviewFrameAt >= since + PREVIEW_SETTLE_MS) {
        // Frames come in a burst while the reloaded cells draw: let it finish.
        await new Promise((r) => setTimeout(r, 150));
        return;
      }
    }
    this.log.appendLine("[components] no frame from the previewer after the edit; refreshing anyway");
  }

  /** After a write in the component canvas: the previewer reloads itself; the running app is hot reloaded as usual. */
  private async reloadComponentsAfterEdit(action: EditAction, label: string, result: TransformResult, key: SourceKey | undefined, run?: HistoryRun): Promise<void> {
    this.applying = true;
    clearTimeout(this.reloadTimer);
    this.post({ kind: "transaction", phase: "reloading", label, ...(run ? { history: run.progress } : {}) });
    try {
      this.selectedKey = key;
      this.cellFacts.clear();
      const started = Date.now();
      const app: Promise<{ ms?: number; error?: string }> =
        this.connection.mode !== "none" && this.companion ? this.hotReload(run ? [...run.touched] : [result.file], action) : Promise.resolve({});
      const [appReload] = await Promise.all([app, this.waitForPreviewReload(started)]);
      this.stats.previewReloadMs = Date.now() - started;
      if (run && this.moreSteps(run)) return run.watches.forEach((w) => w.again());
      this.cellFactsSnapshot = {};
      await this.refreshAfterChange();
      if (run && this.moreSteps(run)) return run.watches.forEach((w) => w.again());
      const history = run && this.outcomeOf(run).history;
      const inPreview = this.appErrorAfter(this.previewErrors, undefined, action, label, history?.steps);
      const inApp = this.appErrorAfter(this.appErrors, appReload.error, action, label, history?.steps);
      const appError = inPreview?.fresh ? inPreview : inApp?.fresh ? inApp : (inPreview ?? inApp);
      this.post({ kind: "applied", action, runtimeId: this.selectedId, label, result, reloadMs: Date.now() - started, reloadError: appReload.error, ...(appError ? { appError } : {}), ...(history ? { history } : {}) });
    } finally {
      this.applying = false;
    }
  }

  /** Sends the `@Preview` around [runtimeId] (cell properties and parameters) for the inspector. */
  private async sendPreviewInfo(runtimeId: string): Promise<void> {
    const cell = cellOf(this.records, runtimeId);
    const root = cell?.children.map((c) => this.records.get(c)).find(Boolean);
    if (!cell || !root?.source) return;
    try {
      const uri = this.workspaceUri(root.source.file);
      const folder = vscode.workspace.getWorkspaceFolder(uri)!;
      const document = await vscode.workspace.openTextDocument(uri);
      const content = document.getText();
      const companion = await this.ensureCompanion();
      const info = await companion.request("engine.preview", {
        file: uri.fsPath,
        line: root.source.line,
        column: root.source.column,
        workspaceRoot: folder.uri.fsPath,
        content,
      });
      if (this.selectedId !== runtimeId) return;
      this.post({ kind: "previewInfo", runtimeId, cellId: cell.runtimeId, info });
    } catch (e) {
      this.log.appendLine(`[components] preview info: ${errorMessage(e)}`);
    }
  }

  /** Preview operations edit the previews file at the cell's root widget. */
  private async computePreviewOperation(op: PreviewOperation, batch?: EditBatch): Promise<PendingEdit> {
    if (this.canvasMode !== "components") throw new Error("Previews can only be changed among the components. Open the component canvas first.");
    const cell = cellOf(this.records, this.record(op.widgetId).runtimeId);
    const root = cell?.children.map((c) => this.records.get(c)).find(Boolean);
    if (!cell || !root?.source) throw new Error("No preview is selected. Select one first.");
    const computed = await this.computeAt(root.source.file, root.source.line, root.source.column, op, batch);
    return { computed, selected: root, label: describePreviewOperation(op, cell) };
  }

  // ---------------------------------------------------------------- disposal

  async shutdown(): Promise<void> {
    clearTimeout(this.reloadTimer);
    clearTimeout(this.inspectTimer);
    clearTimeout(this.staleTimer);
    this.appErrors.reset();
    this.stopStream();
    this.stopPreviewer();
    const companion = this.companion;
    this.companion = undefined;
    await companion?.shutdown();
  }

  dispose(): void {
    clearTimeout(this.inspectTimer);
    this.documentChanges.dispose();
    this.configChanges.dispose();
    this.libWatcher.dispose();
    clearTimeout(this.symbolsTimer);
    this.panel?.dispose();
    this.dartCode.dispose();
    void this.shutdown();
  }

  /** Test hook. */
  get companionClient(): CompanionClient | undefined {
    return this.companion;
  }

  /** Test hook: the companion attached to `flutter widget-preview` (component canvas). */
  get previewCompanionClient(): CompanionClient | undefined {
    return this.previewCompanion;
  }
}

export function normalizeVmServiceUri(input: string): string | undefined {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return undefined;
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return undefined;
  if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") return undefined;
  if (!url.pathname.endsWith("/ws")) url.pathname = `${url.pathname.replace(/\/$/, "")}/ws`;
  return url.toString();
}

/** Flutter apps (pubspec.yaml with the Flutter SDK, plus lib/main.dart) in the workspace. */
async function flutterApps(): Promise<string[]> {
  const pubspecs = await vscode.workspace.findFiles("**/pubspec.yaml", "**/{build,.dart_tool,ios,android,linux,macos,windows,web}/**", 50);
  const apps: string[] = [];
  for (const uri of pubspecs) {
    const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
    const dir = path.dirname(uri.fsPath);
    if (/^\s+flutter:\s*\r?\n\s+sdk:\s*flutter/m.test(text) && fs.existsSync(path.join(dir, "lib", "main.dart"))) {
      apps.push(dir);
    }
  }
  return apps;
}

/** Directory of the nearest pubspec.yaml above [file] (not above [stopAt], when given), or undefined. */
export function packageRootOf(file: string, stopAt?: string): string | undefined {
  let dir = path.dirname(path.resolve(file));
  const stop = stopAt === undefined ? undefined : path.resolve(stopAt);
  for (;;) {
    if (fs.existsSync(path.join(dir, "pubspec.yaml"))) return dir;
    const parent = path.dirname(dir);
    if (dir === stop || parent === dir) return undefined;
    dir = parent;
  }
}

function isWithin(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** The index without absolute paths, for the webview. */
export function toWebviewSymbols(r: Extract<ProjectSymbolsResult, { ok: true }>): ProjectSymbols {
  const strip = <T extends { file: string }>({ file: _file, ...rest }: T) => rest;
  return {
    packageName: r.packageName,
    components: r.components.map(strip),
    screens: r.screens.map(strip),
    colors: r.colors.map(strip),
    colorSchemeRoles: r.colorSchemeRoles,
    fileCount: r.fileCount,
    elapsedMs: r.elapsedMs,
  };
}

async function pickFlutterProject(): Promise<string | undefined> {
  const apps = await flutterApps();
  if (apps.length === 0) {
    void vscode.window.showWarningMessage("Widgetloom: no Flutter app (pubspec.yaml + lib/main.dart) in this workspace.");
    return undefined;
  }
  if (apps.length === 1) return apps[0];
  return (
    await vscode.window.showQuickPick(
      apps.map((dir) => ({ label: path.basename(dir), description: vscode.workspace.asRelativePath(dir), dir })),
      { title: "Widgetloom: which app?" },
    )
  )?.dir;
}

export function errorMessage(e: unknown): string {
  if (e instanceof CompanionError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

const editMessages: ReadonlySet<WebviewToHost["kind"]> = new Set([
  "previewOperation", "applyOperation", "previewOperations", "applyOperations", "applyPreview", "historyJump",
]);
const editCommands: ReadonlySet<HostCommand> = new Set(["undo", "redo", "retryReload"]);

const PREVIEW_RECTS_TIMEOUT_MS = 8000;
const PREVIEW_LOG_LINES = 60;
const PREVIEW_SETTLE_MS = 300;
/** The widgets with a Fill mode. */
const fillTypes: ReadonlySet<string> = new Set(["Container", "SizedBox"]);
const PREVIEW_RELOAD_TIMEOUT_MS = 6000;

/** The previewer's wrapper record, shown as a cell (not editable itself). */
function asPreviewCellRecord(r: WidgetRecord): WidgetRecord {
  if (!isPreviewCellRecord(r)) return r;
  return {
    ...r,
    description: previewNameFromDescription(r.description) ?? r.description,
    editable: false,
    editKind: "custom",
    supportedOperations: [],
    unsupportedReason: "A @Preview cell. Select a widget inside it to edit the component, or change the cell in the Preview section.",
  };
}

export function describePreviewOperation(op: PreviewOperation, cell: WidgetRecord): string {
  const name = cell.description ?? "preview";
  switch (op.type) {
    case "addPreviewVariant":
      return op.name ? `Add preview “${op.name}”` : `Add variant of “${name}”`;
    case "addPreviewToggle":
      return `Add ${op.parameter} toggle to “${name}”`;
    case "setPreviewArgument":
      return `Preview “${name}”: ${op.name} → ${describeValue(op.value)}`;
    case "setPreviewOptions": {
      const parts = [
        op.size !== undefined ? (op.size ? `size ${op.size.width}×${op.size.height}` : "no size") : undefined,
        op.brightness !== undefined ? (op.brightness ?? "default brightness") : undefined,
        op.textScaleFactor !== undefined ? (op.textScaleFactor ? `text ×${op.textScaleFactor}` : "default text size") : undefined,
        op.name !== undefined ? `name “${op.name}”` : undefined,
      ].filter(Boolean);
      return `Preview “${name}”: ${parts.join(", ")}`;
    }
  }
}
