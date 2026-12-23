import { useMemo, useRef } from "react";
import { isUnpainted, paintedScreen } from "../geometry";
import { useEditor } from "../store";

type EditorState = Pick<ReturnType<typeof useEditor.getState>, "records" | "layout" | "projectSymbols">;

/**
 * Why [id] can't be edited from the canvas or the keyboard: it is on a screen
 * the app is not showing, so the change would not be seen. Undefined when it
 * is painted, scrolled out of view, or not laid out yet.
 */
export function notShowingReason({ records, layout, projectSymbols }: EditorState, id: string | undefined): string | undefined {
  if (!id || !isUnpainted(records, layout?.rects, id)) return undefined;
  const screens = new Set(projectSymbols?.screens.map((s) => s.name));
  // Only a screen that is itself hidden: a widget can also be hidden inside the screen that is showing.
  for (let cur = records[id]; cur; cur = records[cur.parentRuntimeId ?? ""]) {
    if (!screens.has(cur.widgetType) || !isUnpainted(records, layout?.rects, cur.runtimeId)) continue;
    return cur.runtimeId === id
      ? `${cur.widgetType} is not showing. Open it in the app to edit it here.`
      : `This is on ${cur.widgetType}, which is not showing. Open it in the app to edit it here.`;
  }
  return `This ${records[id]?.widgetType ?? "widget"} is not showing in the app right now. Show it in the app to edit it here.`;
}

/** Says why and returns true when a canvas or keyboard edit of [id] must not run. */
export function refuseNotShowing(id: string | undefined): boolean {
  const text = notShowingReason(useEditor.getState(), id);
  if (text) useEditor.setState({ status: { tone: "info", text } });
  return !!text;
}

/**
 * The screen the app is showing, whatever is selected. Undefined before the
 * index arrives. Between a new tree and its rects the last name stays, so the
 * title doesn't blink on every refresh.
 */
export function useShowingScreen(): string | undefined {
  const records = useEditor((s) => s.records);
  const rects = useEditor((s) => s.layout?.rects);
  const screens = useEditor((s) => s.projectSymbols?.screens);
  const last = useRef<string>(undefined);
  const name = useMemo(() => {
    if (!screens?.length) return { known: true };
    const ids = Object.keys(records);
    if (ids.length > 0 && !ids.some((id) => rects?.[id])) return { known: false };
    return { known: true, screen: paintedScreen(records, rects ?? {}, new Set(screens.map((s) => s.name))) };
  }, [records, rects, screens]);
  if (name.known) last.current = name.screen;
  return last.current;
}
