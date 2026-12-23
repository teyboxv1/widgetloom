import type { GroupKind, WidgetRecord } from "@widgetloom/protocol";
import { readOnlyReason } from "../context-menu/actions";
import { useEditor, wantedId } from "../store";
import { refuseNotShowing } from "./painted";
import { useTextEdit } from "./textEdit";

/**
 * Several widgets selected together (UX-027): always siblings, so that one
 * edit of their one list can delete or wrap them. `EditorState.several` holds
 * them while there are two or more. Nothing else works on several: what is
 * about one widget says so (`refuseSeveral` in the store).
 */

type Records = Record<string, WidgetRecord>;

const siblingsOf = (records: Records, id: string) => (records[records[id]?.parentRuntimeId ?? ""]?.children ?? []).filter((c) => records[c]);

/** Why [id] can't be selected together with [other], in words. */
function apartReason(records: Records, id: string, other: string): string | undefined {
  const a = records[id];
  const b = records[other];
  if (!a || !b) return "This widget is not in the app any more. Press Refresh, then select it again.";
  if (a.parentRuntimeId && a.parentRuntimeId === b.parentRuntimeId) return undefined;
  const rule = "Only widgets that sit next to each other in the same parent can be selected together.";
  const outer = !a.parentRuntimeId ? a : !b.parentRuntimeId ? b : undefined;
  if (outer) return `${rule} The ${outer.widgetType} is the outermost widget.`;
  const mine = records[a.parentRuntimeId!]?.widgetType;
  const theirs = records[b.parentRuntimeId!]?.widgetType;
  return `${rule} This ${a.widgetType} is in ${mine === theirs ? `another ${mine}` : `the ${mine}, the ${b.widgetType} in the ${theirs}`}.`;
}

function choose(ids: string[]): void {
  useTextEdit.setState({ id: undefined });
  useEditor.getState().selectSeveral(ids);
}

/** Ctrl/Cmd+click: adds [id] to the selection, or takes it out. Returns why it can't be. */
export function toggleSelected(id: string): string | undefined {
  const state = useEditor.getState();
  const wanted = wantedId(state);
  const now = state.several ?? (wanted ? [wanted] : []);
  if (now.includes(id)) {
    choose(now.filter((x) => x !== id));
    return undefined;
  }
  const reason = now.length ? apartReason(state.records, id, now[0]) : undefined;
  if (!reason) choose([...now, id]);
  return reason;
}

/**
 * Shift+click: everything from the widget selected first to [id]. [shown]
 * leaves out what a search hides: nothing is selected that can't be seen.
 */
export function selectRange(id: string, shown: (id: string) => boolean = () => true): string | undefined {
  const state = useEditor.getState();
  const from = wantedId(state);
  if (!from || from === id) {
    choose([id]);
    return undefined;
  }
  const reason = apartReason(state.records, id, from);
  if (reason) return reason;
  const all = siblingsOf(state.records, id);
  const [a, b] = [all.indexOf(from), all.indexOf(id)].sort((x, y) => x - y);
  choose(all.slice(a, b + 1).filter((x) => x === from || x === id || shown(x)));
  return undefined;
}

/** Shift+Arrow in Layers: the sibling before or after [id], which the range then ends at. */
export function extendRange(id: string, step: -1 | 1, shown: (id: string) => boolean): { focus?: string; reason?: string } {
  const state = useEditor.getState();
  const wanted = wantedId(state);
  // Walked away from the selection: the range starts where the focus is.
  if (state.several ? !state.several.includes(id) : wanted !== id) state.select(id);
  const all = siblingsOf(state.records, id);
  const at = all.indexOf(id);
  for (let i = at + step; at >= 0 && i >= 0 && i < all.length; i += step) {
    if (!shown(all[i])) continue;
    return { focus: all[i], reason: selectRange(all[i], shown) };
  }
  const parent = state.records[state.records[id]?.parentRuntimeId ?? ""]?.widgetType;
  return { reason: parent ? `This is the ${step < 0 ? "first" : "last"} one in the ${parent}. Only widgets of the same parent can be selected together.` : "This is the outermost widget, so there is nothing next to it." };
}

/** Why the widgets [ids] can't all be deleted. The engine looks at the code as well. */
export function deleteReason(records: Records, ids: readonly string[]): string | undefined {
  return each(records, ids, "deleteWidget", "deleted");
}

function each(records: Records, ids: readonly string[], needs: string, done: string): string | undefined {
  for (const id of ids) {
    const r = records[id];
    if (!r) return "One of these widgets is not in the app any more. Select them again.";
    const reason = readOnlyReason(r) ?? (r.supportedOperations.includes(needs) ? undefined : `This ${r.widgetType} can't be ${done} here. Change it in the code.`);
    if (reason) return reason;
  }
  return undefined;
}

const bound = new Set(["Expanded", "Flexible", "Spacer", "Positioned"]);

/** Why [ids] can't go into one new [wrapper] (`wrapWidgets` in the engine). */
export function groupReason(records: Records, ids: readonly string[], wrapper: GroupKind): string | undefined {
  const reason = each(records, ids, "wrapWidget", "wrapped");
  if (reason) return reason;
  const all = siblingsOf(records, ids[0]);
  const at = ids.map((id) => all.indexOf(id)).sort((a, b) => a - b);
  if (at[at.length - 1] - at[0] !== at.length - 1) {
    return `There is a widget between these that is not selected, so they can't go into one ${wrapper}. Select it too, or move them next to each other first.`;
  }
  const tied = ids.map((id) => records[id].widgetType).find((t) => bound.has(t) && !(t === "Positioned" && wrapper === "Stack"));
  const parent = records[records[ids[0]].parentRuntimeId ?? ""]?.widgetType ?? "widget";
  return tied && `The ${tied} works with the ${parent} around it, and would not do the same inside a new ${wrapper}. Leave it out.`;
}

/** The selected ones, the one selected first in front: it is selected again after an undo. */
const inOrder = (ids: string[]) => {
  const first = wantedId(useEditor.getState());
  return first && ids.includes(first) ? [first, ...ids.filter((id) => id !== first)] : ids;
};

function apply(reason: string | undefined, run: (ids: string[]) => void): void {
  const { several, busy } = useEditor.getState();
  if (!several || busy) return;
  if (reason) return useEditor.setState({ status: { tone: "info", text: reason } });
  if (several.some((id) => refuseNotShowing(id))) return;
  run(inOrder(several));
}

export function deleteSeveral(): void {
  const { records, several, requestApply } = useEditor.getState();
  if (several) apply(deleteReason(records, several), (widgetIds) => requestApply({ type: "deleteWidgets", widgetIds }));
}

export function wrapSeveral(wrapper: GroupKind): void {
  const { records, several, requestApply } = useEditor.getState();
  if (several) apply(groupReason(records, several, wrapper), (widgetIds) => requestApply({ type: "wrapWidgets", widgetIds, wrapper }));
}
