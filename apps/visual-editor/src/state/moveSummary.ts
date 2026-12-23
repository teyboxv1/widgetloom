import { create } from "zustand";

/** What a canvas move is about to do, for the inspector's Move widget card (Studio reference 02). */
export interface MoveSummary {
  widget: string;
  from: string;
  /** The parent it would land in; undefined while the pointer is over no parent that takes it. */
  to?: string;
  /** "After Title row", "Position 2 of 3"… */
  position?: string;
  /** Why nothing here takes it, when [to] is undefined. */
  note?: string;
}

export const useMoveSummary = create<{ summary?: MoveSummary; set(summary: MoveSummary | undefined): void }>((set) => ({
  summary: undefined,
  set: (summary) => set({ summary }),
}));
