import type { WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../store";
import { LayersPanel } from "./LayersPanel";
import { scrollDistance } from "./reveal";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const ROW = 30;
const HEADER = 36;
let height = 200;
let resize: () => void = () => {};

/** A Column of 40 Texts, each on its own line of code; [tree] makes every runtime id new, [added] lines are above them. */
function seed(tree = 0, added = 0) {
  const id = (i: number) => `t${tree}-${i}`;
  const rec = (runtimeId: string, widgetType: string, line: number, children: string[] = [], parentRuntimeId?: string): WidgetRecord => ({
    runtimeId, widgetType, children, parentRuntimeId, createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [], source: { file: "/w/a.dart", line, column: 1 },
  });
  const kids = Array.from({ length: 40 }, (_, i) => rec(id(i), "Text", 10 + i + added, [], `t${tree}-root`));
  const records = [rec(`t${tree}-root`, "Column", 1, kids.map((k) => k.runtimeId)), ...kids];
  return { records: Object.fromEntries(records.map((r) => [r.runtimeId, r])), rootIds: [`t${tree}-root`] };
}
const pick = (runtimeId: string | undefined) => act(() => useEditor.setState({ selection: runtimeId ? { runtimeId } : undefined }));
const box = () => screen.getByTestId("box");
/** Where the row is, from the top of the panel. */
const top = (id: string) => document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect().top;
const inView = (id: string) => top(id) >= HEADER && top(id) + ROW <= height;
const byHand = (scrollTop: number) => {
  fireEvent.wheel(box());
  box().scrollTop = scrollTop;
  fireEvent.scroll(box());
};

describe("the selected row stays in view", () => {
  beforeEach(() => {
    height = 200;
    // jsdom lays nothing out: rows of 30 px under a search box of 36 px that stays at the top.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const i = this.getAttribute("role") === "treeitem" ? screen.queryAllByRole("treeitem").indexOf(this) : -1;
      const y = i < 0 ? 0 : HEADER + i * ROW - box().scrollTop;
      return { top: y, bottom: y + (i < 0 ? height : ROW), left: 0, right: 0, width: 0, height: ROW, x: 0, y, toJSON: () => ({}) } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(HEADER);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: () => void) {
        resize = () => act(cb);
      }
      observe() {}
      disconnect() {}
    });
    useEditor.setState({ busy: false, selecting: undefined, selection: undefined, layout: undefined, ...seed() });
    render(<div data-testid="box"><LayersPanel /></div>);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("goes to the middle of what is visible, and leaves a visible row where it is", () => {
    pick("t0-20");
    expect(top("t0-20") + ROW / 2).toBe((HEADER + height) / 2);
    const before = box().scrollTop;
    pick("t0-21");
    expect(box().scrollTop).toBe(before);
  });

  it("going up, the row is not left behind the search box", () => {
    pick("t0-30");
    pick("t0-root");
    expect(inView("t0-root")).toBe(true);
    // Half behind the search box: only as far as needed.
    pick("t0-3");
    byHand(top("t0-3") + box().scrollTop - HEADER + 10);
    pick(undefined);
    pick("t0-3");
    expect(top("t0-3")).toBe(HEADER);
  });

  it("a row under a collapsed one is shown once it is there", () => {
    fireEvent.keyDown(screen.getByRole("treeitem", { name: "Column" }), { key: "ArrowLeft" });
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);
    pick("t0-35");
    expect(inView("t0-35")).toBe(true);
  });

  it("follows the widget into a new tree, and when the panel gets smaller", () => {
    pick("t0-20");
    act(() => useEditor.setState({ ...seed(1, 1), selection: undefined }));
    box().scrollTop = 0;
    pick("t1-20");
    expect(inView("t1-20")).toBe(true);
    height = 110;
    resize();
    expect(inView("t1-20")).toBe(true);
  });

  it("rows that come in above it do not push it out", () => {
    pick("t0-4");
    const { records } = useEditor.getState();
    const extra = Array.from({ length: 10 }, (_, i) => ({ ...records["t0-0"], runtimeId: `new${i}` }));
    const root = records["t0-root"];
    act(() => useEditor.setState({ records: { ...records, ...Object.fromEntries(extra.map((r) => [r.runtimeId, r])), "t0-root": { ...root, children: [...extra.map((r) => r.runtimeId), ...root.children] } } }));
    expect(inView("t0-4")).toBe(true);
  });

  it("leaves someone who scrolled away alone, until another widget is selected", () => {
    pick("t0-30");
    byHand(0);
    resize();
    expect(box().scrollTop).toBe(0);
    // The app reloads: the same widget, at a new id.
    act(() => useEditor.setState({ ...seed(1), selection: undefined }));
    pick("t1-30");
    expect(box().scrollTop).toBe(0);
    pick("t1-31");
    expect(inView("t1-31")).toBe(true);
  });

  it("selecting the same widget again after deselecting shows it", () => {
    pick("t0-30");
    byHand(0);
    pick(undefined);
    pick("t0-30");
    expect(inView("t0-30")).toBe(true);
  });

  it("folding and walking through the rows is not undone; the focused row is in view", () => {
    pick("t0-1");
    const row = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    fireEvent.keyDown(row("t0-1"), { key: "End" });
    expect(document.activeElement).toBe(row("t0-39"));
    expect(inView("t0-39")).toBe(true);
    const at = box().scrollTop;
    resize();
    expect(box().scrollTop).toBe(at);
  });
});

it("scrolls not at all, just enough, or to the middle", () => {
  const view = { top: 40, bottom: 240 };
  expect(scrollDistance({ top: 40, bottom: 70 }, view)).toBe(0);
  expect(scrollDistance({ top: 20, bottom: 50 }, view)).toBe(-20);
  expect(scrollDistance({ top: 220, bottom: 250 }, view)).toBe(10);
  expect(scrollDistance({ top: 525, bottom: 555 }, view)).toBe(400);
  expect(scrollDistance({ top: 525, bottom: 555 }, { top: 40, bottom: 0 })).toBe(0);
});
