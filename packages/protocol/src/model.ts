import type { SourcePosition } from "./batch";

/**
 * Contract between the extension host, the visual editor (webview) and the
 * Dart companion process. The Dart side mirrors these types by hand in
 * packages/dart-code-engine/lib/src/operations.dart, errors.dart and
 * packages/dart-runtime/lib/src/companion.dart.
 */

/** docs/04-architecture.md, Module C. */
export interface WidgetRecord {
  /** Inspector object id (instance); changes across hot reloads. */
  runtimeId: string;
  widgetType: string;
  description?: string;
  parentRuntimeId?: string | null;
  children: string[];
  /** Flutter `creationLocation`: 1-based line/column of the constructor name. */
  source?: {
    file: string;
    line: number;
    column: number;
  };
  createdByLocalProject: boolean;
  editable: boolean;
  /** Why the widget is or isn't editable. */
  editKind: EditKind;
  supportedOperations: string[];
  unsupportedReason?: string;
  /**
   * How many widgets on screen come from this same constructor call. With
   * editKind "repeated" the widget is editable, but an edit changes all of
   * them, so the host always previews it first.
   */
  repeatCount?: number;
  /** Position of this widget among those (tree order, 0-based). */
  repeatIndex?: number;
  /** The first words a Text showed when the tree was read. `WidgetLayout.text` is kept up to date. */
  text?: string;
}

export type EditKind = "editable" | "repeated" | "custom" | "unsupported";

export interface WidgetProperty {
  name: string;
  value: string;
  /** The property has its default value. */
  isDefault?: boolean;
}

/**
 * Effective text direction of one widget: the nearest `Directionality` above
 * it in the running tree. `unavailable` means that walk could not be read.
 * This is not the OS, editor, or browser language.
 */
export type RuntimeTextDirection = "ltr" | "rtl" | "unavailable";

/** Whether the selected constructor's source classification can be used. */
export type SourcePhase = "idle" | "loading" | "resolved" | "unresolved" | "stale" | "failed";

export interface EdgeValues {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const fontWeights = [
  "w100", "w200", "w300", "w400", "w500",
  "w600", "w700", "w800", "w900", "normal", "bold",
] as const;
export type FontWeightName = (typeof fontWeights)[number];

export const textAligns = ["left", "right", "center", "justify", "start", "end"] as const;
export type TextAlignValue = (typeof textAligns)[number];
export const textOverflows = ["clip", "fade", "ellipsis", "visible"] as const;
export type TextOverflowValue = (typeof textOverflows)[number];

export const colorProperties = ["color", "backgroundColor"] as const;
export type ColorProperty = (typeof colorProperties)[number];

/** Mirrors `colorArguments` in the Dart engine: which color properties each widget has, and what they edit. */
export const colorArguments: Record<string, Partial<Record<ColorProperty, string>>> = {
  Container: { color: "color" },
  Text: { color: "color" },
  Icon: { color: "color" },
  ElevatedButton: { backgroundColor: "backgroundColor", color: "foregroundColor" },
  TextButton: { backgroundColor: "backgroundColor", color: "foregroundColor" },
  OutlinedButton: { backgroundColor: "backgroundColor", color: "foregroundColor" },
  FilledButton: { backgroundColor: "backgroundColor", color: "foregroundColor" },
  AppBar: { backgroundColor: "backgroundColor", color: "foregroundColor" },
  Scaffold: { backgroundColor: "backgroundColor" },
  Divider: { color: "color" },
  CircleAvatar: { backgroundColor: "backgroundColor" },
  Card: { color: "color" },
  IconButton: { color: "color" },
};

export const mainAxisAlignments = ["start", "end", "center", "spaceBetween", "spaceAround", "spaceEvenly"] as const;
/** `baseline` is left out: it also needs a `textBaseline` argument. */
export const crossAxisAlignments = ["start", "end", "center", "stretch"] as const;
export type AlignmentValue = (typeof mainAxisAlignments)[number] | (typeof crossAxisAlignments)[number];

/** The nine `Alignment` constants, row by row. For `AlignmentDirectional`, Left is Start and Right is End. */
export const alignment2DValues = [
  "topLeft", "topCenter", "topRight",
  "centerLeft", "center", "centerRight",
  "bottomLeft", "bottomCenter", "bottomRight",
] as const;
export type Alignment2DValue = (typeof alignment2DValues)[number];
export const flexFits = ["tight", "loose"] as const;
export type FlexFitValue = (typeof flexFits)[number];

/**
 * A place in a parent's `children: [...]` list, named by the on-screen widget
 * next to it. Next to a widget made by a `for`, `if` or spread it is next to
 * that whole entry. `end` is the end of the list in the source, whatever is
 * on screen.
 */
export type ChildAnchor = { side: "before" | "after"; widgetId: string } | { side: "end" };

/** 1-based, end exclusive. */
export type SourceRange = [line: number, column: number, endLine: number, endColumn: number];

/**
 * One entry of a `children: [...]` list. `widget` is a constructor call and
 * `expression` any other plain expression: one widget each. The others make
 * any number of widgets, and edits treat them as one block.
 */
export interface ChildEntry {
  kind: "widget" | "expression" | "for" | "if" | "spread" | "nullable";
  at: SourceRange;
  /** Blocks: every widget it can make is a constructor call written in it. */
  local?: boolean;
}

/** A `children:` argument in the inspected file. */
export interface ChildList {
  /** The constructor's header, which `creationLocation` points into. */
  at: SourceRange;
  entries?: ChildEntry[];
  /** Instead of [entries] when `children:` is not a list written there. */
  expression?: string;
}

/** docs/05-visual-operations-protocol.md. */
export type VisualOperation =
  | { type: "setPadding"; widgetId: string; value: EdgeValues }
  | {
      type: "setColor";
      widgetId: string;
      property: ColorProperty;
      /** `#RRGGBB` or `#AARRGGBB`. Exactly one of value and token. */
      value?: string;
      /** A package colour token, e.g. `BrewColors.espresso` (Phase 7 S3). Its import is added when missing. */
      token?: string;
    }
  | {
      type: "setDimension";
      widgetId: string;
      dimension: "width" | "height";
      /** `"infinity"` writes `double.infinity` ("Fill"), for Container and SizedBox only. `"hug"` removes the argument (Phase 7 S2). */
      value: number | "infinity" | "hug";
    }
  /** Width and/or height of a Container or SizedBox in one edit (a corner resize is one transaction). */
  | { type: "setSize"; widgetId: string; width?: number; height?: number }
  | {
      type: "setTextStyle";
      widgetId: string;
      fontSize?: number;
      fontWeight?: FontWeightName;
      /** `TextStyle.height`: line height as a multiple of the font size. */
      lineHeight?: number;
    }
  /** `textAlign:`, `maxLines:` and `overflow:` of a `Text(...)`. */
  | { type: "setTextLayout"; widgetId: string; textAlign?: TextAlignValue; maxLines?: number; overflow?: TextOverflowValue }
  | { type: "setAlignment"; widgetId: string; axis: "main" | "cross"; value: AlignmentValue }
  /** `flex:` (positive integer) and/or `fit:` of an Expanded or Flexible. Expanded refuses `fit`. */
  | { type: "setFlex"; widgetId: string; flex?: number; fit?: FlexFitValue }
  /** `alignment:` of an Align, Container or Stack. An AlignmentDirectional source keeps its family. */
  | { type: "setAlignment2D"; widgetId: string; value: Alignment2DValue }
  /** `spacing:` of a Row or Column (Flutter 3.27+). */
  | { type: "setSpacing"; widgetId: string; value: number }
  /** The literal string of a `Text('...')`. Text from variables, interpolations or `Text.rich` is refused. */
  | { type: "setText"; widgetId: string; value: string }
  /** One radius for all corners: `BoxDecoration.borderRadius` (Container, DecoratedBox) or `ClipRRect.borderRadius`. Per-corner forms are refused. */
  | { type: "setRadius"; widgetId: string; value: number | CornerRadii }
  /** Wraps the widget in `Visibility(visible: false)` to hide it; showing removes a wrapper that only hides (Phase 7 S2). */
  | { type: "setVisible"; widgetId: string; visible: boolean }
  /** An `Opacity` wrapper, 0–1; 1 removes a wrapper that only sets opacity (Phase 7 S2). */
  | { type: "setOpacity"; widgetId: string; value: number }
  /** `Border.all` in a BoxDecoration; width 0 removes it (Phase 7 S2). */
  | { type: "setBorder"; widgetId: string; width: number; color?: string; colorToken?: string }
  /** Edits a colour token's value at its definition; every use changes (Phase 7 S3). Always previewed first. */
  | { type: "setTokenValue"; widgetId: string; token: string; value: string }
  /** One `BoxShadow` in a BoxDecoration; null removes it (Phase 7 S2). */
  | { type: "setShadow"; widgetId: string; value: ShadowValue | null }
  /** `clipBehavior` of a Container (needs a decoration) or Stack (Phase 7 S2). */
  | { type: "setClip"; widgetId: string; value: ClipValue }
  /** The `Icons.*` glyph of an `Icon(...)`, by constant name (`coffee`). Must exist in the project's SDK. */
  | { type: "setIcon"; widgetId: string; value: string }
  /** `margin:` of a Container. */
  | { type: "setMargin"; widgetId: string; value: EdgeValues }
  /**
   * Moves a widget within its parent's list. [anchor] says where, and
   * `targetIndex` is then only the position shown to the user. Without one,
   * `targetIndex` is the final index among the children on screen.
   */
  | { type: "reorderChild"; parentWidgetId: string; widgetId: string; targetIndex: number; anchor?: ChildAnchor }
  /**
   * Moves a widget out of its parent into another widget (Phase 7 S1): into a
   * `children: [...]` list at [anchor] (or `targetIndex`, as in a reorder), or
   * into an empty `child:` slot (index 0). Same file only. A move into the
   * same parent is a reorder.
   */
  | { type: "moveWidget"; widgetId: string; newParentWidgetId: string; targetIndex: number; anchor?: ChildAnchor }
  /**
   * Moves or resizes a `Positioned` inside its `Stack`: sets the given offsets
   * (may be negative) and sizes. The engine refuses three of left/right/width
   * (or top/bottom/height) on one axis.
   */
  | { type: "setPosition"; widgetId: string; left?: number; top?: number; right?: number; bottom?: number; width?: number; height?: number }
  | { type: "deleteWidget"; widgetId: string }
  /**
   * Deletes several widgets of one `children:` list as one edit. The first is
   * the one that is selected; all have the same parent.
   */
  | { type: "deleteWidgets"; widgetIds: string[] }
  /** Puts several widgets of one list, with nothing between them, into one new wrapper. */
  | { type: "wrapWidgets"; widgetIds: string[]; wrapper: GroupKind }
  | { type: "unwrapWidget"; widgetId: string }
  | { type: "wrapWidget"; widgetId: string; wrapper: WrapKind }
  /** Inserts a template at [anchor], or at `index` among the children on screen. */
  | { type: "insertWidget"; parentWidgetId: string; index: number; anchor?: ChildAnchor; template: InsertKind }
  /**
   * Inserts one of the project's own widget classes (Phase 7 S6), with its
   * required constructor parameters filled with typed placeholders. The
   * import is added when the class comes from another file.
   */
  | { type: "insertWidget"; parentWidgetId: string; index: number; anchor?: ChildAnchor; template: "component"; className: string; libraryUri: string }
  /** One value a screen passes to one of the project's own components, by the parameter's name. */
  | { type: "setComponentValue"; widgetId: string; name: string; value: PlainPreviewValue }
  /**
   * Replaces every colour written out in lib/ that has the value of [token] by
   * the token, in all files at once. Always reviewed first. The widget is only
   * the one to keep selected.
   */
  | { type: "linkColor"; widgetId: string; token: string }
  | PreviewOperation
  | ComponentOperation;

/**
 * Edits of a `@Preview` function (Phase 7 S5). `widgetId` is the widget the
 * preview function returns (a cell's root) or the cell itself.
 */
export type PreviewOperation =
  /** Copies the preview function after itself with a new function name and `name:`. */
  | { type: "addPreviewVariant"; widgetId: string; name?: string }
  /** Two copies with the `bool` argument [parameter] false and true. */
  | { type: "addPreviewToggle"; widgetId: string; parameter: string }
  /** One named constructor argument of the preview's widget, as a literal. */
  | { type: "setPreviewArgument"; widgetId: string; name: string; value: PreviewValue }
  /** Cell properties on `@Preview(...)`; null removes the argument, a missing key keeps it. */
  | {
      type: "setPreviewOptions";
      widgetId: string;
      size?: { width: number; height: number } | null;
      brightness?: "light" | "dark" | null;
      textScaleFactor?: number | null;
      name?: string;
    };

/**
 * Create and refactor components (Phase 7 S7). Both may write other files
 * (`TransformResult.otherFiles`): a new `*.previews.dart`, or call sites.
 */
export type ComponentOperation =
  /** Moves the widget into a new StatelessWidget class (the analysis server's EXTRACT_WIDGET) and writes a default preview. */
  | { type: "extractWidget"; widgetId: string; name: string }
  /** Turns a literal argument (`text` for a Text's string, else a named argument) into a constructor parameter of the component around the widget. */
  | { type: "addComponentParameter"; widgetId: string; argument: string; name: string };

export const componentOperations = ["extractWidget", "addComponentParameter"] as const;
export const isComponentOperation = (op: { type: string }): op is ComponentOperation =>
  (componentOperations as readonly string[]).includes(op.type);

/** What the inspector knows about the component a widget is built in (engine inspect, S7). */
export interface ComponentContextInfo {
  className: string;
  kind: "stateless" | "state";
  /** Literals of the widget that can become constructor parameters. */
  parameters: { argument: string; text: string; type: string }[];
}

/** Another file an edit writes (S7). A created file has one edit at offset 0. */
export interface OtherFileChange {
  file: string;
  created: boolean;
  sourceSha256?: string;
  newSha256: string;
  edits: SourceEdit[];
}

export const previewOperations = ["addPreviewVariant", "addPreviewToggle", "setPreviewArgument", "setPreviewOptions"] as const;
export const isPreviewOperation = (op: { type: string }): op is PreviewOperation =>
  (previewOperations as readonly string[]).includes(op.type);

export const previewValueKinds = ["string", "number", "bool", "color", "enum", "icon", "object", "null", "absent"] as const;
export type PreviewValueKind = (typeof previewValueKinds)[number];
/** A literal preview argument. `absent` removes the argument. Colors are `#RRGGBB`/`#AARRGGBB`; enums `Type.value`; icons `Icons.name`. */
export type PlainPreviewValue =
  | { kind: "string" | "color" | "enum" | "icon"; value: string }
  | { kind: "number"; value: number }
  | { kind: "bool"; value: boolean }
  | { kind: "null" | "absent" };
/** `object`: one of the project's own objects by its code, `drinks[2]`, and the library that declares it. */
export type PreviewValue = PlainPreviewValue | { kind: "object"; value: string; library: string };

/** An object of the project that fits a parameter. Only ones that compile there are offered. */
export interface PreviewSample {
  code: string;
  /** What a person calls it, `Cold Brew`, or the code when it has no name. */
  label: string;
  library: string;
}

/** One constructor parameter of a previewed component, with the preview's argument (engine `engine.preview`). */
export interface PreviewParameter {
  name: string;
  type: string;
  required: boolean;
  named: boolean;
  nullable: boolean;
  defaultValue?: string;
  /** How a value is edited; absent for types edited in code. */
  kind?: Exclude<PreviewValueKind, "null" | "absent">;
  /** Enum constants, `Type.value`. */
  options?: string[];
  /** For `object`: what can be picked. */
  samples?: PreviewSample[];
  argument?: { text: string; kind?: string; value?: string | number | boolean };
  editable: boolean;
  reason?: string;
}

export type PreviewInfo =
  | {
      ok: true;
      file: string;
      sourceSha256: string;
      functionName: string;
      widgetType: string;
      annotation: {
        line: number;
        column: number;
        name?: string;
        group?: string;
        size?: { width: number; height: number };
        brightness?: string;
        textScaleFactor?: number;
        hasTheme: boolean;
        hasWrapper: boolean;
      };
      root: { line: number; column: number };
      parameters: PreviewParameter[];
    }
  | { ok: false; file: string; error: { code: string; message: string } };

/** One `@Preview` cell of the component canvas, placed on the canvas surface (logical px). */
export interface PreviewCell {
  /** Runtime id of the cell (the previewer's wrapper record). */
  id: string;
  /** Runtime id of the widget the preview function returns. */
  rootId: string;
  name: string;
  group: string;
  /** `[left, top, width, height]` of the picture on the canvas surface. */
  rect: LayoutRect;
  /** The picture: a screenshot of [rootId]. */
  pngBase64?: string;
  frameId: number;
  brightness?: string;
  size?: string;
  textScaleFactor?: string;
  /** By how many pixels its content overflows, with the number Flutter itself reports. */
  overflow?: string;
}

export interface ComponentCanvasState {
  /** The panel shows the component canvas (not the running app). The previewer keeps running when this is false. */
  open: boolean;
  status: "off" | "starting" | "ready" | "error";
  /** While starting: the step that is under way. After an error: what happened. In plain words, without paths. */
  detail?: string;
  /** While starting: how long it has taken when this was sent. */
  elapsedMs?: number;
  /** What the tools printed while starting (the last lines), for "Details". */
  log?: string[];
  cells: PreviewCell[];
  /** Group headings, placed on the surface. */
  groups: { name: string; top: number }[];
  surface: { w: number; h: number };
}

export const wrapKinds = [
  "Padding", "Center", "Align", "SizedBox", "Container", "Expanded", "Flexible", "Row", "Column", "Stack", "Positioned", "SingleChildScrollView",
] as const;

/** Per-corner radii (Phase 7 S2). */
export interface CornerRadii {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}
export const cornerNames = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;

export interface ShadowValue {
  /** `#RRGGBB` or `#AARRGGBB`. Exactly one of color and colorToken. */
  color?: string;
  colorToken?: string;
  blur: number;
  x: number;
  y: number;
  spread: number;
}

export const clipValues = ["none", "hardEdge", "antiAlias"] as const;
export type ClipValue = (typeof clipValues)[number];
export type WrapKind = (typeof wrapKinds)[number];
/** The wrappers that hold several widgets. */
export const groupKinds = ["Row", "Column", "Stack"] as const satisfies readonly WrapKind[];
export type GroupKind = (typeof groupKinds)[number];

export const insertKinds = [
  "Text", "SizedBoxHeight", "SizedBoxWidth", "Divider", "Icon", "Placeholder", "Spacer", "Container",
  // Standard components (Phase 7 S6): stub callbacks, literal values, no state.
  "FilledButton", "OutlinedButton", "TextButton", "TextField", "Switch", "Slider", "Checkbox", "Radio",
  "ListTile", "Card", "Chip", "ExpansionTile", "TabBar", "NavigationBar", "FloatingActionButton",
] as const;
export type InsertKind = (typeof insertKinds)[number];

/** Every protocol operation is implemented by the engine. */
export type ImplementedOperation = VisualOperation;

export const implementedOperations = [
  "setPadding", "setDimension", "setSize", "setFlex", "setAlignment2D", "setSpacing", "setMargin", "setText", "setIcon", "setRadius", "setTextStyle", "setTextLayout", "setColor", "setAlignment", "reorderChild", "moveWidget", "setPosition",
  "setVisible", "setOpacity", "setBorder", "setShadow", "setClip", "setTokenValue",
  "deleteWidget", "deleteWidgets", "wrapWidgets", "unwrapWidget", "wrapWidget", "insertWidget", "setComponentValue", "linkColor",
  ...previewOperations,
  ...componentOperations,
] as const;

/** `[left, top, width, height]` in logical pixels, origin at the top-left of the app's view. */
export type LayoutRect = [number, number, number, number];

export interface WidgetLayout {
  box: LayoutRect;
  /** The part not clipped away by ancestors (scroll viewports, ClipRect…); zero size when hidden. */
  visible: LayoutRect;
  /**
   * False when an ancestor does not paint it: a hidden tab, `Offstage`, a
   * hidden `Visibility`, a route under an opaque one. `visible` is then empty
   * and `box` is where it would be. Left out when painted, which includes
   * widgets that are only scrolled out of view.
   */
  painted?: false;
  /**
   * Where the widget itself (not a child) paints a background, a border or a
   * shadow, as the app reports it: `true` for the whole box, or a part of it
   * (a Container with a margin). Left out when it paints none.
   */
  fills?: true | LayoutRect;
  /** It shows something of its own (text, an icon, a picture) or is a control such as a button. */
  solid?: true;
  /**
   * The first words it shows, on one line, cut short. For an icon, the label it
   * has for screen readers. Never what someone typed into a text field.
   */
  text?: string;
}

export interface ViewLayout {
  devicePixelRatio: number;
  physicalWidth: number;
  physicalHeight: number;
}

/** Live device video (Android, via adb screenrecord) shown instead of screenshots. */
export interface StreamState {
  status: "off" | "starting" | "live" | "unavailable" | "error";
  reason?: string;
  /** WebCodecs codec string, e.g. `avc1.42c029`. */
  codec?: string;
  /** Size of the encoded frames. */
  width?: number;
  height?: number;
  /** Physical size of the device display the frames show. */
  displayWidth?: number;
  displayHeight?: number;
}

/** Operations about more than one place in the source, which the host builds itself. */
export type PlacedOperation = "reorderChild" | "moveWidget" | "insertWidget" | "deleteWidgets" | "wrapWidgets";

/**
 * What the engine receives: the host resolves runtime ids to source
 * locations, so `widgetId` is dropped and a reorder carries the child's location.
 */
export type EngineOperation =
  | Omit<Exclude<VisualOperation, { type: PlacedOperation }>, "widgetId">
  /** `expand`: Fill may wrap the widget in `Expanded`. Only the host adds it, after checking the running layout. */
  | { type: "setDimension"; dimension: "width" | "height"; value: "infinity"; expand: true }
  | { type: "reorderChild" | "moveWidget"; childLine: number; childColumn: number; targetIndex: number; placement: EnginePlacement }
  /** `siblings`: where the widgets besides the one at the request's location are. */
  | { type: "deleteWidgets"; siblings: [line: number, column: number][] }
  | { type: "wrapWidgets"; siblings: [line: number, column: number][]; wrapper: GroupKind }
  | { type: "insertWidget"; template: InsertKind; index: number; placement: EnginePlacement }
  | { type: "insertWidget"; template: "component"; className: string; libraryUri: string; index: number; placement: EnginePlacement };

/** A [ChildAnchor] with the source locations of all on-screen children; `child` is an index into them. */
export type EnginePlacement =
  | { side: "before" | "after"; child: number; children: ([line: number, column: number] | null)[] }
  | { side: "end" };

/**
 * One of the project's own widget classes, as the insert palette lists it
 * (`engine.components`). [snippet] is what an insert writes outside a const
 * context; [reason] says why it can't be inserted (then there is no snippet).
 */
export interface ProjectComponent {
  className: string;
  /** `package:` URI of its library, or `file:` for files outside `lib/`. */
  libraryUri: string;
  /** Absolute path of the declaring file. */
  file: string;
  line: number;
  /** `StatelessWidget`, `StatefulWidget` or another Widget superclass name. */
  superclass: string;
  snippet?: string;
  reason?: string;
}


export interface SourceEdit {
  offset: number;
  length: number;
  replacement: string;
}

/** Mirrors `ErrorCode` in the Dart engine. */
export type EngineErrorCode =
  | "invalidRequest"
  | "invalidOperation"
  | "fileNotFound"
  | "outsideWorkspace"
  | "generatedFile"
  | "staleSource"
  | "noWidgetAtLocation"
  | "unresolvedWidget"
  | "unsupportedWidget"
  | "unsupportedOperation"
  | "nonLiteralValue"
  | "themeDerivedValue"
  | "constContext"
  | "syntaxErrorAtTarget"
  | "validationFailed";

export type SourceState = "literal" | "absent" | "default" | "expression" | "variable" | "theme" | "token" | "unresolved" | "unsupported";

/** A named colour (Phase 7 S3): a package token, or a theme name (`theme: true`, no value). */
export interface ColorTokenInfo {
  name: string;
  /** `#AARRGGBB` when the definition is a Color(0x...) literal. */
  value?: string;
  file?: string;
  line?: number;
  valueText?: string;
  library?: string;
  theme?: boolean;
}

export type SourceStatus =
  | "resolved"
  | "unsupported"
  | "notFound"
  | "outside"
  | "generated"
  | "stale"
  | "noWidget"
  | "unresolved"
  | "syntax";

/** One constructor argument, classified by the engine from the AST. */
export interface SourceProperty {
  name: string;
  state: SourceState;
  present: boolean;
  text?: string;
  number?: number;
  enumValue?: string;
  edges?: EdgeValues;
  /** True when [edges.left] is start and [edges.right] is end. */
  directional?: boolean;
  /** Existing operation that may edit this property. Absent when the source form is not editable. */
  editableBy?: string;
  reason?: string;
  /** Values with several parts (Phase 7 S2): radius corners, border width/color, shadow color/blur/x/y/spread. */
  values?: Record<string, number | string>;
  token?: ColorTokenInfo;
  /** `#AARRGGBB` of a colour written as a literal or a palette constant. */
  color?: string;
  /** Where text that is not written on the widget is declared in the user's code. Absent when that is not known for sure. */
  origin?: ValueOrigin;
}

export interface ValueOrigin {
  /** The declared name alone: `name` for `drink.name`. */
  name: string;
  file: string;
  line: number;
  column: number;
}

/** What a `Text` is painted with in the app, written on it or inherited. Colour and weight as Flutter prints them. */
export interface RuntimeTextStyle {
  fontSize: number;
  fontWeight: string;
  height?: number;
  color?: string;
  textAlign: string;
  overflow: string;
  maxLines?: number;
}

export interface InspectRequest {
  file: string;
  line?: number;
  column?: number;
  offset?: number;
  expectedSha256?: string;
  workspaceRoot?: string;
  content?: string;
}

/** Whether the running app draws. With [frames] false Flutter ignores every request for a frame until the app is back. */
export interface AppState {
  /** `resumed`, `inactive`, `hidden`, `paused`, `detached` or `unknown`. */
  lifecycle: string;
  frames: boolean;
  /** `web`, `android`, `ios`, `windows`, `macos`, `linux`. */
  platform: string;
}

/** One Flutter exception report. */
export interface AppErrorInfo {
  /** The first useful line. */
  summary: string;
  /** `rendering library`, `widgets library`, `gesture`. Missing for the short form Flutter uses after the first error. */
  library?: string;
  /** `during performLayout()` */
  context?: string;
  /** The widget Flutter blames, with its place in the project. */
  widget?: string;
  file?: string;
  line?: number;
  /** Not the first error since the app was last reloaded. */
  repeated: boolean;
}

/** What an edit, undo or reload left the app reporting. */
export interface AppErrorReport {
  /** False: the app already reported this before the change, so the change is not to blame. */
  fresh: boolean;
  summary: string;
  /** `Container, home_screen.dart:42` */
  where?: string;
  /** How many other errors came with it. */
  more?: number;
}

/** Whether a parent gives a widget a size limit, and the Row, Column or Flex it is directly in. */
export interface FillFacts {
  width: boolean;
  height: boolean;
  /** The size argument of the flex's main axis. */
  flexAxis?: "width" | "height";
  /** Whether the flex has a limit on that axis itself. */
  flexBounded?: boolean;
}

/** Where the source puts a Container or SizedBox in a flex (the engine's `FlexPlace`). */
export interface FlexPlace {
  parent: string;
  /** Missing: the direction is decided while the app runs. */
  axis?: "width" | "height";
  /** It is directly in this one. */
  inside?: "Expanded" | "Flexible";
  /** An `Expanded` with only a `child:`, which a fixed size or Hug takes away. */
  plain?: boolean;
  /** Another widget between it and the flex. */
  through?: string;
}

/** What Fill writes along one axis (`double.infinity`, or an `Expanded` around the widget), or why it can't. */
export type FillOption = { how: "size" | "expand" } | { how: "none"; reason: string };

/**
 * The empty SizedBoxes between the widgets of a Row or Column, which make a
 * distance like a gap does. `setSpacing` replaces them, so that the gap it
 * sets is the distance seen.
 */
export interface SpacerInfo {
  /** Every spacer found. */
  count: number;
  /** What is seen between each two neighbours, the present gap included. Empty when the spacers are only at the ends. */
  distances: number[];
  /** Why they can't be replaced: `setSpacing` is refused then. */
  refusal?: string;
  /** The gap that keeps the most distances as they are. */
  value?: number;
  /** What setting that gap changes besides, in whole sentences. Empty: nothing on screen moves. */
  changes?: string[];
}

export type InspectResult =
  | {
      ok: true;
      file: string;
      sourceSha256: string;
      elapsedMs: number;
      status: "resolved" | "unsupported";
      target: {
        widgetType: string;
        libraryUri: string;
        namedConstructor?: string;
        offset: number;
        end: number;
        line: number;
        column: number;
        constContext: boolean;
      };
      operations: string[];
      unavailable: { operation: string; reason: string }[];
      properties: SourceProperty[];
      reason?: string;
      /** The file imports package:flutter/material.dart. Palette inserts are refused without it. Absent from older companions. */
      materialImport?: boolean;
      /** The component class the widget is built in, when it can take parameters (S7). */
      component?: ComponentContextInfo;
      /** One of the project's own components: the values it is given here, and which can be edited. */
      arguments?: PreviewParameter[];
      /** Every `children:` list of the file, so what can go where is known before an edit is confirmed. Absent from older companions. */
      childLists?: ChildList[];
      /** Container and SizedBox in a Row, Column or Flex. */
      flex?: FlexPlace;
      /** Row and Column with spacers in them. */
      spacers?: SpacerInfo;
      /** Added by the host, which knows the running layout. */
      fill?: { width: FillOption; height: FillOption };
    }
  | {
      ok: false;
      file: string;
      status: Exclude<SourceStatus, "resolved" | "unsupported">;
      elapsedMs: number;
      sourceSha256?: string;
      error: { code: string; message: string };
    };

export interface TransformRequest {
  file: string;
  line?: number;
  column?: number;
  offset?: number;
  operation: EngineOperation;
  expectedSha256?: string;
  workspaceRoot?: string;
  /** Unsaved editor text; analysed instead of the file on disk. */
  content?: string;
}

export type TransformResult =
  | {
      ok: true;
      file: string;
      sourceSha256: string;
      newSha256: string;
      target: { widgetType: string; line: number; column: number; source: string };
      edits: SourceEdit[];
      /** Lines the diff shows as removed or added, over all files. */
      changedLines: number;
      removedLines?: number;
      addedLines?: number;
      diff: string;
      elapsedMs: number;
      /** After a reorder: where the moved child's constructor is now (1-based). */
      selectAfter?: { line: number; column: number };
      /** Other files the edit writes (S7 component operations). */
      otherFiles?: OtherFileChange[];
      /** Things to tell the user, e.g. that no preview was written. */
      notes?: string[];
      /** Add parameter: how many calls got the old value. Link colour: how many copies were replaced. */
      callSites?: number;
      /** How many of [callSites] are in previews, which are no place the app uses the component. */
      previewSites?: number;
      /** A size change that wrapped the widget in `Expanded`, or took that away. */
      expanded?: "added" | "removed";
    }
  | {
      ok: false;
      file: string;
      error: { code: EngineErrorCode; message: string };
      elapsedMs?: number;
    };

// ------------------------------------------------------------ sidebar (S4)

/** Where a symbol is declared. `relPath` is package-relative and posix; `line`/`column` (1-based) point at its name. */
export interface SymbolPlace {
  relPath: string;
  line: number;
  column: number;
}

/**
 * How often a component or colour is used, in the same words everywhere.
 * [uses] is `ProjectComponentInfo.uses` or `ProjectColorInfo.uses`: places in
 * the code. [onScreen]: how many widgets the canvas shows now, which can be
 * more (a list builds several from one place).
 */
export const usedIn = (uses: number, onScreen = 0): string =>
  `${uses === 0 ? "Not used in the app yet" : `Used in ${uses} place${uses === 1 ? "" : "s"}`}${onScreen > 0 ? ` · ${onScreen} on this screen` : ""}`;

/** One of the package's own `StatelessWidget` / `StatefulWidget` classes. */
export interface ProjectComponentInfo extends SymbolPlace {
  /** Stable while the class keeps its name and file: `component:<relPath>#<Name>`. */
  id: string;
  name: string;
  kind: "stateless" | "stateful";
  /** Places in the code of `lib/` that build it. Previews don't count, and a call inside a list is one place. */
  uses: number;
}

/**
 * Why a widget counts as a screen: `scaffold` (its build returns a Scaffold),
 * `route` (the page of a route, `home:` or `routes:`), `tab` (a child of an
 * IndexedStack / PageView / TabBarView that is a Scaffold body).
 */
export type ScreenReason = "scaffold" | "route" | "tab";

export interface ProjectScreenInfo extends SymbolPlace {
  /** The component id of the same class. */
  id: string;
  name: string;
  reasons: ScreenReason[];
  /** Names of the data its constructor requires, e.g. `drink`. */
  needs?: string[];
  /** Where the project opens it as a route: the project widget the code is in, and the widget that is tapped there. */
  opensFrom?: { widget: string; tap?: string }[];
}

/** A `const` Color in the package (a `static const` field or a top-level constant). */
export interface ProjectColorInfo extends SymbolPlace {
  /** `color:<relPath>#<Owner.field>`. */
  id: string;
  /** `BrewColors.espresso`, or the bare name of a top-level constant. */
  name: string;
  owner: string | null;
  field: string;
  /** `#AARRGGBB`, or null when the constant could not be evaluated. */
  value: string | null;
  /** The initializer as written. */
  source: string;
  /** Places in the code of `lib/` that read it, without previews. */
  uses: number;
  /** Where it is read in lib/ (at most 200), so the canvas can mark the widgets a change affects. */
  sites?: SymbolPlace[];
  /** Colours in lib/ written out with the same value (at most 200), as they are in the code. */
  copies?: (SymbolPlace & { text: string })[];
  /** How many there are in all. */
  copyCount?: number;
}

/** The sidebar's index of the user's package. Built read-only by the engine. */
export interface ProjectSymbols {
  packageName: string | null;
  components: ProjectComponentInfo[];
  screens: ProjectScreenInfo[];
  colors: ProjectColorInfo[];
  /** `Theme.of(context).colorScheme.<role>` reads in `lib/`; their values depend on the running theme. */
  colorSchemeRoles: { role: string; uses: number }[];
  fileCount: number;
  elapsedMs: number;
}

/** Engine result: the index plus absolute paths (host side only; the webview gets [ProjectSymbols]). */
export type ProjectSymbolsResult =
  | (ProjectSymbols & {
      ok: true;
      packageRoot: string;
      components: (ProjectComponentInfo & { file: string })[];
      screens: (ProjectScreenInfo & { file: string })[];
      colors: (ProjectColorInfo & { file: string })[];
    })
  | { ok: false; error: { code: EngineErrorCode; message: string } };

export type ConnectionMode = "none" | "launched" | "attached";

export interface ConnectionState {
  mode: ConnectionMode;
  deviceId?: string;
  /** Name of the Dart-Code debug session we attached to, if any. */
  debugSession?: string;
  /** On-device select mode is on: taps on the device select widgets. */
  deviceSelect?: boolean;
  /** Short human-readable activity, e.g. "Starting app on emulator-5554". */
  busy?: string;
  /** While the app is being started: the step it is at, in plain words, and the time since the start. */
  starting?: { step: string; elapsedMs: number };
}

/** A value the running app shows before it is written. Colours are ARGB numbers. */
export interface LiveValue {
  runtimeId: string;
  /** `fill`: the background. `ink`: text and icons. */
  kind: "opacity" | "fill" | "ink";
  value: number;
}

export interface Frame {
  frameId: number;
  pngBase64: string;
  /** What `pngBase64` really holds: Chrome's pictures during a live change are JPEG. */
  jpeg?: true;
  logicalWidth: number;
  logicalHeight: number;
  /** Time the inspector took to render the screenshot. */
  elapsedMs?: number;
}

/** Validating: the engine computes the edit (nothing written). Applying: the file is being written. Reloading: hot reload/restart and tree refresh. */
export type TransactionPhase = "validating" | "applying" | "reloading";

/** Messages from the extension host to the webview. */
export type HostToWebview =
  | { kind: "connection"; state: ConnectionState }
  | { kind: "widgetTree"; records: WidgetRecord[]; rootIds: string[] }
  | { kind: "frame"; frame: Frame }
  | {
      kind: "selection";
      runtimeId: string;
      size?: { width: number; height: number };
      frame?: Frame;
      properties?: WidgetProperty[];
      /** Effective Directionality of this widget in the running app. */
      textDirection?: RuntimeTextDirection;
      /** For a `Text`: what it is painted with, inherited values included. */
      text?: RuntimeTextStyle;
      /** The selection came from a tap on the device. */
      fromDevice?: boolean;
    }
  /**
   * The selected widget is no longer in the tree after a refresh. When an
   * ancestor survived, it is selected next (a `selection` message follows).
   */
  | { kind: "selectionLost"; widgetType?: string; ancestorRuntimeId?: string }
  /**
   * AST classification for the current selection. [seq] increases per request.
   * A lower seq, or a runtimeId that is no longer selected, is stale.
   */
  | ({ kind: "sourceInfo"; seq: number; runtimeId: string } & InspectResult)
  /**
   * The selected file changed. Eligibility is dropped immediately; a new
   * `sourceInfo` follows after the debounced inspection.
   */
  | { kind: "sourcePhase"; runtimeId: string; phase: "stale" }
  /** The `Icons` names of the project's Flutter SDK, for the icon picker. Sent once per companion. */
  | { kind: "iconNames"; names: string[] }
  /** The package's colour tokens (Phase 7 S3), sent with each source inspection. */
  | { kind: "tokens"; tokens: ColorTokenInfo[] }
  /** The sidebar index of the user's package (Screens, Components, Theme). Sent on `ready` and after source changes; an error keeps the last index. */
  | { kind: "projectSymbols"; symbols: ProjectSymbols | null; error?: string }
  /** Reply to `openScreen`. [showing]: the app shows it now. [text]: what happened, or how to get there. */
  | { kind: "screenOpened"; symbolId: string; showing: boolean; text: string }
  /** Reply to `listComponents`: the package's own widget classes, or why they could not be listed. */
  | { kind: "projectComponents"; components: ProjectComponent[]; error?: string }
  /**
   * The code of a change, before it is written. [shared]: how many widgets (or uses of a colour) it changes, when more than one.
   * [refused]: which operation of a batch (`previewOperations` / `applyOperations`) failed; then nothing of it was written.
   */
  | { kind: "preview"; previewId: number; runtimeId: string; label: string; result: TransformResult; shared?: number; refused?: BatchRefusal }
  | {
      kind: "applied";
      action: EditAction;
      /** The widget selected after the edit and refresh, if it was found again. */
      runtimeId?: string;
      label: string;
      result: TransformResult;
      reloadMs?: number;
      /** The source was saved but hot reload failed; the history entry can be undone. */
      reloadError?: string;
      /** Flutter exceptions after the reload. An edit with a fresh one did not succeed. */
      appError?: AppErrorReport;
      /** Which operation of a batch was refused. The batch wrote nothing. */
      refused?: BatchRefusal;
      /** Undo and redo: how many steps this was, and what was asked but not done. */
      history?: HistoryOutcome;
    }
  /** An undo, redo or jump that wrote nothing, and why. The answer when there is no `applied`. */
  | { kind: "historyNotice"; message: string }
  /**
   * A source file changed (an edit made here, an undo, or typing in VS Code):
   * where the constructor calls sent as `WidgetRecord.source` are now. No `to`:
   * the call is gone or can't be followed. The hashes let the webview notice a
   * change it was not told about.
   */
  | { kind: "sourceMoved"; file: string; beforeSha256: string; afterSha256: string; moves: { from: SourcePosition; to?: SourcePosition }[] }
  /** Outcome of a `retryReload` or `hotRestart` command (no source was written). */
  | { kind: "reloaded"; action: "reload" | "restart"; ms?: number; error?: string; appError?: AppErrorReport }
  /** The app reported a new error just after `applied` said how the change went. */
  | { kind: "appError"; action: EditAction; label: string; error: AppErrorReport; steps?: number }
  /** The canvas shows an old picture, and why; no [stale] once a new one arrived. */
  | { kind: "picture"; stale?: StalePicture }
  /**
   * Where an edit, undo, redo or reload is right now. Informational only: the
   * outcome is still `preview`, `applied`, `reloaded` or `error`, and nothing
   * may claim the app updated before `applied` arrives without `reloadError`.
   */
  | { kind: "transaction"; phase: TransactionPhase; label?: string; history?: HistoryProgress }
  /** Editor settings the webview follows. Sent on `ready` and when they change. */
  | { kind: "settings"; previewBeforeApply: boolean }
  /** [trimmed]: older entries were dropped, so the oldest state here is not the start of the session. */
  | { kind: "history"; entries: HistoryEntry[]; cursor: number; trimmed?: boolean }
  /** [notSelected]: the widget a `selectWidget` asked for could not be selected; says nothing about an edit under way. */
  | { kind: "error"; message: string; code?: EngineErrorCode; notSelected?: string }
  /** Screen rectangles for the current tree's runtime ids. */
  | { kind: "layout"; rects: Record<string, WidgetLayout>; view: ViewLayout }
  | { kind: "stream"; state: StreamState }
  /** One H.264 access unit (Annex B). */
  | { kind: "videoChunk"; data: Uint8Array; key: boolean; timestamp: number }
  /** Extension tests only: pointer input replayed on the canvas, at app (logical) coordinates. */
  | { kind: "testInput"; events: CanvasPointerEvent[] }
  /** The component canvas (Phase 7 S5): previewer status and the cells to draw instead of the app frame. */
  | { kind: "componentCanvas"; state: ComponentCanvasState }
  /** The `@Preview` around the selected widget: cell properties and parameters. */
  | { kind: "previewInfo"; runtimeId: string; cellId: string; info: PreviewInfo };

export interface CanvasPointerEvent {
  type: "down" | "move" | "up";
  x: number;
  y: number;
  altKey?: boolean;
  shiftKey?: boolean;
}

/** Why the picture on the canvas may be old. `hidden`: the app says it isn't drawing. */
export interface StalePicture {
  reason: "hidden" | "noAnswer" | "failed" | "layout";
  text: string;
}

export type EditAction = "apply" | "undo" | "redo";

/** Where an undo or redo of several steps is: working on [step] of [of]. More may be asked for meanwhile. */
export interface HistoryProgress {
  action: "undo" | "redo";
  step: number;
  of: number;
}

/** What a run of undo and redo steps came to: one write per step, one reload for all. */
export interface HistoryOutcome {
  /** Steps between where it started and where it ended. 0: there and back again. */
  steps: number;
  /** It could not go all the way: the entry it stopped at, why, and how many steps were left. */
  stopped?: { label: string; message: string; left: number };
  /** Presses that could not count, and why. */
  note?: string;
}

/** The operation of a batch that was refused: its index in the message, and the reason. */
export interface BatchRefusal {
  index: number;
  message: string;
}

/** Most operations one batch may hold. */
export const maxBatchOperations = 50;

/** One applied operation. Entries at index >= cursor have been undone and can be redone. */
export interface HistoryEntry {
  id: number;
  label: string;
  /** File name (no directory), for display. */
  file: string;
  line: number;
  changedLines: number;
  removedLines?: number;
  addedLines?: number;
  /** Type of the widget the edit targeted (the parent, for inserts and reorders), for grouping. */
  widget?: string;
}

export const hostCommands = [
  "startApp",
  "connect",
  "stopApp",
  "refresh",
  "toggleDeviceSelect",
  "undo",
  "redo",
  /** Hot reloads again after a failed reload; writes nothing. */
  "retryReload",
  /** Full restart; only for apps Widgetloom launched. */
  "hotRestart",
  /** Opens the component canvas: starts the widget previewer if needed (Phase 7 S5). */
  "openComponentCanvas",
  /** Back to the running app. The previewer keeps running. */
  "closeComponentCanvas",
  /** Stops preparing the previews and goes back to the running app. */
  "cancelComponentCanvas",
] as const;
export type HostCommand = (typeof hostCommands)[number];

/**
 * Messages from the webview. They never carry file paths: the host maps
 * `runtimeId` to a source location it got from the companion itself.
 */
export type WebviewToHost =
  | { kind: "ready" }
  | { kind: "command"; command: HostCommand }
  /** Goes to the state right after (or before) a history entry, back or forward, with one reload. */
  | { kind: "historyJump"; entryId: number; side: "before" | "after" }
  | { kind: "selectWidget"; runtimeId: string }
  /** Nothing selected; the host stops re-selecting the old widget after refreshes. */
  | { kind: "clearSelection" }
  | { kind: "revealSource"; runtimeId: string }
  /** Opens the declaration the text of the selected widget comes from (`origin` in the last `sourceInfo`). */
  | { kind: "revealOrigin"; runtimeId: string }
  /** Interact tool: a tap at logical app coordinates, delivered inside the running app (the companion's inspector.tap). */
  | { kind: "tapApp"; x: number; y: number }
  /** Opens the declaration of a sidebar item (an id from the last `projectSymbols`); the host maps it to a file. */
  | { kind: "revealSymbol"; symbolId: string }
  /** Opens copy [index] of a colour (from the last `projectSymbols`) in the code. */
  | { kind: "revealColorCopy"; symbolId: string; index: number }
  /**
   * Shows a screen (an id from the last `projectSymbols`) in the running app if it is a tab of it, and opens
   * its source. Answered by `screenOpened`.
   */
  | { kind: "openScreen"; symbolId: string }
  /**
   * The insert palette opened at [runtimeId]: list the widget classes of the
   * package that widget's file belongs to (answered by `projectComponents`).
   */
  | { kind: "listComponents"; runtimeId: string }
  | { kind: "previewOperation"; operation: ImplementedOperation }
  | { kind: "applyOperation"; operation: ImplementedOperation }
  /** Several changes as one: one diff, one write, one undo step, one hot reload. All or nothing. */
  | { kind: "previewOperations"; operations: ImplementedOperation[] }
  | { kind: "applyOperations"; operations: ImplementedOperation[] }
  /** Applies exactly the diff that was previewed, if the file hasn't changed since. */
  | { kind: "applyPreview"; previewId: number }
  /** Turns the live device video on or off. */
  | { kind: "setLive"; enabled: boolean }
  /** Everything the app is to show live now. What is no longer in it goes back. */
  | { kind: "liveValues"; values: LiveValue[] }
  /** Turns the `widgetloom.previewBeforeApply` setting on or off (user settings). */
  | { kind: "setPreviewBeforeApply"; enabled: boolean }
  /** Whether this webview can decode H.264 with WebCodecs (research Q13). */
  | { kind: "videoSupport"; h264: boolean; detail: string }
  /** Decoder health, reported about once a second while live. */
  | { kind: "videoStats"; decoded: number; errors: number; width?: number; height?: number }
  /** The decoder has no usable reference frame (it missed the key frame or fell behind). */
  | { kind: "videoKeyFrame" }
  /** Extension tests only: what each replayed pointer-down landed on (a `data-handle`, or the overlay). */
  | { kind: "testInputResult"; targets: string[] };
