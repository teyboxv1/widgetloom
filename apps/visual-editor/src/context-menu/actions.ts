import { groupKinds, insertKinds, wrapKinds, type GroupKind, type HistoryEntry, type ImplementedOperation, type SourcePhase, type WidgetRecord } from "@widgetloom/protocol";
import { insertLabels, wrapLabels } from "../catalog";
import { moveTo, placeIndex, placesOf, type FileLists } from "../insertion/positions";
import { insertReason, insertTarget, scaffoldSlots, wrapReason, type InsertPosition } from "../insertion/compat";

export interface MenuItem {
  id: string;
  label: string;
  shortcut?: string;
  /** Why the item can't be used right now (shown on hover); undefined when enabled. */
  disabled?: string;
  danger?: boolean;
  children?: MenuEntry[];
  run?(): void;
}
export type MenuEntry = MenuItem | { separator: true };

export interface MenuContext {
  record: WidgetRecord;
  records: Record<string, WidgetRecord>;
  busy: boolean;
  history: { entries: HistoryEntry[]; cursor: number };
  /** When set and not resolved, property edits are not offered. Structure actions stay. */
  sourcePhase?: SourcePhase;
  select(runtimeId: string): void;
  reveal(runtimeId: string): void;
  apply(operation: ImplementedOperation): void;
  command(command: "undo" | "redo"): void;
  /** Opens the insert palette for [record]. */
  palette?(position?: InsertPosition): void;
  /** The engine's material-import reading of [record]'s file, when known. */
  materialImport?: boolean;
  /** The `children:` lists of the inspected file, when known. */
  known?: FileLists;
}

const sep = { separator: true } as const;

/** Why [r] can't be edited at all, in the words the rest of the UI uses. */
export function readOnlyReason(r: WidgetRecord): string | undefined {
  if (r.editable) return undefined;
  switch (r.editKind) {
    case "custom":
      return `${r.widgetType} is your own widget. Choose Edit ${r.widgetType} to see its previews, or change it in its code.`;
    default:
      return r.unsupportedReason ?? `This ${r.widgetType} can't be changed here. Change it in the code.`;
  }
}

/**
 * Everything that can be done to [ctx.record] from a context menu, with the
 * same capability checks the inspector uses. Nothing here bypasses them:
 * every enabled edit is one the engine listed in `supportedOperations`.
 */
export function widgetMenu(ctx: MenuContext): MenuEntry[] {
  const { record: r, records, busy } = ctx;
  const parent = r.parentRuntimeId ? records[r.parentRuntimeId] : undefined;
  const firstChild = r.children.find((c) => records[c]);
  const readOnly = readOnlyReason(r);
  const busyReason = busy ? "Wait for the current change to finish" : undefined;

  /** Reason an edit of [r] using [op] is unavailable, or undefined. */
  const own = (op: string) =>
    readOnly ?? (r.supportedOperations.includes(op) ? busyReason : `This can't be done with a ${r.widgetType}. Change it in the code.`);
  /** Same, for an edit the parent makes (as in the inspector: reorder needs only the parent, insert also needs [r] editable). */
  const viaParent = (op: string) =>
    !parent
      ? "This is the outermost widget. Select one inside it."
      : parent.supportedOperations.includes(op)
        ? busyReason
        : `The ${parent.widgetType} around it doesn't allow this here. Change it in the code.`;

  const phaseNotice: Partial<Record<SourcePhase, [string, string]>> = {
    loading: ["Reading the code…", "The code is being read. You can still move, wrap and delete."],
    stale: ["The code changed", "The file changed and is being read again. You can still move, wrap and delete."],
    failed: ["The code could not be read", "Its values can't be changed now. You can still move, wrap and delete."],
    unresolved: ["The code could not be read", "Its values can't be changed now. You can still move, wrap and delete."],
  };
  const notice = ctx.sourcePhase ? phaseNotice[ctx.sourcePhase] : undefined;
  const entries: MenuEntry[] = [
    ...(notice ? [{ id: "source-phase", label: notice[0], disabled: notice[1] } satisfies MenuItem] : []),
    {
      id: "source",
      label: "Jump to Source",
      shortcut: "F12",
      disabled: r.source ? undefined : "Built by Flutter or a package, not by your code. Select a widget around it.",
      run: () => ctx.reveal(r.runtimeId),
    },
    {
      id: "parent",
      label: parent ? `Select Parent (${parent.widgetType})` : "Select Parent",
      shortcut: "Shift+Enter",
      disabled: parent ? undefined : "This is the outermost widget. Select one inside it.",
      run: () => parent && ctx.select(parent.runtimeId),
    },
    {
      id: "child",
      label: firstChild ? `Select Child (${records[firstChild].widgetType})` : "Select Child",
      shortcut: "Enter",
      disabled: firstChild ? undefined : "There is nothing inside this widget.",
      run: () => firstChild && ctx.select(firstChild),
    },
    sep,
  ];

  if (parent && parent.children.length > 1) {
    const stack = parent.widgetType === "Stack";
    const reorder = viaParent("reorderChild");
    const index = placeIndex(placesOf(parent, records, ctx.known), r.runtimeId);
    const up = moveTo(r, parent, records, index - 1, ctx.known);
    const down = moveTo(r, parent, records, index + 1, ctx.known);
    const move = (to: typeof up) => () =>
      to.anchor && ctx.apply({ type: "reorderChild", parentWidgetId: parent.runtimeId, widgetId: r.runtimeId, targetIndex: to.rank, anchor: to.anchor });
    // In a Stack, later children paint on top.
    entries.push(
      {
        id: "earlier",
        label: stack ? "Send Backward" : "Move Up",
        disabled: reorder ?? up.reason,
        run: move(up),
      },
      {
        id: "later",
        label: stack ? "Bring Forward" : "Move Down",
        disabled: reorder ?? down.reason,
        run: move(down),
      },
    );
  }

  /** Same rules as the palette (`insertion/compat.ts`): the engine's placement checks, shown before Apply. */
  const insertAt = (position: InsertPosition): { disabled?: string; children: MenuItem[] } => {
    const place = insertTarget(r, records, position, ctx.known);
    if (!place.target) return { disabled: place.reason, children: [] };
    const { parent: into, index: at, anchor } = place.target;
    const sameFile = into.source?.file && into.source.file === r.source?.file;
    return {
      disabled: busyReason,
      // Scaffold slot templates only where they go (a Scaffold takes nothing else), so the list stays short.
      children: insertKinds.filter((template) => !!scaffoldSlots[template] === (into.widgetType === "Scaffold")).map((template): MenuItem => ({
        id: `insert-${template}`,
        label: insertLabels[template],
        disabled: insertReason(template, into, sameFile ? ctx.materialImport : undefined),
        run: () => ctx.apply({ type: "insertWidget", parentWidgetId: into.runtimeId, index: at, anchor, template }),
      })),
    };
  };
  const before = insertAt("before");
  const after = insertAt("after");
  const inside = insertAt("inside");
  const anyInsert = !before.disabled || !after.disabled || !inside.disabled;
  if (ctx.palette) {
    entries.push({
      id: "insertPalette",
      label: "Insert…",
      shortcut: "I",
      // Open when anything in it can be used: an insert position, or wrapping this widget.
      disabled: anyInsert || !own("wrapWidget") ? busyReason : (readOnly ?? after.disabled ?? inside.disabled),
      run: () => ctx.palette?.(),
    });
  }
  entries.push(
    { id: "insertBefore", label: "Insert Before", ...before },
    { id: "insertAfter", label: "Insert After", ...after },
  );
  if (r.supportedOperations.includes("insertWidget")) {
    entries.push({ id: "insertInside", label: "Insert Inside", ...inside });
  }
  const wrap = own("wrapWidget");
  entries.push(
    {
      id: "wrap",
      label: "Wrap With",
      disabled: wrap,
      children: wrap
        ? []
        : wrapKinds.map((wrapper): MenuItem => ({
            id: `wrap-${wrapper}`,
            label: wrapLabels[wrapper],
            disabled: wrapReason(wrapper, r, records),
            run: () => ctx.apply({ type: "wrapWidget", widgetId: r.runtimeId, wrapper }),
          })),
    },
    { id: "unwrap", label: "Unwrap", disabled: own("unwrapWidget"), run: () => ctx.apply({ type: "unwrapWidget", widgetId: r.runtimeId }) },
    sep,
    { id: "delete", label: "Delete", shortcut: "Del", danger: true, disabled: own("deleteWidget"), run: () => ctx.apply({ type: "deleteWidget", widgetId: r.runtimeId }) },
    sep,
  );

  entries.push(...historyItems(ctx));
  return entries;
}

function historyItems(ctx: Pick<MenuContext, "history" | "busy" | "command">): MenuItem[] {
  const { entries: hist, cursor } = ctx.history;
  const busyReason = ctx.busy ? "Wait for the current change to finish" : undefined;
  return [
    {
      id: "undo",
      label: cursor > 0 ? `Undo ${hist[cursor - 1].label}` : "Undo",
      shortcut: "Ctrl+Z",
      disabled: cursor === 0 ? "Nothing to undo" : busyReason,
      run: () => ctx.command("undo"),
    },
    {
      id: "redo",
      label: cursor < hist.length ? `Redo ${hist[cursor].label}` : "Redo",
      shortcut: "Ctrl+Shift+Z",
      disabled: cursor >= hist.length ? "Nothing to redo" : busyReason,
      run: () => ctx.command("redo"),
    },
  ];
}

/** The menu while several widgets are selected: only what works on all of them. */
export function severalMenu(ctx: Pick<MenuContext, "history" | "busy" | "command"> & {
  count: number;
  /** Why they can't be deleted, or put into one [kind]. */
  noDelete?: string;
  noWrap(kind: GroupKind): string | undefined;
  remove(): void;
  wrap(kind: GroupKind): void;
}): MenuEntry[] {
  const busyReason = ctx.busy ? "Wait for the current change to finish" : undefined;
  return [
    {
      id: "wrap",
      label: `Wrap ${ctx.count} Widgets With`,
      disabled: busyReason,
      children: groupKinds.map((kind): MenuItem => ({ id: `wrap-${kind}`, label: wrapLabels[kind], disabled: ctx.noWrap(kind), run: () => ctx.wrap(kind) })),
    },
    { id: "delete", label: `Delete ${ctx.count} Widgets`, shortcut: "Del", danger: true, disabled: busyReason ?? ctx.noDelete, run: ctx.remove },
    sep,
    ...historyItems(ctx),
  ];
}
