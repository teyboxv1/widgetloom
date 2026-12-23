import { usedIn, type WidgetRecord } from "@widgetloom/protocol";
import { useMemo, useRef } from "react";
import { isClippedAway, isUnpainted } from "../geometry";
import { instancesOf } from "../sidebar/model";
import { useEditor } from "../store";
import { impactedWidgets } from "../theme/tokenFocus";

/*
 * How often a component or colour is used (UX-023). There is one count, the
 * project index: places in the code of lib/ that use it, without previews.
 * What is on the screen is a different thing and is always named as such.
 */

export interface Instances {
  /** In the running tree, hidden tabs and covered routes included: what a click can select. */
  total: number;
  /** Of those, the ones the app is showing right now. */
  shown: number;
}

type Showing = (id: string) => boolean;

/** Whether the app shows a widget right now. Undefined while a new tree has no places yet. */
function useShowing(): Showing | undefined {
  const records = useEditor((s) => s.records);
  const rects = useEditor((s) => s.layout?.rects);
  return useMemo(() => {
    const ids = Object.keys(records);
    if (rects && ids.length > 0 && !ids.some((id) => rects[id])) return undefined;
    return (id) => !isUnpainted(records, rects, id) && !(rects?.[id] && isClippedAway(rects[id]));
  }, [records, rects]);
}

/** How many widgets come from each class name. */
export function useInstances(): (name: string) => Instances {
  const records = useEditor((s) => s.records);
  const rootIds = useEditor((s) => s.rootIds);
  const showing = useShowing();
  const last = useRef<(name: string) => Instances>(undefined);
  const count = useMemo(() => {
    // Keep the last answer meanwhile, so hidden screens don't flash as shown.
    if (!showing) return undefined;
    const cache = new Map<string, Instances>();
    return (name: string) => {
      let n = cache.get(name);
      if (!n) {
        const all = instancesOf(records, rootIds, name);
        cache.set(name, (n = { total: all.length, shown: all.filter((r) => showing(r.runtimeId)).length }));
      }
      return n;
    };
  }, [records, rootIds, showing]);
  if (count) last.current = count;
  return last.current ?? (() => ({ total: 0, shown: 0 }));
}

/** "Used in 3 places · 4 on this screen" for the component [name]; undefined for one that is not the project's. */
export function useComponentUses(name: string): string | undefined {
  const uses = useEditor((s) => s.projectSymbols?.components.find((c) => c.name === name)?.uses);
  // The previews are no screen of the app.
  const previews = useEditor((s) => s.components.open);
  const instances = useInstances();
  return uses === undefined ? undefined : usedIn(uses, previews ? 0 : instances(name).shown);
}

/** The same for the project colour [name]. */
export function useColorUses(name: string): string | undefined {
  const color = useEditor((s) => s.projectSymbols?.colors.find((c) => c.name === name));
  const records = useEditor((s) => s.records);
  const previews = useEditor((s) => s.components.open);
  const showing = useShowing();
  return useMemo(() => {
    if (!color) return undefined;
    const ids = previews ? [] : [...impactedWidgets(records, color.sites)].filter((id) => showing?.(id));
    return usedIn(color.uses, ids.length);
  }, [color, records, previews, showing]);
}

/** Widgets built by one place in the code. An edit there changes all of them. */
export const copiesText = (r: Pick<WidgetRecord, "repeatCount">) => `${r.repeatCount ?? "several"} copies`;
