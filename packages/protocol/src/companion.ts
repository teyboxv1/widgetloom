import type {
  RuntimeTextStyle,
  AppErrorInfo,
  AppState,
  FillFacts,
  ColorTokenInfo,
  ConnectionMode,
  InspectRequest,
  InspectResult,
  LiveValue,
  PreviewInfo,
  ProjectSymbolsResult,
  ProjectComponent,
  TransformRequest,
  TransformResult,
  WidgetLayout,
  WidgetProperty,
  WidgetRecord,
} from "./model";

/** Must match `companionProtocolVersion` in packages/dart-runtime/lib/src/companion.dart. */
export const companionProtocolVersion = 16;

export interface DeviceInfo {
  id: string;
  name: string;
  platform: string;
  emulator: boolean;
}

export interface SessionStatus {
  connected: boolean;
  mode: ConnectionMode;
  appId?: string;
  deviceId?: string;
  wsUri?: string;
}

/** Companion JSON-RPC methods: name -> [params, result]. */
export interface CompanionMethods {
  initialize: [
    Record<string, never>,
    {
      protocolVersion: number;
      dartVersion: string;
      dartSdkPath: string | null;
      supportedWidgets: Record<string, string[]>;
    },
  ];
  shutdown: [Record<string, never>, null];
  "engine.compute": [TransformRequest, TransformResult];
  /** Read-only AST classification. Never writes the file. */
  "engine.inspect": [InspectRequest, InspectResult];
  /** Read-only: the `@Preview` function returning the widget at the location (Phase 7 S5). */
  "engine.preview": [InspectRequest, PreviewInfo];
  /** The `Icons` constant names of the project's Flutter SDK, read from the Icon at the request location. */
  /** Taps the app at logical pixels, inside the app (works on web, where there is no adb). */
  "inspector.tap": [{ x: number; y: number }, null];
  /**
   * Where to tap to show the tab screen [className] (at [runtimeId] when it is in
   * the tree), or why there is no such place. Read only. [own]: the project's widget classes.
   */
  "inspector.tabRoute": [{ runtimeId?: string; className: string; own: string[] }, { x: number; y: number } | { why: TabRouteReason }];
  "engine.iconNames": [
    InspectRequest,
    { ok: true; library: string; names: string[] } | { ok: false; error: { code: string; message: string } },
  ];
  /** The colour tokens of the package holding `file` (Phase 7 S3). Uses are counted by `engine.projectSymbols` alone. */
  "engine.tokens": [{ file: string }, { ok: true; tokens: ColorTokenInfo[] } | { ok: false; error: { code: string; message: string } }];
  /** Read-only index of the package's own widgets, screens and colour tokens (sidebar, Studio S4). */
  "engine.projectSymbols": [{ packageRoot: string; workspaceRoot?: string }, ProjectSymbolsResult];
  /** The package's own widget classes, for the insert palette's Project group. Read-only. */
  "engine.components": [
    { packageRoot: string; workspaceRoot?: string },
    { ok: true; components: ProjectComponent[] } | { ok: false; error: { code: string; message: string } },
  ];
  "devices.list": [Record<string, never>, DeviceInfo[]];
  "session.start": [{ projectDir: string; deviceId: string; target?: string }, SessionStatus];
  "session.attach": [{ wsUri: string }, SessionStatus];
  /** Shows exactly these in the app without changing its code. `shown`: how many it could. */
  "inspector.live": [{ values: LiveValue[] }, { shown: number; elapsedMs: number }];
  "session.stop": [Record<string, never>, null];
  "session.status": [Record<string, never>, SessionStatus];
  "session.hotReload": [Record<string, never>, { message: string; ms: number }];
  /** Full restart of a launched app; attached sessions get `noSession`. Runtime ids are all new afterwards. */
  "session.hotRestart": [Record<string, never>, { message: string; ms: number }];
  "inspector.tree": [Record<string, never>, { rootIds: string[]; records: WidgetRecord[]; elapsedMs: number }];
  "inspector.properties": [
    { runtimeId: string },
    { properties: WidgetProperty[]; textDirection: "ltr" | "rtl" | "unavailable"; text?: RuntimeTextStyle },
  ];
  "inspector.setSelectMode": [{ enabled: boolean }, { enabled: boolean }];
  "inspector.layout": [
    { runtimeId: string },
    { size?: { width: string; height: string }; constraints?: unknown },
  ];
  "inspector.screenshot": [
    { runtimeId?: string; pixelRatio?: number },
    { pngBase64: string; logicalWidth: number; logicalHeight: number; elapsedMs: number },
  ];
  /** Whether the app is drawing at all: minimised, covered or in the background it isn't. */
  "inspector.appState": [Record<string, never>, AppState];
  /** What the running layout allows for each widget; null where it can't be told. */
  "inspector.fill": [{ runtimeIds: string[] }, { facts: (FillFacts | null)[] }];
  /** By how many pixels the contents of each widget overflow, as Flutter reports the number; null where nothing does. */
  "inspector.overflows": [{ runtimeIds: string[] }, { pixels: (string | null)[] }];
  /** Screen rectangles of widgets in the current tree (ids from the last `inspector.tree`). */
  "inspector.rects": [
    { runtimeIds: string[] },
    {
      rects: Record<string, WidgetLayout>;
      devicePixelRatio: number;
      physicalWidth: number;
      physicalHeight: number;
      app?: AppState;
      elapsedMs: number;
    },
  ];
}

/** See `TabRoute` in packages/dart-runtime/lib/src/tab_route.dart. */
export type TabRouteReason = "notBuilt" | "route" | "hidden" | "noTabs" | "unsure" | "disabled" | "offscreen" | "overlay";

export type CompanionMethod = keyof CompanionMethods;

/** Server-initiated notifications. */
export interface CompanionNotifications {
  "session.log": { event: string; message?: string };
  "session.exited": { exitCode: number };
  /** The app was hot reloaded (by us, Dart-Code, or the terminal). */
  "app.reloaded": Record<string, never>;
  /** A widget was tapped in on-device select mode (nearest project location). */
  "inspector.deviceSelection": { file?: string; line?: number; column?: number };
  /** The app drew new frames (throttled: after 250 ms of quiet, or at most once a second while animating). */
  "app.frame": Record<string, never>;
  /** Chrome's picture of the app while live values change, then the end of them. */
  "app.picture": { jpegBase64: string; logicalWidth: number; logicalHeight: number };
  "app.pictureEnd": Record<string, never>;
  /** Flutter reported an exception. Errors from before the connection are replayed once. */
  "app.error": AppErrorInfo;
}

/** JSON-RPC error codes used by the companion. */
export const RpcErrorCode = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  noSession: -32001,
  sessionFailed: -32002,
} as const;
