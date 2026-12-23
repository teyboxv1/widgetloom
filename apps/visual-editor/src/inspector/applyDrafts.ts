import { useEditor } from "../store";
import { changedUnderneath, useDrafts, type Item, type Owner } from "./drafts";
import type { DraftScope } from "./pending";

export const itemsOf = (o: Owner | undefined) => Object.values(o?.items ?? {});

/** Why a change can't go out as it is, or undefined. */
function problemOf(owner: Owner, item: Item, ready: boolean): { text: string; keep: boolean } | undefined {
  if (owner.unsure) return { text: "The file changed in a way Widgetloom didn't see. Check that this is still the right widget.", keep: ready };
  if (!ready) return undefined;
  if (!item.operation) return { text: "The source changed, and this can't be written here any more.", keep: false };
  if (changedUnderneath(owner, item.id)) return { text: "Changed in the source after you edited it.", keep: true };
  return undefined;
}

/** What is pending on [owner], and why it can't be applied right now. */
export function pendingState(owner: Owner | undefined, ready: boolean) {
  const items = itemsOf(owner);
  const problems = new Map(owner ? items.flatMap((i) => { const p = problemOf(owner, i, ready); return p ? [[i.id, p] as const] : []; }) : []);
  const operations = items.flatMap((i) => (i.operation ? [i.operation] : []));
  const why =
    problems.size > 0 ? "First decide about the changes marked in the list"
    : operations.length < items.length ? "The source is being checked"
    : undefined;
  return { items, problems, operations, why };
}

/**
 * Enter in a field of the panel (UX-008): applies the code under review as
 * shown, else everything pending on the widget as one change. Nothing pending:
 * nothing happens. What has to be reviewed first stops at its code, so the
 * next Enter applies that.
 */
export function enterApplies(scope: DraftScope): void {
  const { busy, preview, applyPreview, applyPending } = useEditor.getState();
  if (busy) return;
  if (preview) return applyPreview();
  const owner = useDrafts.getState().owners[scope.owner.key];
  const { items, why } = pendingState(owner, scope.ready);
  if (items.length === 0) return;
  if (why) return useEditor.setState({ status: { tone: "info", text: `${why}. Nothing was written.` } });
  applyPending(scope.owner.key, items);
}
