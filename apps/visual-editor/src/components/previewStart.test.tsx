/** UX-024 and UX-036: what the Component Studio shows while the previews are prepared, and a cell that overflows. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CellsLayer } from "../canvas/CellsLayer";
import { useEditor } from "../store";
import { send } from "../vscode";
import { Canvas } from "./Canvas";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const state = { open: true, cells: [], groups: [], surface: { w: 0, h: 0 } };

it("says what is going on with a running clock, keeps the log behind Details, and can be cancelled", () => {
  vi.useFakeTimers();
  useEditor.setState({ components: { ...state, status: "starting", elapsedMs: 58_000, detail: "Building the previews…", log: ["Creating scaffolding at C:/Users/x/Temp/y"] } as never });
  render(<Canvas />);
  expect(screen.getByRole("status").textContent).toBe("Preparing previews. The first time takes about a minute.");
  expect(screen.getByText("58 s")).toBeTruthy();
  act(() => void vi.advanceTimersByTime(4000));
  expect(screen.getByText("1 min 2 s")).toBeTruthy();
  const log = screen.getByText(/C:\/Users/).closest("details")!;
  expect(log.open).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(send).toHaveBeenLastCalledWith({ kind: "command", command: "cancelComponentCanvas" });
});

it("says why it failed and offers to try again", () => {
  useEditor.setState({ components: { ...state, status: "error", detail: "The packages could not be downloaded.", log: ["exit 69"] } as never });
  render(<Canvas />);
  expect(screen.getByRole("alert").textContent).toBe("The packages could not be downloaded.");
  expect(screen.getByText("Details")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(send).toHaveBeenLastCalledWith({ kind: "command", command: "openComponentCanvas" });
});

it("only the cell that overflows says so", () => {
  const cell = { rootId: "r", group: "G", rect: [0, 40, 100, 50] };
  render(<CellsLayer scale={1} state={{ ...state, status: "ready", cells: [{ ...cell, id: "a", name: "Long", overflow: "12" }, { ...cell, id: "b", name: "Short" }] } as never} />);
  expect(screen.getAllByText(/Overflows/).map((e) => e.textContent)).toEqual(["Overflows by 12 px"]);
  expect(screen.getByText(/Overflows/).closest("[data-cell]")!.getAttribute("data-cell")).toBe("a");
});
