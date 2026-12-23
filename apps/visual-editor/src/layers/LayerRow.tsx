import type { WidgetRecord } from "@widgetloom/protocol";
import { forwardRef, type HTMLAttributes } from "react";
import { ComponentIcon } from "@/components/ui/component-icon";
import { cn } from "@/lib/utils";
import type { Row } from "./treeModel";

const icons: Record<string, string> = {
  Text: "symbol-text",
  RichText: "symbol-text",
  Row: "split-horizontal",
  Column: "split-vertical",
  Flex: "split-vertical",
  Stack: "layers",
  IndexedStack: "layers",
  Wrap: "word-wrap",
  Container: "primitive-square",
  DecoratedBox: "primitive-square",
  Card: "primitive-square",
  Padding: "symbol-ruler",
  SizedBox: "symbol-ruler",
  Spacer: "symbol-ruler",
  Center: "location",
  Align: "location",
  Positioned: "location",
  Expanded: "arrow-both",
  Flexible: "arrow-both",
  ListView: "list-unordered",
  GridView: "list-unordered",
  ListTile: "list-unordered",
  Image: "file-media",
  Icon: "star-empty",
  ElevatedButton: "symbol-event",
  TextButton: "symbol-event",
  OutlinedButton: "symbol-event",
  FilledButton: "symbol-event",
  IconButton: "symbol-event",
  FloatingActionButton: "symbol-event",
  GestureDetector: "symbol-event",
  InkWell: "symbol-event",
  TextField: "edit",
  TextFormField: "edit",
  MaterialApp: "window",
  Scaffold: "window",
  AppBar: "window",
};

export const iconFor = (r: WidgetRecord) => (r.editKind === "custom" ? "symbol-class" : icons[r.widgetType] ?? "symbol-misc");

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Only shared code gets a marker: an edit there changes every copy. Inspect-only rows are dimmed instead. */
function Marker({ record, selected }: { record: WidgetRecord; selected: boolean }) {
  if (record.editKind !== "repeated") return null;
  return (
    <span className={cn("ml-auto rounded px-1 text-[11px] font-medium tabular-nums", selected ? "text-selected-foreground/80" : "text-warning")}>
      ×{record.repeatCount}
    </span>
  );
}

const BASE = 6;
/**
 * Flutter trees nest deeply (Padding in Row in Padding…), so the indent
 * steps 12 px for the first levels and 4 px after: deep rows keep their
 * names readable instead of sliding off the panel.
 */
export const indentOf = (depth: number) => BASE + (depth <= 6 ? depth * 12 : 72 + (depth - 6) * 4);

/** Tooltip: where it comes from and, for inspect-only widgets, why. */
export function rowTitle(r: WidgetRecord, label?: string): string {
  const where = r.source ? `${fileName(r.source.file)}:${r.source.line}` : "Built by Flutter or a package";
  const kind =
    r.editKind === "editable"
      ? "editable"
      : r.editKind === "repeated"
        ? `one of ${r.repeatCount ?? "several"} copies built by the same code (an edit changes all of them)`
        : r.editKind === "custom"
          ? "your own widget"
          : "can't be changed here";
  return [`${r.widgetType} · ${kind}`, label && `“${label}”`, where, !r.editable && r.unsupportedReason].filter(Boolean).join("\n");
}

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  row: Row;
  record: WidgetRecord;
  /** The first words it shows in the app. */
  label?: string;
  selected: boolean;
  /** Hovered on the canvas. */
  highlighted: boolean;
  tabbable: boolean;
  onToggle(): void;
  /** Drag-reorder indicator on this row: a line before or after it, red when the drop is refused. */
  drop?: { zone: "before" | "after" | "inside"; invalid: boolean };
}

export const LayerRow = forwardRef<HTMLDivElement, Props>(({ row, record, label, selected, highlighted, tabbable, onToggle, drop, className, ...props }, ref) => (
  <div
    ref={ref}
    role="treeitem"
    data-id={record.runtimeId}
    aria-level={row.depth + 1}
    aria-selected={selected}
    aria-expanded={row.hasChildren ? row.expanded : undefined}
    aria-label={`${record.widgetType}${label ? ` “${label}”` : ""}${record.editable ? "" : ", can't be changed here"}`}
    tabIndex={tabbable ? 0 : -1}
    title={rowTitle(record, label)}
    data-drop={drop ? `${drop.zone}${drop.invalid ? "-invalid" : ""}` : undefined}
    className={cn(
      "relative mx-1.5 flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md pr-2 whitespace-nowrap",
      selected ? "bg-selected font-medium text-selected-foreground" : highlighted ? "bg-accent" : "hover:bg-accent",
      !row.match && "opacity-60",
      className,
    )}
    style={{ paddingLeft: indentOf(row.depth) }}
    {...props}
  >
    {/* Guides for the nearest three ancestors only: the local hierarchy, without a wall of lines. */}
    {Array.from({ length: Math.min(row.depth, 3) }, (_, i) => row.depth - 1 - i).map((d) => (
      <span key={d} aria-hidden className="pointer-events-none absolute top-0 bottom-0 w-px bg-border" style={{ left: indentOf(d) + 7 }} />
    ))}
    <span
      aria-hidden
      className={cn(
        "codicon flex h-4 w-4 shrink-0 items-center justify-center text-[12px]! text-muted-foreground",
        row.hasChildren ? (row.expanded ? "codicon-chevron-down" : "codicon-chevron-right") : "",
      )}
      onClick={(e) => {
        if (!row.hasChildren) return;
        e.stopPropagation();
        onToggle();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    />
    {record.editKind === "custom" ? (
      <ComponentIcon />
    ) : (
      <span aria-hidden className={cn(`codicon codicon-${iconFor(record)} shrink-0 text-[15px]!`, !selected && "text-muted-foreground")} />
    )}
    <span className={cn(label ? "shrink-0" : "truncate", !record.editable && record.editKind !== "custom" && !selected && "text-muted-foreground")}>{record.widgetType}</span>
    {label && <span className={cn("min-w-0 truncate font-normal", selected ? "text-selected-foreground/80" : "text-muted-foreground")}>“{label}”</span>}
    <Marker record={record} selected={selected} />
    {drop?.zone === "inside" && (
      <span aria-hidden className={cn("pointer-events-none absolute inset-0 rounded-md border", drop.invalid ? "border-destructive" : "border-focus bg-focus/10")} />
    )}
    {drop && drop.zone !== "inside" && (
      <span
        aria-hidden
        className={cn("pointer-events-none absolute right-0 h-0.5", drop.invalid ? "bg-destructive" : "bg-focus", drop.zone === "before" ? "-top-px" : "-bottom-px")}
        style={{ left: indentOf(row.depth) }}
      />
    )}
  </div>
));
LayerRow.displayName = "LayerRow";
