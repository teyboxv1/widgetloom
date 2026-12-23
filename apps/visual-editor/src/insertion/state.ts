import type { WrapKind } from "@widgetloom/protocol";
import { create } from "zustand";
import type { InsertPosition } from "./compat";

/** What the canvas shows for the palette option under the pointer or keyboard. Nothing here is sent. */
export type InsertPreview =
  | { kind: "insert"; parentId: string; index: number; label: string }
  | { kind: "wrap"; id: string; wrapper: WrapKind };

/** Screen box the palette opens beside (the selection on the canvas), so the preview stays visible. */
export interface Anchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface PaletteState {
  /** [choose]: a palette item id to make the active option (the sidebar's Standard list). */
  open?: { runtimeId: string; anchor: Anchor; position?: InsertPosition; query?: string; choose?: string };
  preview?: InsertPreview;
  /** Element to give focus back to when the palette closes. */
  returnFocus?: HTMLElement | null;
  show(runtimeId: string, anchor: Anchor, position?: InsertPosition, query?: string, choose?: string): void;
  close(): void;
  setPreview(preview: InsertPreview | undefined): void;
}

const same = (a?: InsertPreview, b?: InsertPreview) => JSON.stringify(a) === JSON.stringify(b);

export const usePalette = create<PaletteState>((set, get) => ({
  show: (runtimeId, anchor, position, query, choose) =>
    set({ open: { runtimeId, anchor, position, query, choose }, preview: undefined, returnFocus: document.activeElement as HTMLElement | null }),
  close: () => {
    const back = get().returnFocus;
    set({ open: undefined, preview: undefined, returnFocus: undefined });
    back?.focus?.({ preventScroll: true });
  },
  setPreview: (preview) => set((s) => (same(s.preview, preview) ? s : { preview })),
}));
