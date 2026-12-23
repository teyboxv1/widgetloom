import { create } from "zustand";

/**
 * Component Studio scope for a selected preview cell: "component" edits the component's own code
 * (every use changes); "preview" edits only the @Preview function behind the cell (its arguments
 * and cell properties).
 */
export type StudioScope = "component" | "preview";

export const useStudioScope = create<{ scope: StudioScope; setScope(scope: StudioScope): void }>((set) => ({
  scope: "preview",
  setScope: (scope) => set({ scope }),
}));
