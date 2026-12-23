import { useRef } from "react";
import { useEditor } from "../store";
import { labelsOf, type Labels } from "./labels";

const same = (a: Labels, b: Labels) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

/** The labels now. The same object as long as no words change: the layout itself comes with every frame. */
export function useLabels(): Labels {
  const last = useRef<{ records?: unknown; rects?: unknown; labels: Labels }>({ labels: {} });
  return useEditor((s) => {
    const rects = s.layout?.rects;
    const was = last.current;
    if (was.records === s.records && was.rects === rects) return was.labels;
    const labels = labelsOf(s.records, rects);
    last.current = { records: s.records, rects, labels: same(labels, was.labels) ? was.labels : labels };
    return last.current.labels;
  });
}
