import { beforeEach, describe, expect, it, vi } from "vitest";

const stored: { value: unknown } = { value: undefined };
vi.mock("../vscode", () => ({
  send: vi.fn(),
  loadState: () => stored.value,
  saveState: (s: unknown) => (stored.value = s),
}));

async function freshStore() {
  vi.resetModules();
  return (await import("./view")).useView;
}

describe("view state", () => {
  beforeEach(() => (stored.value = undefined));

  it("clamps panel widths and persists them for the next webview load", async () => {
    const useView = await freshStore();
    useView.getState().resizePanel("left", 10_000);
    useView.getState().togglePanel("right");
    expect(useView.getState().panels.left.width).toBe(460);

    const reloaded = await freshStore();
    expect(reloaded.getState().panels).toEqual({
      left: { width: 460, collapsed: false },
      right: { width: 340, collapsed: true },
    });
  });

  it("keeps unrelated webview state and ignores malformed saved panels", async () => {
    stored.value = { other: 1, view: { panels: { left: { width: "wide" } } } };
    const useView = await freshStore();
    expect(useView.getState().panels.left).toEqual({ width: 300, collapsed: false });
    useView.getState().resizePanel("left", 100);
    expect(stored.value).toMatchObject({ other: 1, view: { panels: { left: { width: 220 } } } });
  });
});
