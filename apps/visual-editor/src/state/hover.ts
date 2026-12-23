import { create } from "zustand";

/** The widget under the pointer, on the canvas or in the layers panel; each highlights it in the other. */
export const useHover = create<{ id?: string; source?: "canvas" | "layers"; set(id: string | undefined, source: "canvas" | "layers"): void }>(
  (set) => ({
    set: (id, source) => set((s) => (s.id === id && s.source === source ? s : { id, source })),
  }),
);
