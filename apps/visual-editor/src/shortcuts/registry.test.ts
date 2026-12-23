import { describe, expect, it } from "vitest";
import { matches, searchShortcuts, shortcuts } from "./registry";

const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

describe("shortcut registry", () => {
  it("matches tool, zoom and panel keys from one table", () => {
    expect(matches("tool.select", key({ code: "KeyV", key: "v" }))).toBe(true);
    expect(matches("tool.select", key({ code: "KeyV", key: "V", shiftKey: true }))).toBe(false);
    expect(matches("tool.interact", key({ code: "KeyV", key: "V", shiftKey: true }))).toBe(true);
    expect(matches("view.fit", key({ code: "KeyF", key: "f" }))).toBe(true);
    expect(matches("view.selection", key({ code: "KeyF", key: "F", shiftKey: true }))).toBe(true);
    expect(matches("view.selection", key({ code: "Digit2", key: "@", shiftKey: true }))).toBe(true);
    expect(matches("view.fit", key({ code: "KeyF", key: "f", ctrlKey: true }))).toBe(false);
    expect(matches("view.sidebar", key({ code: "Digit1", key: "1", altKey: true }))).toBe(true);
    expect(matches("edit.insert", key({ key: "/" }))).toBe(true);
  });

  it("ids are unique and search covers keys and labels", () => {
    expect(new Set(shortcuts.map((s) => s.id)).size).toBe(shortcuts.length);
    expect(searchShortcuts("shift+f").map((s) => s.id).sort()).toEqual(["edit.menu", "view.selection"]);
    expect(searchShortcuts("undo").map((s) => s.id)).toEqual(["edit.undo"]);
  });
});
