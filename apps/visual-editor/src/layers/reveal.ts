import type { WidgetRecord } from "@widgetloom/protocol";
import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";

interface Span {
  top: number;
  bottom: number;
}

/**
 * How far to scroll so that [row] is seen inside [view]: not at all when it is
 * already, just enough when a part of it is, else to the middle.
 */
export function scrollDistance(row: Span, view: Span): number {
  if (view.bottom <= view.top) return 0;
  if (row.top >= view.top - 0.5 && row.bottom <= view.bottom + 0.5) return 0;
  if (row.bottom > view.top && row.top < view.top) return row.top - view.top;
  if (row.top < view.bottom && row.bottom > view.bottom) return row.bottom - view.bottom;
  return (row.top + row.bottom) / 2 - (view.top + view.bottom) / 2;
}

/** The same widget in the next tree, where every runtime id is new. */
const placeOf = (r: WidgetRecord) => `${r.widgetType}|${r.source?.file}:${r.source?.line}:${r.source?.column}|${r.repeatIndex ?? 0}`;

/**
 * Keeps the selected row in view.
 *
 * A row could be out of sight in three ways: the browser scrolls to the nearest
 * edge, which at the top is behind the search box that stays there; a row under
 * a collapsed one does not exist yet when the selection changes; and a new tree
 * or a smaller panel moves the rows after that. So the part of the list between
 * the search box and the note at the bottom is what counts, and the row is
 * looked for again when the rows or the size of the panel change.
 *
 * Someone who scrolls the list away from the selected row, folds rows, searches
 * or walks through them is left alone until another widget is selected.
 */
export function useReveal({ rowEls, records, selectedId, rows, searching }: {
  rowEls: MutableRefObject<Map<string, HTMLDivElement>>;
  records: Record<string, WidgetRecord>;
  selectedId: string | undefined;
  rows: readonly unknown[];
  searching: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLParagraphElement>(null);
  /** Whether the list follows the selected row. */
  const follow = useRef(true);
  /** The last scrolling was done by hand. */
  const byHand = useRef(false);
  const last = useRef<{ id?: string; place?: string; records?: unknown }>({});
  const selected = useRef(selectedId);
  selected.current = selectedId;

  /** The panel's parent is what scrolls. */
  const scroller = () => root.current?.parentElement ?? undefined;
  const distance = (id: string | undefined): number | undefined => {
    const box = scroller();
    const el = id ? rowEls.current.get(id) : undefined;
    if (!box || !el) return undefined;
    const top = box.getBoundingClientRect().top + box.clientTop;
    // The note has a place of its own only while it says something.
    const note = footer.current?.textContent ? footer.current.offsetHeight : 0;
    return scrollDistance(el.getBoundingClientRect(), { top: top + (header.current?.offsetHeight ?? 0), bottom: top + box.clientHeight - note });
  };
  const show = (id: string | undefined) => {
    const by = distance(id);
    if (!by) return;
    byHand.current = false;
    scroller()!.scrollTop += by;
  };

  useLayoutEffect(() => {
    const was = last.current;
    const record = selectedId ? records[selectedId] : undefined;
    let picked = false;
    if (record) {
      const place = placeOf(record);
      // The same widget at a new id in a new tree is not a new selection.
      picked = selectedId !== was.id && (place !== was.place || was.records === records);
      if (picked) follow.current = true;
      last.current = { id: selectedId, place, records };
    } else if (was.records === records) {
      // Deselected. In a new tree, the host has yet to say which widget it is now.
      last.current = {};
    }
    if (follow.current && (picked || !searching)) show(selectedId);
  }, [selectedId, records, rows, searching]);

  const drawn = rows.length > 0;
  useEffect(() => {
    const box = scroller();
    if (!box) return;
    const hand = () => {
      byHand.current = true;
    };
    // A press on the box itself is on its scroll bar.
    const press = (e: Event) => {
      if (e.target === box) hand();
    };
    const scrolled = () => {
      if (byHand.current) follow.current = distance(selected.current) === 0;
    };
    box.addEventListener("wheel", hand, { passive: true });
    box.addEventListener("touchmove", hand, { passive: true });
    box.addEventListener("pointerdown", press);
    box.addEventListener("scroll", scrolled);
    const resized =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            if (follow.current) show(selected.current);
          });
    resized?.observe(box);
    return () => {
      box.removeEventListener("wheel", hand);
      box.removeEventListener("touchmove", hand);
      box.removeEventListener("pointerdown", press);
      box.removeEventListener("scroll", scrolled);
      resized?.disconnect();
    };
  }, [drawn]);

  return {
    root,
    header,
    footer,
    show,
    /** The list was folded or walked by hand: the selected row is not pulled back into view. */
    userMoved: () => {
      follow.current = false;
    },
  };
}
