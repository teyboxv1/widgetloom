import type { ImplementedOperation } from "@widgetloom/protocol";
import { createContext, useContext, useEffect, useRef } from "react";
import {
  changedUnderneath,
  dropChange,
  dropField,
  fieldsOf,
  noteReading,
  removeItem,
  sameValue,
  setField,
  setItem,
  suspendItem,
  useDrafts,
  type OwnerInfo,
} from "./drafts";

/** Whose drafts the sections below edit. */
export interface DraftScope {
  owner: OwnerInfo;
  /** The source has been read, so a reading that differs from a draft's base is a real change. */
  ready: boolean;
  /** Hash of the file as last read. */
  sha?: string;
}

export const DraftContext = createContext<DraftScope>({ owner: { key: "none", title: "" }, ready: false });

/**
 * The draft of one control, or the source's value while there is none.
 * [field] is the id of its pending change, or `<id>.<part>`. [liveKey]
 * identifies the source reading: when it changes under a draft, the draft
 * stays and the footer asks. A draft equal to the source is no draft; [same]
 * says when a new reading already is what was typed, if written differently.
 * Third: the source's value, to go back to. A draft with several parts is set
 * with a function of what it is now, since two fields can change it at once.
 */
export function useDraft<T>(field: string, liveKey: string, make: () => T, same?: (value: T) => boolean): [T, (next: T | ((now: T) => T)) => void, T] {
  const { owner, ready, sha } = useContext(DraftContext);
  const entry = useDrafts((s) => s.owners[owner.key]?.fields[field]);
  const live = make();
  // Someone else wrote the same value.
  const settled = !!entry && ready && entry.base !== liveKey && (sameValue(entry.value, live) || !!same?.(entry.value as T));
  useEffect(() => {
    if (!entry || !ready) return;
    if (settled) dropField(owner.key, field);
    else noteReading(owner.key, field, liveKey);
  }, [entry, ready, settled, owner.key, field, liveKey]);
  const set = (to: T | ((now: T) => T)) => {
    const stored = useDrafts.getState().owners[owner.key]?.fields[field];
    const next = typeof to === "function" ? (to as (now: T) => T)(stored ? (stored.value as T) : live) : to;
    if (sameValue(next, live)) dropField(owner.key, field);
    else setField(owner, sha, field, next, liveKey);
  };
  return [entry && !settled ? (entry.value as T) : live, set, live];
}

/**
 * Lists [operation] in the footer while the drafts of [id] differ from the
 * source. Nothing is sent until Apply or Preview.
 */
export function usePending(id: string, label: string, operation: ImplementedOperation | undefined) {
  const { owner, ready } = useContext(DraftContext);
  const key = owner.key;
  const drafted = useDrafts((s) => fieldsOf(s.owners[key], id).length > 0);
  const conflict = useDrafts((s) => changedUnderneath(s.owners[key], id));
  const current = useRef(operation);
  current.current = operation;
  const signature = JSON.stringify(operation);
  useEffect(() => {
    // The controls' own effects, just before this one, may have noted a new reading.
    const now = useDrafts.getState().owners[key];
    const conflict = changedUnderneath(now, id);
    const listed = !!now?.items[id];
    if (!drafted) removeItem(key, id);
    else if (current.current) setItem(key, { id, label, operation: current.current });
    else if (!ready) suspendItem(key, id);
    else if (conflict && listed) suspendItem(key, id);
    // Half-typed over a value that has changed since: nothing to keep.
    else if (conflict) dropChange(key, id);
    else removeItem(key, id);
  }, [key, id, label, signature, drafted, ready, conflict]);
  // The section went away; the change did not.
  useEffect(() => () => suspendItem(key, id), [key, id]);
}
