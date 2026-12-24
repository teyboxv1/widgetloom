import type { HostToWebview, ImplementedOperation, SourcePosition, WidgetRecord } from "@widgetloom/protocol";
import { create } from "zustand";

/**
 * Values typed in the inspector that are not written yet, kept per widget.
 *
 * They live here, not in the sections, because a section unmounts whenever
 * the selection, the screen or the app's tree changes (every hot reload), and
 * a draft must outlive all three. A widget is known by its constructor call:
 * runtime ids change on every reload, and the host says where the call went
 * when the file changes (`sourceMoved`).
 */

/** One control's draft. `size-width` and `size-width.mode` belong to the pending change `size-width`. */
interface Field {
  value: unknown;
  /** The source reading it was typed over; null: take the next reading as it is ("Keep mine"). */
  base: string | null;
  /** The latest source reading. Different from [base]: the source changed underneath. */
  live?: string;
}

/** A change the footer lists. Without [operation] it can't be written right now. */
export interface Item {
  id: string;
  label: string;
  operation?: ImplementedOperation;
}

export interface OwnerInfo {
  key: string;
  title: string;
  anchor?: { file: string; widgetType: string } & SourcePosition;
}

export interface Owner extends OwnerInfo {
  /** Hash of the file these drafts were last matched against. */
  sha?: string;
  /** The file changed without the editor being told how: the drafts may be about other code now. */
  unsure?: boolean;
  /** The widget's code was removed or rewritten. */
  lost?: boolean;
  fields: Record<string, Field>;
  items: Record<string, Item>;
}

interface DraftState {
  owners: Record<string, Owner>;
  /** What was last sent to be written: cleared from the drafts when the host confirms it. */
  request?: { owner: string; ids: string[]; values: Record<string, string> };
  refused?: { owner: string; id: string; message: string };
}

export const useDrafts = create<DraftState>(() => ({ owners: {} }));

const json = (v: unknown) => JSON.stringify(v) ?? "";
export const sameValue = (a: unknown, b: unknown) => json(a) === json(b);
const isEmpty = (o: Owner) => Object.keys(o.fields).length === 0 && Object.keys(o.items).length === 0;
const belongs = (field: string, id: string) => field === id || field.startsWith(`${id}.`);
export const fieldsOf = (owner: Owner | undefined, id: string) => Object.entries(owner?.fields ?? {}).filter(([f]) => belongs(f, id));
const isConflict = (f: Field) => f.base !== null && f.live !== undefined && f.base !== f.live;
/** The source value behind the change [id] is not the one it was typed over. */
export const changedUnderneath = (owner: Owner | undefined, id: string) => fieldsOf(owner, id).some(([, f]) => isConflict(f));

const anchorKey = (a: NonNullable<OwnerInfo["anchor"]>) => `${a.file}|${a.line}|${a.column}|${a.widgetType}`;

/** Copies on screen of one constructor call share their drafts: they are the same code. */
export function widgetOwner(r: WidgetRecord): OwnerInfo {
  if (!r.source) return { key: `id:${r.runtimeId}`, title: r.widgetType };
  const anchor = { file: r.source.file, line: r.source.line, column: r.source.column, widgetType: r.widgetType };
  return { key: anchorKey(anchor), title: r.widgetType, anchor };
}

const update = (key: string, change: (o: Owner) => Owner) =>
  useDrafts.setState((s) => {
    const owner = s.owners[key];
    if (!owner) return s;
    const next = change(owner);
    return next === owner ? s : { owners: { ...s.owners, [key]: next } };
  });

const without = <T,>(all: Record<string, T>, drop: (key: string) => boolean) => Object.fromEntries(Object.entries(all).filter(([k]) => !drop(k)));

export function setField(info: OwnerInfo, sha: string | undefined, field: string, value: unknown, base: string): void {
  useDrafts.setState((s) => {
    const kept = s.owners[info.key];
    // Nothing left from earlier: what was true of the file then says nothing about this draft.
    const owner = kept && !isEmpty(kept) ? kept : { ...info, sha, fields: {}, items: {} };
    const old = owner.fields[field];
    // Typing again doesn't answer a "changed in the source" question: the old base stays.
    const next: Field = old ? { ...old, value } : { value, base };
    const refused = s.refused?.owner === info.key && belongs(field, s.refused.id) ? undefined : s.refused;
    return { owners: { ...s.owners, [info.key]: { ...owner, fields: { ...owner.fields, [field]: next } } }, refused };
  });
}

export const dropField = (key: string, field: string) =>
  update(key, (o) => (o.fields[field] ? { ...o, fields: without(o.fields, (f) => f === field) } : o));

export const noteReading = (key: string, field: string, live: string) =>
  update(key, (o) => {
    const f = o.fields[field];
    if (!f || (f.live === live && f.base !== null)) return o;
    return { ...o, fields: { ...o.fields, [field]: { ...f, live, base: f.base ?? live } } };
  });

export const setItem = (key: string, item: Item) =>
  update(key, (o) => (sameValue(o.items[item.id], item) ? o : { ...o, items: { ...o.items, [item.id]: item } }));

/** The change is still wanted, but nothing can write it now (its section is gone, or the source is being read). */
export const suspendItem = (key: string, id: string) =>
  update(key, (o) => (o.items[id]?.operation ? { ...o, items: { ...o.items, [id]: { id, label: o.items[id].label } } } : o));

export const removeItem = (key: string, id: string) =>
  update(key, (o) => (o.items[id] ? { ...o, items: without(o.items, (i) => i === id) } : o));

/** Drops the change [id] and what was typed for it. */
export function dropChange(key: string, id: string): void {
  update(key, (o) => ({ ...o, items: without(o.items, (i) => i === id), fields: without(o.fields, (f) => belongs(f, id)) }));
  useDrafts.setState((s) => (s.refused?.owner === key && s.refused.id === id ? { refused: undefined } : s));
}

export const discard = (key: string) =>
  useDrafts.setState((s) => ({ owners: without(s.owners, (k) => k === key), refused: s.refused?.owner === key ? undefined : s.refused }));

/** The user has seen that the source changed and wants the draft anyway. */
export const keepMine = (key: string, id: string) =>
  update(key, (o) => ({
    ...o,
    fields: Object.fromEntries(Object.entries(o.fields).map(([f, v]) => [f, belongs(f, id) ? { value: v.value, base: null } : v])),
  }));

/** Accepts the file as it is now for every draft of the widget. */
export const trustFile = (key: string, sha: string | undefined) => update(key, (o) => ({ ...o, unsure: undefined, sha }));

/** The file these drafts are about was just read, with this hash. */
export const matchFile = (key: string, sha: string) =>
  update(key, (o) => {
    if (o.sha === sha || o.unsure) return o;
    return o.sha === undefined || Object.keys(o.items).length === 0 ? { ...o, sha } : { ...o, unsure: true };
  });

export function beginRequest(owner: string, ids: string[]): void {
  useDrafts.setState((s) => ({
    refused: undefined,
    request: { owner, ids, values: Object.fromEntries(ids.flatMap((id) => fieldsOf(s.owners[owner], id).map(([f, v]) => [f, json(v.value)]))) },
  }));
}

/** Something else is being written, or the preview was dismissed: the next outcome is not about the drafts. */
export const cancelRequest = () => useDrafts.setState((s) => (s.request || s.refused ? { request: undefined, refused: undefined } : s));

/** The code under review was discarded: so are the changes it was made of. */
export function dropRequested(): void {
  const { request } = useDrafts.getState();
  cancelRequest();
  request?.ids.forEach((id) => dropChange(request.owner, id));
}

/** Whether what was sent is still what the fields say. */
export function requestIsCurrent(): boolean {
  const { request, owners } = useDrafts.getState();
  if (!request) return true;
  const now = request.ids.flatMap((id) => fieldsOf(owners[request.owner], id));
  return now.length === Object.keys(request.values).length && now.every(([f, v]) => request.values[f] === json(v.value));
}

/** Everything typed, to notice when a value changes. Not where it belongs: that changes when code moves. */
export const typedValues = (s: Pick<DraftState, "owners">) => json(Object.values(s.owners).map((o) => Object.entries(o.fields).map(([f, v]) => [f, v.value])));

/** Follows the host's messages that decide what happens to drafts. */
export function receiveDrafts(message: HostToWebview): void {
  switch (message.kind) {
    case "error":
      return useDrafts.setState({ request: undefined });
    case "preview":
    case "applied": {
      const { request } = useDrafts.getState();
      if (!request || (message.kind === "applied" && message.action !== "apply")) return;
      if (!message.result.ok) {
        const id = request.ids[message.refused?.index ?? 0];
        // Every draft stays; the one that stopped the batch says why.
        return useDrafts.setState({ request: undefined, refused: { owner: request.owner, id, message: message.refused?.message ?? message.result.error.message } });
      }
      // A review that would write nothing is over at once.
      if (message.kind === "preview" && message.result.edits.length > 0) return;
      useDrafts.setState({ request: undefined });
      return update(request.owner, (o) => {
        const fields: Record<string, Field> = {};
        for (const [f, v] of Object.entries(o.fields)) {
          if (!request.ids.some((id) => belongs(f, id))) fields[f] = v;
          // Typed again while it was being written: still a draft, over the value just written.
          else if (request.values[f] !== json(v.value)) fields[f] = { value: v.value, base: null };
        }
        return { ...o, fields, items: without(o.items, (id) => request.ids.includes(id) && !Object.keys(fields).some((f) => belongs(f, id))) };
      });
    }
    case "sourceMoved": {
      const moves = new Map(message.moves.map((m) => [`${m.from.line}:${m.from.column}`, m]));
      useDrafts.setState((s) => {
        const renamed = new Map<string, string>();
        const owners: Record<string, Owner> = {};
        for (const [key, owner] of Object.entries(s.owners)) {
          // Applied or dropped before: it must not follow the code, or take the place of a real draft.
          if (isEmpty(owner)) continue;
          const { anchor } = owner;
          if (!anchor || owner.lost || anchor.file !== message.file) {
            owners[key] = owner;
            continue;
          }
          const move = moves.get(`${anchor.line}:${anchor.column}`);
          const unsure = owner.unsure || (owner.sha !== undefined && owner.sha !== message.beforeSha256) || undefined;
          const next: Owner = { ...owner, unsure, sha: message.afterSha256 };
          if (move && !move.to) {
            if (Object.keys(owner.items).length === 0) continue;
            next.lost = true;
            next.key = `lost:${message.afterSha256}:${key}`;
          } else if (move?.to) {
            next.anchor = { ...anchor, ...move.to };
            next.key = anchorKey(next.anchor);
          }
          renamed.set(key, next.key);
          owners[next.key] = next;
        }
        const at = (key: string) => renamed.get(key) ?? key;
        return {
          owners,
          request: s.request && { ...s.request, owner: at(s.request.owner) },
          refused: s.refused && { ...s.refused, owner: at(s.refused.owner) },
        };
      });
      return;
    }
  }
}
