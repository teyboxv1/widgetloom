import { isPreviewCellRecord, type ComponentContextInfo, type WidgetRecord } from "@widgetloom/protocol";
import { useState, type ReactNode } from "react";
import { ComponentIcon } from "@/components/ui/component-icon";
import { Button } from "@/components/ui/button";
import { closeReview, useEditor } from "../store";
import { send } from "../vscode";
import { useComponentUses } from "../state/uses";
import { Block } from "./sections";
import { FieldNote, problemProps, reviewKeys } from "./valueField";

// As the host checks them.
const className = /^[A-Z][A-Za-z0-9]{0,79}$/;
const fieldName = /^[a-z][A-Za-z0-9]{0,79}$/;

/** A field name to start from: `text` → `label`, a named argument keeps its name. */
export const suggestedParameterName = (argument: string) => (argument === "text" ? "label" : argument);

/** Why [name] can't be a class name yet, or undefined when it can. */
export function classNameProblem(name: string): string | undefined {
  if (name.trim() === "") return "Type a name";
  if (!className.test(name)) return "Use up to 80 letters and digits, starting with a capital letter, like PromoBanner.";
  return undefined;
}

/** Why [name] can't be a parameter name, or undefined when it can. */
export function parameterNameProblem(name: string, component?: ComponentContextInfo): string | undefined {
  if (!fieldName.test(name)) return "Use up to 80 letters and digits, starting with a small letter, like title.";
  if (["key", "child", "children", "build", "context", "widget"].includes(name)) return `Flutter already uses ${name}. Use another name.`;
  if (component && component.className.toLowerCase() === name.toLowerCase()) return "Use another name than the class.";
  return undefined;
}

const inputClass =
  "h-7 min-w-0 flex-1 rounded-md border border-input-border bg-input px-2 text-[13px] text-input-foreground outline-none focus:border-ring aria-invalid:border-destructive";

/**
 * Create and refactor components (Phase 7 S7): "Create component" moves the
 * selected widget into a new class with a default preview; inside a
 * component, a literal can become a constructor parameter. Both are
 * previewed first: they write more than one place.
 */
export function ComponentSection({ record }: { record: WidgetRecord }) {
  const component = useEditor((s) => (s.sourceInfo?.runtimeId === record.runtimeId && s.sourceInfo.ok ? s.sourceInfo.component : undefined));
  if (!record.source || !record.createdByLocalProject || isPreviewCellRecord(record)) return null;
  return (
    <Block title={component ? "Refactor" : "Component"}>
      <div className="space-y-3">
        {component && <Parameters key={component.className} record={record} component={component} />}
        <CreateComponent record={record} />
      </div>
    </Block>
  );
}

function CreateComponent({ record }: { record: WidgetRecord }) {
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const [name, setName] = useState("");
  const problem = classNameProblem(name);
  // Shown while typing; an empty field needs no complaint.
  const shown = name === "" ? undefined : problem;
  const submit = () => {
    if (!problem) requestApply({ type: "extractWidget", widgetId: record.runtimeId, name });
  };
  return (
    <form
      className="space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="text-[12px] text-muted-foreground">Create component from this {record.widgetType}</div>
      <div className="flex items-center gap-1.5">
        <input
          aria-label="New component name"
          placeholder="NewComponent"
          value={name}
          {...problemProps("component-name", shown)}
          onKeyDown={reviewKeys}
          title={shown ? undefined : `Moves this ${record.widgetType} into a new widget class, with a preview`}
          // Its code is on the way, or on show, for the name that is here.
          readOnly={busy}
          onChange={(e) => {
            closeReview();
            setName(e.target.value);
          }}
          className={inputClass}
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy || !!problem}>
          <ComponentIcon />
          Create component
        </Button>
      </div>
      <FieldNote id="component-name" text={shown} />
    </form>
  );
}

type Param = ComponentContextInfo["parameters"][number];

/** The component's name; a link to its code when the project list has it. */
function ComponentName({ name }: { name: string }) {
  const id = useEditor((s) => s.projectSymbols?.components.find((c) => c.name === name)?.id);
  if (!id) return <span className="font-medium text-foreground">{name}</span>;
  return (
    <button
      type="button"
      title={`Open the code of ${name}`}
      className="cursor-pointer rounded-sm font-medium text-primary underline underline-offset-2 hover:no-underline"
      onClick={() => send({ kind: "revealSymbol", symbolId: id })}
    >
      {name}
    </button>
  );
}

function Parameters({ record, component }: { record: WidgetRecord; component: ComponentContextInfo }) {
  const [open, setOpen] = useState<string | undefined>();
  const chosen = component.parameters.find((p) => p.argument === open);
  if (chosen) return <AddParameterPanel record={record} component={component} parameter={chosen} onCancel={() => setOpen(undefined)} />;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <ComponentIcon />
        <span>
          Inside <ComponentName name={component.className} />
          {component.parameters.length > 0 ? ": make a value a parameter." : "."}
        </span>
      </div>
      {component.parameters.map((p) => (
        <div key={p.argument} className="flex min-w-0 items-center gap-2 rounded-md border border-border px-2 py-1.5 text-[12px]">
          <span className="w-16 shrink-0 truncate text-muted-foreground">{p.argument}</span>
          <span className="min-w-0 flex-1 truncate font-mono" title={`${p.text} (${p.type})`}>
            {p.text}
          </span>
          <Button size="sm" variant="ghost" aria-label={`Make ${p.argument} a parameter…`} onClick={() => setOpen(p.argument)}>
            Make parameter
          </Button>
        </div>
      ))}
    </div>
  );
}

/**
 * "Add parameter": what the engine writes, stated before the diff. The constructor gets
 * `required this.<name>`, a `final` field holds it, the widget reads it, and every call site
 * passes today's value; the review shows each file.
 */
function AddParameterPanel({ record, component, parameter, onCancel }: { record: WidgetRecord; component: ComponentContextInfo; parameter: Param; onCancel(): void }) {
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const uses = useComponentUses(component.className);
  const [name, setName] = useState(() => suggestedParameterName(parameter.argument));
  const problem = parameterNameProblem(name, component);
  const shown = problem ? "name" : name;
  return (
    <form
      aria-label={`Add parameter to ${component.className}`}
      className="space-y-2.5 rounded-lg border border-component/40 bg-component/6 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) requestApply({ type: "addComponentParameter", widgetId: record.runtimeId, argument: parameter.argument, name });
      }}
    >
      <div className="flex items-center gap-2">
        <ComponentIcon />
        <span className="flex-1 text-[13px] font-semibold">Add parameter to {component.className}</span>
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        <span className="w-20 shrink-0 text-muted-foreground">Name</span>
        <input
          aria-label={`Parameter name for ${parameter.argument}`}
          value={name}
          {...problemProps("parameter-name", problem)}
          onKeyDown={reviewKeys}
          // Its code is on the way, or on show, for the name that is here.
          readOnly={busy}
          onChange={(e) => {
            closeReview();
            setName(e.target.value);
          }}
          className={inputClass + " font-mono"}
          autoFocus
        />
      </label>
      <FieldNote id="parameter-name" text={problem} className="pl-[88px]" />
      <Row label="Type">
        <span className="font-mono">{parameter.type}</span>
      </Row>
      <Row label="Required">Yes: every place that uses it passes it</Row>
      <Row label="Current value">
        <span className="truncate font-mono" title={parameter.text}>
          {parameter.text}
        </span>
      </Row>
      <Row label="Used">
        <span>{uses ? `${uses}. ` : ""}Every place keeps today's value.</span>
      </Row>
      <div className="overflow-hidden rounded-md border border-border font-mono text-[11.5px] leading-[22px]">
        <div className="bg-diff-added px-2 text-diff-added-text">
          + final {parameter.type} {shown};
        </div>
        <div className="bg-diff-added px-2 text-diff-added-text">+ required this.{shown},</div>
        <div className="bg-diff-removed px-2 text-diff-removed-text">− {parameter.text}</div>
        <div className="bg-diff-added px-2 text-diff-added-text">+ {shown}</div>
      </div>
      <div className="flex items-center justify-end gap-2 pt-0.5">
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy || !!problem} aria-label={`Make ${parameter.argument} a parameter`} title="Shows every file it changes first">
          Review changes
        </Button>
      </div>
    </form>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px]">
      <span className="w-20 shrink-0 text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-1 items-center">{children}</span>
    </div>
  );
}
