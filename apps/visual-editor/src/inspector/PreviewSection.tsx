import type { ImplementedOperation, PreviewInfo, PreviewParameter, PreviewSample, PreviewValue, WidgetRecord } from "@widgetloom/protocol";
import { useEffect, useMemo } from "react";
import { takeInserted } from "../insertion/focusInserted";
import { useEditor } from "../store";
import { NumberField } from "./fields";
import { NAME_LENGTH, POSITIVE, TEXT_SCALE, colorProblem, colorValue, cssColor, num, numberProblem, textProblem, type Limit } from "./limits";
import { FieldNote, problemProps, useValueField } from "./valueField";
import type { OwnerInfo } from "./drafts";
import { DraftContext, useDraft, usePending, type DraftScope } from "./pending";
import { Block } from "./sections";

type Info = Extract<PreviewInfo, { ok: true }>;
type Annotation = Info["annotation"];

/** Drafts of the cell properties, as typed. Empty text means "not set". */
export interface OptionsDraft {
  name: string;
  width: string;
  height: string;
  brightness: "" | "light" | "dark";
  textScale: string;
}

const written = (n: number | undefined) => (n === undefined ? "" : String(n));

export function optionsDraftOf(a: Annotation): OptionsDraft {
  return {
    name: a.name ?? "",
    width: written(a.size?.width),
    height: written(a.size?.height),
    brightness: a.brightness === "light" || a.brightness === "dark" ? a.brightness : "",
    textScale: written(a.textScaleFactor),
  };
}

/** `'`, `$` and `\`: Flutter's preview tool gets names as code without escapes, and then no preview updates any more. */
export const nameProblem = (name: string) =>
  name.trim() === ""
    ? "A preview needs a name."
    : name.trim().length > NAME_LENGTH
      ? `Use at most ${NAME_LENGTH} characters.`
      : /['$\\]/.test(name)
        ? "Flutter can't show previews with ', $ or \\ in the name."
        : undefined;

/**
 * The `setPreviewOptions` fields that differ from [a]; undefined when nothing
 * changed or a draft is not a valid value yet. Width and height go together
 * (`Size(w, h)`): both set, or both cleared.
 */
export function previewOptionsChange(
  a: Annotation,
  d: OptionsDraft,
): Omit<Extract<ImplementedOperation, { type: "setPreviewOptions" }>, "type" | "widgetId"> | undefined {
  const base = optionsDraftOf(a);
  const out: ReturnType<typeof previewOptionsChange> = {};
  if (d.name.trim() !== base.name && !nameProblem(d.name)) out.name = d.name.trim();
  if (d.width !== base.width || d.height !== base.height) {
    if (d.width.trim() === "" && d.height.trim() === "") out.size = null;
    else {
      const width = num(d.width, POSITIVE);
      const height = num(d.height, POSITIVE);
      if (width === undefined || height === undefined) return undefined;
      out.size = { width, height };
    }
  }
  if (d.brightness !== base.brightness) out.brightness = d.brightness === "" ? null : d.brightness;
  if (d.textScale !== base.textScale) {
    if (d.textScale.trim() === "") out.textScaleFactor = null;
    else {
      const t = num(d.textScale, TEXT_SCALE);
      if (t === undefined) return undefined;
      out.textScaleFactor = t;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The draft text of a parameter's current argument; "" when the argument is not written. */
export function argumentDraftOf(p: PreviewParameter): string {
  const a = p.argument;
  if (!a) return "";
  if (a.value !== undefined) return String(a.value);
  return a.text;
}

const unset = "";
/** Beyond this a number loses digits on the way into the source. */
const ARGUMENT: Limit = { min: -1e9, max: 1e9 };
const limitOf = (p: PreviewParameter): Limit => (/^int\??$/.test(p.type) ? { ...ARGUMENT, whole: true } : ARGUMENT);
const iconName = /^Icons\.[a-z_][a-z0-9_]*$/;

/** The value to write for [p] from its draft [text], or undefined while the draft is not valid. */
export function previewValueOf(p: PreviewParameter, text: string): PreviewValue | undefined {
  if (text === unset) return p.required ? undefined : { kind: "absent" };
  if (text === "null") return p.nullable ? { kind: "null" } : undefined;
  switch (p.kind) {
    case "string":
      return textProblem(text) ? undefined : { kind: "string", value: text };
    case "number": {
      const n = num(text, limitOf(p));
      return n === undefined ? undefined : { kind: "number", value: n };
    }
    case "bool":
      return text === "true" || text === "false" ? { kind: "bool", value: text === "true" } : undefined;
    case "color":
      {
        const value = colorValue(text);
        return value ? { kind: "color", value } : undefined;
      }
    case "enum":
      return p.options?.includes(text) ? { kind: "enum", value: text } : undefined;
    case "icon":
      return iconName.test(text) ? { kind: "icon", value: text } : undefined;
    case "object": {
      const sample = p.samples?.find((s) => sampleKey(p, s) === text);
      return sample && { kind: "object", value: sample.code, library: sample.library };
    }
    default:
      return undefined;
  }
}

/** The code of a sample, with its library when another one has the same name there. */
const sampleKey = (p: PreviewParameter, s: PreviewSample) =>
  p.samples!.filter((x) => x.code === s.code).length > 1 ? `${s.code} (${s.library.split("/").pop()})` : s.code;

/** Why [text] can't be written for [p], in plain words. */
export function argumentProblem(p: PreviewParameter, text: string): string | undefined {
  if (previewValueOf(p, text)) return undefined;
  if (text === unset) return "This value is required.";
  if (text === "null") return "This value can't be null.";
  switch (p.kind) {
    case "string":
      return textProblem(text);
    case "number":
      return numberProblem(text, limitOf(p));
    case "color":
      return colorProblem(text);
    case "icon":
      return "Use an icon name like Icons.home.";
    default:
      return "Choose a value from the list.";
  }
}

/** Boolean parameters a toggle pair can be made for (named; the engine refuses positional ones). */
export const toggleParameters = (info: Info) => info.parameters.filter((p) => p.kind === "bool" && p.named);

const inputClass =
  "h-6 min-w-0 flex-1 rounded-sm border border-input-border bg-input px-1.5 text-xs text-input-foreground outline-none focus:border-ring";

/** Drafts of a cell belong to its @Preview function, whichever widget inside the cell is selected. */
export const previewOwner = (info: Info): OwnerInfo => ({ key: `preview:${info.file}:${info.functionName}`, title: `Preview ${info.functionName}()` });

/**
 * The `@Preview` of the selected cell (Phase 7 S5): variants, cell properties
 * written on the annotation, and literal arguments of the previewed widget.
 */
export function PreviewSection({ record }: { record: WidgetRecord }) {
  const info = useEditor((s) => (s.previewInfo?.runtimeId === record.runtimeId ? s.previewInfo.info : undefined));
  const scope = useMemo((): DraftScope | undefined => (info?.ok ? { owner: previewOwner(info), ready: true } : undefined), [info]);
  if (!info) return null;
  if (!info.ok || !scope)
    return (
      <Block title="Preview">
        <p className="text-[11px] text-muted-foreground">{info.ok ? null : info.error.message}</p>
      </Block>
    );
  return (
    <DraftContext.Provider value={scope}>
      <EditingCard info={info} />
      <CellBlock record={record} info={info} />
      {info.parameters.length > 0 && <ParametersBlock record={record} info={info} />}
    </DraftContext.Provider>
  );
}

/** Which code the fields below write: the @Preview function, not the component. */
function EditingCard({ info }: { info: Info }) {
  return (
    <div className="mx-4 mt-3 mb-1 rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
      <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Currently editing</div>
      <div className="mt-1 flex items-center gap-2 text-[13px]">
        <span aria-hidden className="codicon codicon-beaker text-[14px]! text-component" />
        <span className="truncate font-mono" title={`${info.functionName}() returns ${info.widgetType}`}>
          {info.functionName}() · {info.widgetType}
          {info.annotation.group ? ` · ${info.annotation.group}` : ""}
        </span>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-muted-foreground">Preview values only: this cell changes, the component's code does not.</p>
    </div>
  );
}

function CellBlock({ record, info }: { record: WidgetRecord; info: Info }) {
  const [draft, setDraft, live] = useDraft("preview-options", JSON.stringify(optionsDraftOf(info.annotation)), () => optionsDraftOf(info.annotation));
  const change = previewOptionsChange(info.annotation, draft);
  usePending("preview-options", "Cell properties", change ? { type: "setPreviewOptions", widgetId: record.runtimeId, ...change } : undefined);
  const set = (patch: Partial<OptionsDraft>) => setDraft((now) => ({ ...now, ...patch }));
  const nameChanged = draft.name !== live.name;
  const badName = nameChanged ? nameProblem(draft.name) : undefined;
  const nameKeys = useValueField({ changed: nameChanged, problem: badName, same: nameChanged && draft.name.trim() === live.name, restore: () => set({ name: live.name }) });
  // Both or neither: one alone is not a size yet.
  const half = (draft.width.trim() === "") !== (draft.height.trim() === "");
  return (
    <Block title="Cell">
      <div className="space-y-1">
        <label className="flex items-center gap-1 text-xs">
          <span className="w-14 shrink-0 text-muted-foreground">Name</span>
          <input {...problemProps("preview-name", badName)} {...nameKeys} aria-label="Cell name" value={draft.name} onChange={(e) => set({ name: e.target.value })} className={`${inputClass} ${badName ? "border-destructive" : ""}`} />
        </label>
        <FieldNote id="preview-name" text={badName} className="ml-15" />
        <div className="grid grid-cols-2 gap-1">
          <NumberField
            id="preview-width"
            label="Width"
            ariaLabel="Cell width"
            limit={POSITIVE}
            live={live.width}
            optional
            hold={half}
            placeholder="auto"
            value={draft.width}
            onChange={(width) => set({ width })}
          />
          <NumberField
            id="preview-height"
            label="Height"
            ariaLabel="Cell height"
            limit={POSITIVE}
            live={live.height}
            optional
            hold={half}
            placeholder="auto"
            value={draft.height}
            onChange={(height) => set({ height })}
          />
        </div>
        {half && (
          <p role="status" className="text-[11px] text-warning">A cell needs both a width and a height. Fill in the other one, or empty both.</p>
        )}
        <label className="flex items-center gap-1 text-xs">
          <span className="w-14 shrink-0 text-muted-foreground">Brightness</span>
          <select
            aria-label="Cell brightness"
            value={draft.brightness}
            onChange={(e) => set({ brightness: e.target.value as OptionsDraft["brightness"] })}
            className={inputClass}
          >
            <option value="">Previewer default</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <NumberField
          id="preview-text-scale"
          label="Text scale"
          ariaLabel="Text scale factor"
          limit={TEXT_SCALE}
          live={live.textScale}
          optional
          placeholder="1"
          value={draft.textScale}
          onChange={(textScale) => set({ textScale })}
        />
        {(info.annotation.hasTheme || info.annotation.hasWrapper) && (
          <p className="text-[11px] text-muted-foreground">
            {info.annotation.hasTheme ? "Themed with theme: in the annotation." : "Wrapped with wrapper: in the annotation."}
          </p>
        )}
      </div>
    </Block>
  );
}

function ParametersBlock({ record, info }: { record: WidgetRecord; info: Info }) {
  return (
    <Block title="Parameters">
      <div className="space-y-1">
        {info.parameters.map((p) => (
          <ParameterRow key={p.name} record={record} parameter={p} target="preview" />
        ))}
      </div>
    </Block>
  );
}

/**
 * The values one place in the code gives to one of the project's own
 * components. After an insert the first text is ready to type over.
 */
export function ComponentValues({ record, parameters }: { record: WidgetRecord; parameters: PreviewParameter[] }) {
  const busy = useEditor((s) => s.busy);
  const first = parameters.find((p) => p.editable && p.kind === "string")?.name;
  useEffect(() => {
    if (busy || !takeInserted(record.widgetType) || !first) return;
    const field = document.getElementById(`component-value-${first}`) as HTMLInputElement | null;
    field?.focus();
    field?.select();
  }, [busy, first, record.widgetType]);
  if (parameters.length === 0) return null;
  return (
    <Block title="Values">
      <div className="space-y-1">
        {parameters.map((p) => (
          <ParameterRow key={p.name} record={record} parameter={p} target="component" />
        ))}
      </div>
    </Block>
  );
}

const targets = {
  preview: { id: "preview-arg", label: "Argument", operation: "setPreviewArgument" },
  component: { id: "component-value", label: "Value", operation: "setComponentValue" },
} as const;

function ParameterRow({ record, parameter: p, target }: { record: WidgetRecord; parameter: PreviewParameter; target: keyof typeof targets }) {
  const to = targets[target];
  const base = argumentDraftOf(p);
  const [text, setText] = useDraft(`${to.id}:${p.name}`, base, () => base);
  const value = p.editable && text !== base ? previewValueOf(p, text) : undefined;
  usePending(
    `${to.id}:${p.name}`,
    p.name,
    value ? ({ type: to.operation, widgetId: record.runtimeId, name: p.name, value } as ImplementedOperation) : undefined,
  );
  const problem = p.editable && text !== base ? argumentProblem(p, text) : undefined;
  const keys = useValueField({ changed: text !== base, problem, restore: () => setText(base) });
  const id = `${to.id}-${p.name}`;
  const label = (
    <span className="w-20 shrink-0 truncate text-muted-foreground" title={`${p.name}: ${p.type}${p.required ? " (required)" : ""}`}>
      {p.name}
    </span>
  );
  if (!p.editable) {
    return (
      <div className="flex min-w-0 items-center gap-1 text-xs">
        {label}
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={p.reason}>
          {p.argument?.text ?? (p.defaultValue ? `default ${p.defaultValue}` : "—")}
        </span>
      </div>
    );
  }
  const optional = !p.required ? <option value={unset}>{p.defaultValue ? `Default (${p.defaultValue})` : "Not set"}</option> : null;
  const nullable = p.nullable ? <option value="null">null</option> : null;
  let control;
  if (p.kind === "object") {
    const samples = p.samples ?? [];
    const known = samples.some((s) => sampleKey(p, s) === base);
    control = (
      <select aria-label={`${to.label} ${p.name}`} value={text} onChange={(e) => setText(e.target.value)} className={inputClass}>
        {optional ?? (base === unset && <option value={unset}>Choose…</option>)}
        {nullable}
        {/* What is there now was written in the code. */}
        {base !== unset && base !== "null" && !known && <option value={base}>{base.length > 60 ? `${base.slice(0, 59)}…` : base}</option>}
        {samples.map((s) => {
          const key = sampleKey(p, s);
          return (
            <option key={key} value={key}>
              {s.label === s.code ? key : `${s.label} · ${key}`}
            </option>
          );
        })}
      </select>
    );
  } else if (p.kind === "bool" || p.kind === "enum") {
    const options = p.kind === "bool" ? ["true", "false"] : (p.options ?? []);
    control = (
      <select aria-label={`${to.label} ${p.name}`} value={text} onChange={(e) => setText(e.target.value)} className={inputClass}>
        {optional}
        {nullable}
        {options.map((o) => (
          <option key={o} value={o}>
            {p.kind === "enum" ? o.split(".").pop() : o}
          </option>
        ))}
      </select>
    );
  } else {
    control = (
      <input
        id={id}
        aria-label={`${to.label} ${p.name}`}
        {...problemProps(id, problem)}
        {...keys}
        value={text}
        placeholder={p.kind === "color" ? "#RRGGBB" : p.kind === "icon" ? "Icons.name" : (p.defaultValue ?? (p.required ? "" : "not set"))}
        onChange={(e) => setText(e.target.value)}
        className={`${inputClass} ${p.kind === "string" ? "" : "font-mono"} ${problem ? "border-destructive" : ""}`}
      />
    );
  }
  return (
    <div className="space-y-1">
    <label className="flex min-w-0 items-center gap-1 text-xs">
      {label}
      {p.kind === "color" && cssColor(text) && (
        <span aria-hidden className="size-4 shrink-0 rounded-sm border border-border" style={{ background: cssColor(text) }} />
      )}
      {control}
    </label>
    <FieldNote id={id} text={problem} className="ml-21" />
    </div>
  );
}
