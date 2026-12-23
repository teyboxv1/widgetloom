import { cellOf } from "@widgetloom/protocol";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ComponentIcon } from "@/components/ui/component-icon";
import { nameProblem, toggleParameters } from "../inspector/PreviewSection";
import { FieldNote, problemProps, reviewKeys } from "../inspector/valueField";
import { closeReview, useEditor } from "../store";
import { send } from "../vscode";
import { componentStatusText } from "./Canvas";

/**
 * Component Studio header: the way back, the component in view and its variant count, and the
 * variant actions of the selected cell (written into its @Preview function).
 */
export function StudioHeader() {
  const components = useEditor((s) => s.components);
  const records = useEditor((s) => s.records);
  const selectedId = useEditor((s) => s.selection?.runtimeId);
  const info = useEditor((s) => (!s.several && s.previewInfo && s.previewInfo.runtimeId === s.selection?.runtimeId ? s.previewInfo.info : undefined));
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const cellRecord = cellOf(records, selectedId);
  const cell = cellRecord ? components.cells.find((c) => c.id === cellRecord.runtimeId) : undefined;
  const group = cell?.group ?? (components.groups.length === 1 ? components.groups[0].name : undefined);
  const variants = group ? components.cells.filter((c) => c.group === group).length : 0;
  const ok = info?.ok ? info : undefined;
  const toggles = ok ? toggleParameters(ok) : [];
  const names = components.cells.filter((c) => c.group === cell?.group).map((c) => c.name);
  /** The preview function a name is being typed for. */
  const [naming, setNaming] = useState<string>();
  const status = components.status === "ready" ? undefined : componentStatusText(components);

  return (
    <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
      <Button
        size="sm"
        variant="ghost"
        aria-label="Back to main canvas"
        title="Back to the running app"
        onClick={() => send({ kind: "command", command: "closeComponentCanvas" })}
      >
        <span aria-hidden className="codicon codicon-arrow-left text-[14px]!" />
        Main canvas
      </Button>
      <span aria-hidden className="h-5 w-px bg-border" />
      {group ? (
        <div className="flex min-w-0 items-center gap-2">
          <ComponentIcon size={18} />
          <span className="truncate text-[14px] font-semibold">{group}</span>
          <span className="shrink-0 text-[12px] text-muted-foreground">
            {variants} variant{variants === 1 ? "" : "s"}
          </span>
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[14px] font-semibold">Component Studio</span>
          {components.status === "ready" && (
            <span className="shrink-0 text-[12px] text-muted-foreground" title={components.detail}>
              {componentStatusText(components)}
              {components.groups.length > 1 ? ` in ${components.groups.length} groups` : ""}
            </span>
          )}
        </div>
      )}
      {status && (
        <span className="truncate text-[12px] text-muted-foreground" title={components.detail}>
          {status}
        </span>
      )}
      <span className="flex-1" />
      {ok && selectedId && naming === ok.functionName && (
        <NameVariant key={naming} widgetId={selectedId} from={cell?.name ?? ok.annotation.name ?? ok.functionName} names={names} onClose={() => setNaming(undefined)} />
      )}
      {ok && selectedId && naming !== ok.functionName && (
        <div className="flex shrink-0 items-center gap-1.5">
          {toggles.map((p) => (
            <Button
              key={p.name}
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`Add toggle: ${p.name}`}
              title={`Adds two cells: ${p.name}: false and ${p.name}: true`}
              onClick={() => requestApply({ type: "addPreviewToggle", widgetId: selectedId, parameter: p.name })}
            >
              <span aria-hidden className="codicon codicon-symbol-boolean text-[14px]!" />
              Toggle {p.name}
            </Button>
          ))}
          <Button
            size="sm"
            disabled={busy}
            title={`Copies ${ok.functionName}() under a new name, as a new cell`}
            onClick={() => setNaming(ok.functionName)}
          >
            <span aria-hidden className="codicon codicon-add text-[14px]!" />
            Add variant
          </Button>
        </div>
      )}
    </div>
  );
}

/** `Card` → `Card 2`, or the first number no other preview has. */
export function suggestedVariantName(from: string, names: string[]): string {
  const base = from.replace(/ \d+$/, "");
  let n = 2;
  while (names.includes(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Asks what the new preview is called before it is written. Closes once it is on the canvas. */
function NameVariant({ widgetId, from, names, onClose }: { widgetId: string; from: string; names: string[]; onClose(): void }) {
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const [name, setName] = useState(() => suggestedVariantName(from, names));
  const [sent, setSent] = useState<string>();
  const value = name.trim();
  const added = sent !== undefined && names.includes(sent);
  const problem = value === "" ? "Type a name." : added ? undefined : (nameProblem(value) ?? (names.includes(value) ? "Another preview has this name." : undefined));
  useEffect(() => {
    if (added) onClose();
  }, [added, onClose]);
  return (
    <form
      aria-label="Add variant"
      className="relative flex shrink-0 items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (problem || busy) return;
        setSent(value);
        requestApply({ type: "addPreviewVariant", widgetId, name: value });
      }}
    >
      <input
        aria-label="Name of the new preview"
        autoFocus
        value={name}
        // Its code is on the way, or on show, for the name that is here.
        readOnly={busy}
        {...problemProps("variant-name", problem)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          closeReview();
          setName(e.target.value);
        }}
        onKeyDown={(e) => {
          reviewKeys(e);
          if (e.key !== "Escape" || e.defaultPrevented || busy) return;
          e.preventDefault();
          onClose();
        }}
        className="h-7 w-52 rounded-md border border-input-border bg-input px-2 text-[13px] text-input-foreground outline-none focus:border-ring aria-invalid:border-destructive"
      />
      <Button type="submit" size="sm" disabled={busy || !!problem}>
        Add
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <FieldNote id="variant-name" text={problem} className="absolute top-full left-0 z-20 mt-1 rounded-md border border-border bg-panel px-2 py-1 whitespace-nowrap" />
    </form>
  );
}
