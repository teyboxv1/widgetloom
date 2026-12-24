import {
  clipValues,
  cornerNames,
  type CornerRadii,
  alignment2DValues,
  colorProperties,
  crossAxisAlignments,
  flexFits,
  fontWeights,
  textAligns,
  textOverflows,
  hostCommands,
  groupKinds,
  insertKinds,
  isComponentOperation,
  mainAxisAlignments,
  maxBatchOperations,
  wrapKinds,
  type AlignmentValue,
  type ChildAnchor,
  type EdgeValues,
  type EngineOperation,
  type ImplementedOperation,
  type PlacedOperation,
  type WebviewToHost,
  type PlainPreviewValue,
  type PreviewValue,
} from "./model";

/**
 * Runtime validation for everything the webview sends. The webview is
 * treated as untrusted input: unknown kinds, unknown fields, wrong types and
 * out-of-range numbers are all rejected.
 */
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

class Invalid extends Error {}

const MAX_RUNTIME_ID = 128;
const MAX_LENGTH = 100_000;
function record(v: unknown, at: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new Invalid(`${at} must be an object`);
  }
  return v as Record<string, unknown>;
}

function onlyKeys(o: Record<string, unknown>, allowed: readonly string[], at: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw new Invalid(`${at}.${k} is not allowed`);
  }
}

function runtimeId(v: unknown, at: string): string {
  if (typeof v !== "string" || v.length === 0 || v.length > MAX_RUNTIME_ID || !/^[\w.:\-]+$/.test(v)) {
    throw new Invalid(`${at} must be an inspector object id`);
  }
  return v;
}

/** Two or more different widgets. */
function severalIds(v: unknown): string[] {
  if (!Array.isArray(v) || v.length < 2 || v.length > 1000) throw new Invalid("operation.widgetIds must be a list of 2 to 1000 ids");
  const ids = v.map((id, i) => runtimeId(id, `operation.widgetIds[${i}]`));
  if (new Set(ids).size !== ids.length) throw new Invalid("operation.widgetIds must not repeat an id");
  return ids;
}

/** The optional place of a reorder, move or insert, as a field to spread. */
function childAnchor(v: unknown): { anchor?: ChildAnchor } {
  if (v === undefined) return {};
  const a = record(v, "operation.anchor");
  const side = oneOf(a.side, ["before", "after", "end"] as const, "operation.anchor.side");
  if (side === "end") {
    onlyKeys(a, ["side"], "operation.anchor");
    return { anchor: { side } };
  }
  onlyKeys(a, ["side", "widgetId"], "operation.anchor");
  return { anchor: { side, widgetId: runtimeId(a.widgetId, "operation.anchor.widgetId") } };
}

function tokenName(v: unknown, at: string): string {
  if (typeof v !== "string" || !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)?$/.test(v)) throw new Invalid(`${at} must be a name like BrewColors.espresso`);
  return v;
}

const hex = (v: unknown): v is string => typeof v === "string" && /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v);

function length(v: unknown, at: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > MAX_LENGTH) {
    throw new Invalid(`${at} must be a number between 0 and ${MAX_LENGTH}`);
  }
  return v;
}

function oneOf<T extends string>(v: unknown, options: readonly T[], at: string): T {
  if (typeof v !== "string" || !options.includes(v as T)) {
    throw new Invalid(`${at} must be one of ${options.join(", ")}`);
  }
  return v as T;
}

/** A Dart class name (public or library-private). */
function className(v: unknown): string {
  if (typeof v !== "string" || !/^[A-Za-z_$][\w$]{0,199}$/.test(v)) {
    throw new Invalid("operation.className must be a Dart class name");
  }
  return v;
}

/** The library declaring a project component: a `package:` or `file:` URI. */
function libraryUri(v: unknown, at = "operation.libraryUri"): string {
  if (typeof v !== "string" || v.length > 2000 || !/^(package:[\w.\-]+\/|file:\/\/)\S+\.dart$/.test(v)) {
    throw new Invalid(`${at} must be a package: or file: URI of a .dart file`);
  }
  return v;
}

function edgeValues(v: unknown): EdgeValues {
  const e = record(v, "operation.value");
  onlyKeys(e, ["left", "top", "right", "bottom"], "operation.value");
  return {
    left: length(e.left, "operation.value.left"),
    top: length(e.top, "operation.value.top"),
    right: length(e.right, "operation.value.right"),
    bottom: length(e.bottom, "operation.value.bottom"),
  };
}

function operation(v: unknown): ImplementedOperation {
  const o = record(v, "operation");
  switch (o.type) {
    case "setMargin":
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      return { type: "setMargin", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: edgeValues(o.value) };
    case "setFlex": {
      onlyKeys(o, ["type", "widgetId", "flex", "fit"], "operation");
      if (o.flex === undefined && o.fit === undefined) throw new Invalid("operation needs flex or fit");
      const op: Extract<ImplementedOperation, { type: "setFlex" }> = { type: "setFlex", widgetId: runtimeId(o.widgetId, "operation.widgetId") };
      if (o.flex !== undefined) {
        if (typeof o.flex !== "number" || !Number.isInteger(o.flex) || o.flex < 1 || o.flex > 1000) {
          throw new Invalid("operation.flex must be an integer from 1 to 1000");
        }
        op.flex = o.flex;
      }
      if (o.fit !== undefined) op.fit = oneOf(o.fit, flexFits, "operation.fit");
      return op;
    }
    case "setAlignment2D":
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      return {
        type: "setAlignment2D",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        value: oneOf(o.value, alignment2DValues, "operation.value"),
      };
    case "setSpacing":
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      return { type: "setSpacing", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: length(o.value, "operation.value") };
    case "setPadding": {
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      return { type: "setPadding", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: edgeValues(o.value) };
    }
    case "setDimension":
      onlyKeys(o, ["type", "widgetId", "dimension", "value"], "operation");
      return {
        type: "setDimension",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        dimension: oneOf(o.dimension, ["width", "height"] as const, "operation.dimension"),
        value: o.value === "infinity" || o.value === "hug" ? o.value : length(o.value, "operation.value"),
      };
    case "setTextLayout": {
      onlyKeys(o, ["type", "widgetId", "textAlign", "maxLines", "overflow"], "operation");
      if (o.textAlign === undefined && o.maxLines === undefined && o.overflow === undefined) {
        throw new Invalid("operation needs textAlign, maxLines or overflow");
      }
      const op: ImplementedOperation = { type: "setTextLayout", widgetId: runtimeId(o.widgetId, "operation.widgetId") };
      if (o.textAlign !== undefined) op.textAlign = oneOf(o.textAlign, textAligns, "operation.textAlign");
      if (o.overflow !== undefined) op.overflow = oneOf(o.overflow, textOverflows, "operation.overflow");
      if (o.maxLines !== undefined) {
        if (typeof o.maxLines !== "number" || !Number.isInteger(o.maxLines) || o.maxLines < 1 || o.maxLines > 1000) {
          throw new Invalid("operation.maxLines must be a whole number from 1 to 1000");
        }
        op.maxLines = o.maxLines;
      }
      return op;
    }
    case "setSize": {
      onlyKeys(o, ["type", "widgetId", "width", "height"], "operation");
      if (o.width === undefined && o.height === undefined) {
        throw new Invalid("operation needs width or height");
      }
      const op: ImplementedOperation = { type: "setSize", widgetId: runtimeId(o.widgetId, "operation.widgetId") };
      if (o.width !== undefined) op.width = length(o.width, "operation.width");
      if (o.height !== undefined) op.height = length(o.height, "operation.height");
      return op;
    }
    case "setRadius": {
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      const id = runtimeId(o.widgetId, "operation.widgetId");
      if (typeof o.value === "object" && o.value !== null) {
        const v = o.value as Record<string, unknown>;
        onlyKeys(v, [...cornerNames], "operation.value");
        const corners = Object.fromEntries(cornerNames.map((c) => [c, v[c] === undefined ? 0 : length(v[c], `operation.value.${c}`)])) as unknown as CornerRadii;
        return { type: "setRadius", widgetId: id, value: corners };
      }
      return { type: "setRadius", widgetId: id, value: length(o.value, "operation.value") };
    }
    case "setVisible":
      onlyKeys(o, ["type", "widgetId", "visible"], "operation");
      if (typeof o.visible !== "boolean") throw new Invalid("operation.visible must be true or false");
      return { type: "setVisible", widgetId: runtimeId(o.widgetId, "operation.widgetId"), visible: o.visible };
    case "setOpacity":
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      if (typeof o.value !== "number" || !(o.value >= 0 && o.value <= 1)) throw new Invalid("operation.value must be a number from 0 to 1");
      return { type: "setOpacity", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: o.value };
    case "setBorder": {
      onlyKeys(o, ["type", "widgetId", "width", "color", "colorToken"], "operation");
      const width = length(o.width, "operation.width");
      const id = runtimeId(o.widgetId, "operation.widgetId");
      if (width === 0) return { type: "setBorder", widgetId: id, width };
      if (o.colorToken !== undefined) return { type: "setBorder", widgetId: id, width, colorToken: tokenName(o.colorToken, "operation.colorToken") };
      if (!hex(o.color)) throw new Invalid("operation.color must be #RRGGBB or #AARRGGBB");
      return { type: "setBorder", widgetId: id, width, color: o.color };
    }
    case "setTokenValue": {
      onlyKeys(o, ["type", "widgetId", "token", "value"], "operation");
      if (!hex(o.value)) throw new Invalid("operation.value must be #RRGGBB or #AARRGGBB");
      return { type: "setTokenValue", widgetId: runtimeId(o.widgetId, "operation.widgetId"), token: tokenName(o.token, "operation.token"), value: o.value };
    }
    case "setShadow": {
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      const id = runtimeId(o.widgetId, "operation.widgetId");
      if (o.value === null) return { type: "setShadow", widgetId: id, value: null };
      if (typeof o.value !== "object" || o.value === undefined) throw new Invalid("operation.value must be null or a shadow");
      const v = o.value as Record<string, unknown>;
      onlyKeys(v, ["color", "colorToken", "blur", "x", "y", "spread"], "operation.value");
      const colour = v.colorToken !== undefined ? { colorToken: tokenName(v.colorToken, "operation.value.colorToken") } : undefined;
      if (!colour && !hex(v.color)) throw new Invalid("operation.value.color must be #RRGGBB or #AARRGGBB");
      const signed = (n: unknown, at: string) => {
        if (n === undefined) return 0;
        if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > MAX_LENGTH) throw new Invalid(`${at} must be a number`);
        return n;
      };
      return {
        type: "setShadow",
        widgetId: id,
        value: { ...(colour ?? { color: v.color as string }), blur: v.blur === undefined ? 0 : length(v.blur, "operation.value.blur"), x: signed(v.x, "operation.value.x"), y: signed(v.y, "operation.value.y"), spread: signed(v.spread, "operation.value.spread") },
      };
    }
    case "setClip":
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      return { type: "setClip", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: oneOf(o.value, clipValues, "operation.value") };
    case "setIcon": {
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      if (typeof o.value !== "string" || !/^[a-z_][a-zA-Z0-9_]*$/.test(o.value)) {
        throw new Invalid("operation.value must be an Icons constant name");
      }
      return { type: "setIcon", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: o.value };
    }
    case "setText": {
      onlyKeys(o, ["type", "widgetId", "value"], "operation");
      if (typeof o.value !== "string") throw new Invalid("operation.value must be a string");
      if (o.value.length > 10000) throw new Invalid("operation.value is longer than 10000 characters");
      return { type: "setText", widgetId: runtimeId(o.widgetId, "operation.widgetId"), value: o.value };
    }
    case "setTextStyle": {
      onlyKeys(o, ["type", "widgetId", "fontSize", "fontWeight", "lineHeight"], "operation");
      if (o.fontSize === undefined && o.fontWeight === undefined && o.lineHeight === undefined) {
        throw new Invalid("operation needs fontSize, fontWeight or lineHeight");
      }
      const op: ImplementedOperation = {
        type: "setTextStyle",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
      };
      if (o.fontSize !== undefined) {
        const size = length(o.fontSize, "operation.fontSize");
        if (size === 0) throw new Invalid("operation.fontSize must be positive");
        op.fontSize = size;
      }
      if (o.fontWeight !== undefined) {
        op.fontWeight = oneOf(o.fontWeight, fontWeights, "operation.fontWeight");
      }
      if (o.lineHeight !== undefined) {
        const h = length(o.lineHeight, "operation.lineHeight");
        if (h === 0) throw new Invalid("operation.lineHeight must be positive");
        op.lineHeight = h;
      }
      return op;
    }
    case "setColor": {
      onlyKeys(o, ["type", "widgetId", "property", "value", "token"], "operation");
      const base = {
        type: "setColor" as const,
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        property: oneOf(o.property, colorProperties, "operation.property"),
      };
      if (o.token !== undefined) {
        if (o.value !== undefined) throw new Invalid("operation takes value or token, not both");
        return { ...base, token: tokenName(o.token, "operation.token") };
      }
      if (!hex(o.value)) throw new Invalid("operation.value must be #RRGGBB or #AARRGGBB");
      return { ...base, value: o.value };
    }
    case "setAlignment": {
      onlyKeys(o, ["type", "widgetId", "axis", "value"], "operation");
      const axis = oneOf(o.axis, ["main", "cross"] as const, "operation.axis");
      return {
        type: "setAlignment",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        axis,
        value: oneOf<AlignmentValue>(o.value, axis === "main" ? mainAxisAlignments : crossAxisAlignments, "operation.value"),
      };
    }
    case "reorderChild": {
      onlyKeys(o, ["type", "parentWidgetId", "widgetId", "targetIndex", "anchor"], "operation");
      if (typeof o.targetIndex !== "number" || !Number.isInteger(o.targetIndex) || o.targetIndex < 0 || o.targetIndex > 10_000) {
        throw new Invalid("operation.targetIndex must be an integer between 0 and 10000");
      }
      return {
        type: "reorderChild",
        parentWidgetId: runtimeId(o.parentWidgetId, "operation.parentWidgetId"),
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        targetIndex: o.targetIndex,
        ...childAnchor(o.anchor),
      };
    }
    case "moveWidget": {
      onlyKeys(o, ["type", "widgetId", "newParentWidgetId", "targetIndex", "anchor"], "operation");
      if (typeof o.targetIndex !== "number" || !Number.isInteger(o.targetIndex) || o.targetIndex < 0 || o.targetIndex > 10_000) {
        throw new Invalid("operation.targetIndex must be an integer between 0 and 10000");
      }
      return {
        type: "moveWidget",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        newParentWidgetId: runtimeId(o.newParentWidgetId, "operation.newParentWidgetId"),
        targetIndex: o.targetIndex,
        ...childAnchor(o.anchor),
      };
    }
    case "setPosition": {
      const edges = ["left", "top", "right", "bottom"] as const;
      onlyKeys(o, ["type", "widgetId", ...edges, "width", "height"], "operation");
      const op: Extract<ImplementedOperation, { type: "setPosition" }> = { type: "setPosition", widgetId: runtimeId(o.widgetId, "operation.widgetId") };
      for (const edge of edges) {
        const v = o[edge];
        if (v === undefined) continue;
        if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > MAX_LENGTH) {
          throw new Invalid(`operation.${edge} must be a number between -${MAX_LENGTH} and ${MAX_LENGTH}`);
        }
        op[edge] = v;
      }
      if (o.width !== undefined) op.width = length(o.width, "operation.width");
      if (o.height !== undefined) op.height = length(o.height, "operation.height");
      if (edges.every((e) => op[e] === undefined) && op.width === undefined && op.height === undefined) {
        throw new Invalid("operation needs left, top, right, bottom, width or height");
      }
      return op;
    }
    case "deleteWidget":
    case "unwrapWidget":
      onlyKeys(o, ["type", "widgetId"], "operation");
      return { type: o.type, widgetId: runtimeId(o.widgetId, "operation.widgetId") };
    case "deleteWidgets":
      onlyKeys(o, ["type", "widgetIds"], "operation");
      return { type: "deleteWidgets", widgetIds: severalIds(o.widgetIds) };
    case "wrapWidgets":
      onlyKeys(o, ["type", "widgetIds", "wrapper"], "operation");
      return { type: "wrapWidgets", widgetIds: severalIds(o.widgetIds), wrapper: oneOf(o.wrapper, groupKinds, "operation.wrapper") };
    case "wrapWidget":
      onlyKeys(o, ["type", "widgetId", "wrapper"], "operation");
      return {
        type: "wrapWidget",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        wrapper: oneOf(o.wrapper, wrapKinds, "operation.wrapper"),
      };
    case "insertWidget":
      if (typeof o.index !== "number" || !Number.isInteger(o.index) || o.index < 0 || o.index > 10_000) {
        throw new Invalid("operation.index must be an integer between 0 and 10000");
      }
      if (o.template === "component") {
        onlyKeys(o, ["type", "parentWidgetId", "index", "anchor", "template", "className", "libraryUri"], "operation");
        return {
          type: "insertWidget",
          parentWidgetId: runtimeId(o.parentWidgetId, "operation.parentWidgetId"),
          index: o.index,
          ...childAnchor(o.anchor),
          template: "component",
          className: className(o.className),
          libraryUri: libraryUri(o.libraryUri),
        };
      }
      onlyKeys(o, ["type", "parentWidgetId", "index", "anchor", "template"], "operation");
      return {
        type: "insertWidget",
        parentWidgetId: runtimeId(o.parentWidgetId, "operation.parentWidgetId"),
        index: o.index,
        ...childAnchor(o.anchor),
        template: oneOf(o.template, insertKinds, "operation.template"),
      };
    case "addPreviewVariant": {
      onlyKeys(o, ["type", "widgetId", "name"], "operation");
      const widgetId = runtimeId(o.widgetId, "operation.widgetId");
      if (o.name === undefined) return { type: "addPreviewVariant", widgetId };
      return { type: "addPreviewVariant", widgetId, name: label(o.name, "operation.name") };
    }
    case "addPreviewToggle":
      onlyKeys(o, ["type", "widgetId", "parameter"], "operation");
      return { type: "addPreviewToggle", widgetId: runtimeId(o.widgetId, "operation.widgetId"), parameter: identifier(o.parameter, "operation.parameter") };
    case "setPreviewArgument":
      onlyKeys(o, ["type", "widgetId", "name", "value"], "operation");
      return {
        type: "setPreviewArgument",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        name: identifier(o.name, "operation.name"),
        value: previewValue(o.value),
      };
    case "setComponentValue": {
      onlyKeys(o, ["type", "widgetId", "name", "value"], "operation");
      const value = previewValue(o.value);
      if (value.kind === "object") throw new Invalid("operation.value.kind is not supported");
      return { type: "setComponentValue", widgetId: runtimeId(o.widgetId, "operation.widgetId"), name: identifier(o.name, "operation.name"), value: value satisfies PlainPreviewValue };
    }
    case "linkColor":
      onlyKeys(o, ["type", "widgetId", "token"], "operation");
      return { type: "linkColor", widgetId: runtimeId(o.widgetId, "operation.widgetId"), token: tokenName(o.token, "operation.token") };
    case "extractWidget": {
      onlyKeys(o, ["type", "widgetId", "name"], "operation");
      if (typeof o.name !== "string" || !/^[A-Z][A-Za-z0-9]{0,79}$/.test(o.name)) {
        throw new Invalid("operation.name must be a class name (UpperCamelCase letters and digits)");
      }
      return { type: "extractWidget", widgetId: runtimeId(o.widgetId, "operation.widgetId"), name: o.name };
    }
    case "addComponentParameter": {
      onlyKeys(o, ["type", "widgetId", "argument", "name"], "operation");
      if (typeof o.name !== "string" || !/^[a-z][A-Za-z0-9]{0,79}$/.test(o.name)) {
        throw new Invalid("operation.name must be a lowerCamelCase name");
      }
      return {
        type: "addComponentParameter",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
        argument: identifier(o.argument, "operation.argument"),
        name: o.name,
      };
    }
    case "setPreviewOptions": {
      onlyKeys(o, ["type", "widgetId", "size", "brightness", "textScaleFactor", "name"], "operation");
      const op: Extract<ImplementedOperation, { type: "setPreviewOptions" }> = {
        type: "setPreviewOptions",
        widgetId: runtimeId(o.widgetId, "operation.widgetId"),
      };
      if (o.size !== undefined) {
        if (o.size === null) op.size = null;
        else {
          const size = record(o.size, "operation.size");
          onlyKeys(size, ["width", "height"], "operation.size");
          const width = length(size.width, "operation.size.width");
          const height = length(size.height, "operation.size.height");
          if (width === 0 || height === 0) throw new Invalid("operation.size must be positive");
          op.size = { width, height };
        }
      }
      if (o.brightness !== undefined) op.brightness = o.brightness === null ? null : oneOf(o.brightness, ["light", "dark"] as const, "operation.brightness");
      if (o.textScaleFactor !== undefined) {
        if (o.textScaleFactor === null) op.textScaleFactor = null;
        else if (typeof o.textScaleFactor !== "number" || !(o.textScaleFactor > 0 && o.textScaleFactor <= 10)) {
          throw new Invalid("operation.textScaleFactor must be a number between 0 and 10");
        } else op.textScaleFactor = o.textScaleFactor;
      }
      if (o.name !== undefined) op.name = label(o.name, "operation.name");
      if (op.size === undefined && op.brightness === undefined && op.textScaleFactor === undefined && op.name === undefined) {
        throw new Invalid("operation needs size, brightness, textScaleFactor or name");
      }
      return op;
    }
    default:
      throw new Invalid(`operation.type ${JSON.stringify(o.type)} is not supported`);
  }
}

function identifier(v: unknown, at: string): string {
  if (typeof v !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]{0,99}$/.test(v)) throw new Invalid(`${at} must be a Dart identifier`);
  return v;
}

function label(v: unknown, at: string): string {
  if (typeof v !== "string" || v.trim().length === 0 || v.length > 200) throw new Invalid(`${at} must be a non-empty string of at most 200 characters`);
  return v.trim();
}

function previewValue(v: unknown): PreviewValue {
  const o = record(v, "operation.value");
  const kind = o.kind;
  switch (kind) {
    case "null":
    case "absent":
      onlyKeys(o, ["kind"], "operation.value");
      return { kind };
    case "string":
      onlyKeys(o, ["kind", "value"], "operation.value");
      if (typeof o.value !== "string" || o.value.length > 10000) throw new Invalid("operation.value.value must be a string");
      return { kind, value: o.value };
    case "number":
      onlyKeys(o, ["kind", "value"], "operation.value");
      if (typeof o.value !== "number" || !Number.isFinite(o.value) || Math.abs(o.value) > 1e9) throw new Invalid("operation.value.value must be a finite number");
      return { kind, value: o.value };
    case "bool":
      onlyKeys(o, ["kind", "value"], "operation.value");
      if (typeof o.value !== "boolean") throw new Invalid("operation.value.value must be a boolean");
      return { kind, value: o.value };
    case "color":
      onlyKeys(o, ["kind", "value"], "operation.value");
      if (!hex(o.value)) throw new Invalid("operation.value.value must be #RRGGBB or #AARRGGBB");
      return { kind, value: o.value };
    case "enum":
    case "icon":
      onlyKeys(o, ["kind", "value"], "operation.value");
      if (typeof o.value !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]*\.[A-Za-z_$][A-Za-z0-9_$]*$/.test(o.value) || (kind === "icon" && !o.value.startsWith("Icons."))) {
        throw new Invalid(`operation.value.value must be ${kind === "icon" ? "Icons.name" : "Type.value"}`);
      }
      return { kind, value: o.value };
    case "object":
      onlyKeys(o, ["kind", "value", "library"], "operation.value");
      if (typeof o.value !== "string" || !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)?(\[\d{1,4}\])?$/.test(o.value)) {
        throw new Invalid("operation.value.value must be a name like drinks[2]");
      }
      return { kind, value: o.value, library: libraryUri(o.library, "operation.value.library") };
    default:
      throw new Invalid("operation.value.kind is not supported");
  }
}

function count(v: unknown, at: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 1e9) {
    throw new Invalid(`${at} must be a non-negative integer`);
  }
  return v;
}

export function parseWebviewToHost(input: unknown): Parsed<WebviewToHost> {
  try {
    const m = record(input, "message");
    switch (m.kind) {
      case "ready":
      case "clearSelection":
        onlyKeys(m, ["kind"], "message");
        return { ok: true, value: { kind: m.kind } };
      case "command":
        onlyKeys(m, ["kind", "command"], "message");
        return { ok: true, value: { kind: "command", command: oneOf(m.command, hostCommands, "message.command") } };
      case "historyJump":
        onlyKeys(m, ["kind", "entryId", "side"], "message");
        if (typeof m.entryId !== "number" || !Number.isSafeInteger(m.entryId) || m.entryId < 1) {
          throw new Invalid("message.entryId must be a positive integer");
        }
        return { ok: true, value: { kind: "historyJump", entryId: m.entryId, side: oneOf(m.side, ["before", "after"] as const, "message.side") } };
      case "selectWidget":
      case "revealSource":
      case "revealOrigin":
      case "listComponents":
        onlyKeys(m, ["kind", "runtimeId"], "message");
        return { ok: true, value: { kind: m.kind, runtimeId: runtimeId(m.runtimeId, "message.runtimeId") } };
      case "tapApp": {
        onlyKeys(m, ["kind", "x", "y"], "message");
        const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 100000;
        if (!ok(m.x) || !ok(m.y)) throw new Invalid("message.x and message.y must be logical pixels");
        return { ok: true, value: { kind: "tapApp", x: m.x as number, y: m.y as number } };
      }
      case "revealColorCopy":
        onlyKeys(m, ["kind", "symbolId", "index"], "message");
        if (typeof m.symbolId !== "string" || !/^color:[^\u0000-\u001f]{1,400}$/.test(m.symbolId)) {
          throw new Invalid("message.symbolId must be a colour's sidebar id");
        }
        return { ok: true, value: { kind: m.kind, symbolId: m.symbolId, index: count(m.index, "message.index") } };
      case "revealSymbol":
      case "openScreen":
        onlyKeys(m, ["kind", "symbolId"], "message");
        if (typeof m.symbolId !== "string" || !/^(component|color):[^\u0000-\u001f]{1,400}$/.test(m.symbolId)) {
          throw new Invalid("message.symbolId must be a sidebar symbol id");
        }
        return { ok: true, value: { kind: m.kind, symbolId: m.symbolId } };
      case "previewOperation":
      case "applyOperation":
        onlyKeys(m, ["kind", "operation"], "message");
        return { ok: true, value: { kind: m.kind, operation: operation(m.operation) } };
      case "previewOperations":
      case "applyOperations": {
        onlyKeys(m, ["kind", "operations"], "message");
        if (!Array.isArray(m.operations) || m.operations.length === 0 || m.operations.length > maxBatchOperations) {
          throw new Invalid(`message.operations must be a list of 1 to ${maxBatchOperations} operations`);
        }
        const operations = m.operations.map(operation);
        // These write other files the later operations could not see.
        if (operations.some((op) => isComponentOperation(op) || op.type === "linkColor")) throw new Invalid("message.operations can't hold component operations");
        return { ok: true, value: { kind: m.kind, operations } };
      }
      case "applyPreview":
        onlyKeys(m, ["kind", "previewId"], "message");
        if (typeof m.previewId !== "number" || !Number.isInteger(m.previewId) || m.previewId < 1) {
          throw new Invalid("message.previewId must be a positive integer");
        }
        return { ok: true, value: { kind: "applyPreview", previewId: m.previewId } };
      case "liveValues":
        onlyKeys(m, ["kind", "values"], "message");
        if (!Array.isArray(m.values) || m.values.length > 2000) throw new Invalid("message.values must be a list");
        return {
          ok: true,
          value: {
            kind: "liveValues",
            values: m.values.map((v) => {
              const o = v as Record<string, unknown>;
              if (!o || typeof o !== "object") throw new Invalid("message.values must hold objects");
              onlyKeys(o, ["runtimeId", "kind", "value"], "message.values");
              if (o.kind !== "opacity" && o.kind !== "fill" && o.kind !== "ink") throw new Invalid("message.values.kind is not known");
              const max = o.kind === "opacity" ? 1 : 0xffffffff;
              if (typeof o.value !== "number" || !(o.value >= 0 && o.value <= max)) throw new Invalid("message.values.value is out of range");
              return { runtimeId: runtimeId(o.runtimeId, "message.values.runtimeId"), kind: o.kind, value: o.value };
            }),
          },
        };
      case "setLive":
      case "setPreviewBeforeApply":
        onlyKeys(m, ["kind", "enabled"], "message");
        if (typeof m.enabled !== "boolean") throw new Invalid("message.enabled must be a boolean");
        return { ok: true, value: { kind: m.kind, enabled: m.enabled } };
      case "videoSupport":
        onlyKeys(m, ["kind", "h264", "detail"], "message");
        if (typeof m.h264 !== "boolean") throw new Invalid("message.h264 must be a boolean");
        if (typeof m.detail !== "string" || m.detail.length > 500) throw new Invalid("message.detail must be a short string");
        return { ok: true, value: { kind: "videoSupport", h264: m.h264, detail: m.detail } };
      case "videoStats": {
        onlyKeys(m, ["kind", "decoded", "errors", "width", "height"], "message");
        const value: Extract<WebviewToHost, { kind: "videoStats" }> = {
          kind: "videoStats",
          decoded: count(m.decoded, "message.decoded"),
          errors: count(m.errors, "message.errors"),
        };
        if (m.width !== undefined) value.width = count(m.width, "message.width");
        if (m.height !== undefined) value.height = count(m.height, "message.height");
        return { ok: true, value };
      }
      case "videoKeyFrame":
        onlyKeys(m, ["kind"], "message");
        return { ok: true, value: { kind: "videoKeyFrame" } };
      case "testInputResult":
        onlyKeys(m, ["kind", "targets"], "message");
        if (!Array.isArray(m.targets) || m.targets.length > 50 || !m.targets.every((t) => typeof t === "string" && t.length <= 100)) {
          throw new Invalid("message.targets must be a short list of short strings");
        }
        return { ok: true, value: { kind: "testInputResult", targets: m.targets as string[] } };
      default:
        throw new Invalid(`message.kind ${JSON.stringify(m.kind)} is unknown`);
    }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

/** Builds the engine operation (the Dart side has no `widgetId`). Reorders and inserts are built by the host. */
export function toEngineOperation(
  op: Exclude<ImplementedOperation, { type: PlacedOperation }>,
): EngineOperation {
  const { widgetId: _ignored, ...rest } = op;
  return rest;
}
