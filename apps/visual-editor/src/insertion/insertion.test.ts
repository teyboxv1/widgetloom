import { insertKinds, type WidgetLayout, type WidgetRecord } from "@widgetloom/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadState, saveState } from "../vscode";
import { componentItems, insertCode, loadRecent, matches, paletteItems, rememberRecent } from "./catalog";
import { componentReason, insertReason, insertTarget, wrapReason } from "./compat";
import { previewVisuals } from "./preview";

const mem = vi.hoisted(() => ({ stored: undefined as unknown }));
vi.mock("../vscode", () => ({ send: vi.fn(), loadState: vi.fn(() => mem.stored), saveState: vi.fn((s: unknown) => (mem.stored = s)) }));

const rec = (r: Partial<WidgetRecord> & Pick<WidgetRecord, "runtimeId" | "widgetType">): WidgetRecord => ({
  children: [],
  createdByLocalProject: true,
  editable: true,
  editKind: "editable",
  supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
  ...r,
});
const map = (...rs: WidgetRecord[]) => Object.fromEntries(rs.map((r) => [r.runtimeId, r]));

const column = rec({ runtimeId: "col", widgetType: "Column", children: ["a", "b", "c"], supportedOperations: ["insertWidget", "reorderChild"] });
const a = rec({ runtimeId: "a", widgetType: "Text", parentRuntimeId: "col" });
const b = rec({ runtimeId: "b", widgetType: "Padding", parentRuntimeId: "col", children: ["x"], supportedOperations: ["wrapWidget"] });
const c = rec({ runtimeId: "c", widgetType: "Text", parentRuntimeId: "col" });
const x = rec({ runtimeId: "x", widgetType: "Text", parentRuntimeId: "b" });
const records = map(column, a, b, c, x);

describe("insert placement", () => {
  it("before and after are the selection's index and the next one; inside appends", () => {
    expect(insertTarget(b, records, "before").target).toMatchObject({ parent: column, index: 1 });
    expect(insertTarget(b, records, "after").target).toMatchObject({ parent: column, index: 2 });
    expect(insertTarget(column, records, "inside").target).toMatchObject({ parent: column, index: 3 });
  });

  it("says why a position is unavailable", () => {
    expect(insertTarget(b, records, "inside").reason).toMatch(/A Padding doesn't hold a list/);
    expect(insertTarget(x, records, "after").reason).toMatch(/The Padding around it has no list to add to\. Wrap this/);
    expect(insertTarget(column, records, "before").reason).toMatch(/outermost/);
    const custom = { ...a, editable: false, editKind: "custom" as const };
    expect(insertTarget(custom, map(column, custom, b, c), "after").reason).toMatch(/is your own widget\. Choose Edit/);
    // 6A: a shared (repeated) widget is a normal insert target; the host previews the edit first.
    const repeated = { ...a, editKind: "repeated" as const, repeatCount: 4 };
    expect(insertTarget(repeated, map(column, repeated, b, c), "after").reason).toBeUndefined();
  });

  it("mirrors the engine's template and wrapper rules", () => {
    expect(insertReason("Spacer", column)).toBeUndefined();
    expect(insertReason("Spacer", rec({ runtimeId: "s", widgetType: "Stack" }))).toMatch(/Spacer only works inside a Row, Column or Flex, not in a Stack\. Insert a SizedBox/);
    expect(insertReason("Text", column, false)).toMatch(/material\.dart/);
    expect(insertReason("Text", column, undefined)).toBeUndefined();
    expect(wrapReason("Expanded", a, records)).toBeUndefined();
    expect(wrapReason("Expanded", x, records)).toMatch(/inside a Row, Column or Flex\. Wrap this/);
    expect(wrapReason("Positioned", a, records)).toMatch(/only works directly inside a Stack\. Wrap this/);
    expect(wrapReason("Padding", x, records)).toBeUndefined();
  });
});

describe("palette catalog", () => {
  beforeEach(() => {
    mem.stored = undefined;
    vi.mocked(saveState).mockClear();
  });

  it("searches labels, code and keywords; every word must match", () => {
    const ids = (q: string) => paletteItems.filter((i) => matches(i, q)).map((i) => i.id);
    expect(ids("gap")).toEqual(expect.arrayContaining(["insert:SizedBoxHeight", "insert:SizedBoxWidth", "insert:Spacer"]));
    expect(ids("gap vertical")).toEqual(["insert:SizedBoxHeight"]);
    expect(ids("wrap stack")).toEqual(["wrap:Stack", "wrap:Positioned"]);
    expect(ids("")).toHaveLength(paletteItems.length);
  });

  it("keeps five recents, newest first, in the webview state next to other state", () => {
    mem.stored = { view: { panels: 1 } };
    for (const id of ["insert:Text", "insert:Icon", "wrap:Padding", "insert:Divider", "insert:Spacer", "wrap:Row", "insert:Text"]) rememberRecent(id);
    expect(loadRecent()).toEqual(["insert:Text", "wrap:Row", "insert:Spacer", "insert:Divider", "wrap:Padding"]);
    expect((loadState() as { view: unknown }).view).toEqual({ panels: 1 });
    mem.stored = { palette: { recent: ["insert:Nope", 3, "wrap:Center"] } };
    expect(loadRecent()).toEqual(["wrap:Center"]);
  });
});

describe("canvas preview", () => {
  const layout = (x: number, y: number, w: number, h: number): WidgetLayout => ({ box: [x, y, w, h], visible: [x, y, w, h] }) as WidgetLayout;
  const rects = { col: layout(0, 0, 100, 300), a: layout(0, 0, 100, 40), b: layout(0, 50, 100, 40), c: layout(0, 100, 100, 40), x: layout(10, 60, 80, 20) };

  it("draws the line midway between the source neighbours of the gap, across the parent", () => {
    const v = previewVisuals({ kind: "insert", parentId: "col", index: 2, label: "Text" }, records, rects, 1);
    expect(v.line).toEqual({ x: 0, y: 94, w: 100, h: 2 });
    expect(v.label).toBe("Text · position 3 of 4");
    expect(previewVisuals({ kind: "insert", parentId: "col", index: 3, label: "Text" }, records, rects, 1).line?.y).toBe(139);
  });

  it("follows a right-to-left Row", () => {
    const row = rec({ runtimeId: "row", widgetType: "Row", children: ["p", "q"] });
    const rtl = { row: layout(0, 0, 200, 40), p: layout(120, 0, 80, 40), q: layout(0, 0, 80, 40) };
    // Index 0 is before p, which is on the right in RTL.
    expect(previewVisuals({ kind: "insert", parentId: "row", index: 0, label: "Icon" }, map(row), rtl, 1).line?.x).toBe(199);
  });

  it("outlines a Stack (no order on screen) and the wrapper to be", () => {
    const stack = rec({ runtimeId: "st", widgetType: "Stack", children: ["p"] });
    const v = previewVisuals({ kind: "insert", parentId: "st", index: 1, label: "Text" }, map(stack), { st: layout(5, 5, 50, 50) }, 1);
    expect(v.outline).toEqual({ x: 5, y: 5, w: 50, h: 50 });
    expect(v.label).toMatch(/in front/);
    const w = previewVisuals({ kind: "wrap", id: "a", wrapper: "Padding" }, records, rects, 2);
    expect(w.outline).toEqual({ x: -1.5, y: -1.5, w: 103, h: 43 });
    expect(w.label).toBe("Wrap with Padding");
    expect(previewVisuals({ kind: "wrap", id: "missing", wrapper: "Center" }, records, rects, 1)).toEqual({});
  });
});

describe("standard components and project components (S6)", () => {
  const row = rec({ runtimeId: "row", widgetType: "Row", supportedOperations: ["insertWidget"] });
  const flex = rec({ runtimeId: "flex", widgetType: "Flex", supportedOperations: ["insertWidget"] });
  const scaffold = rec({ runtimeId: "sc", widgetType: "Scaffold", supportedOperations: ["insertWidget"] });

  it("every template has a label, an icon and the code the engine writes", () => {
    for (const kind of insertKinds) {
      const item = paletteItems.find((i) => i.kind === "insert" && i.template === kind);
      expect(item?.icon, kind).toBeTruthy();
      expect(insertCode[kind], kind).toMatch(new RegExp(kind === "Radio" ? "RadioGroup" : kind === "TabBar" ? "DefaultTabController" : kind === "SizedBoxHeight" || kind === "SizedBoxWidth" ? "SizedBox" : kind));
    }
    // Templates with callbacks are never const; the ones without are.
    expect(insertCode.Switch).toMatch(/^Switch\(value: false, onChanged: \(value\) \{\}\)$/);
    expect(insertCode.Chip.startsWith("const ")).toBe(true);
    expect(insertCode.FilledButton.startsWith("const ")).toBe(false);
  });

  it("search finds them by the reference's names", () => {
    const find = (q: string) => paletteItems.filter((i) => matches(i, q)).map((i) => i.id);
    expect(find("accordion")).toContain("insert:ExpansionTile");
    expect(find("tab item")).toContain("insert:TabBar");
    expect(find("bottom nav")).toContain("insert:NavigationBar");
    expect(find("toggle")).toContain("insert:Switch");
    expect(find("radio group")).toEqual(["insert:Radio"]);
  });

  it("FAB and NavigationBar only into a Scaffold, which takes nothing else", () => {
    expect(insertReason("FloatingActionButton", column)).toMatch(/Select the Scaffold and insert it there/);
    expect(insertReason("NavigationBar", column)).toMatch(/Select the Scaffold and insert it there/);
    expect(insertReason("FloatingActionButton", scaffold)).toBeUndefined();
    expect(insertReason("NavigationBar", scaffold)).toBeUndefined();
    expect(insertReason("Text", scaffold)).toMatch(/Select a Column or another widget inside it/);
    expect(insertReason("FilledButton", scaffold)).toMatch(/Select a Column or another widget inside it/);
  });

  it("width-hungry templates: Expanded in a Row (allowed), refused in a Flex; tabs refused in a Row", () => {
    expect(insertReason("TextField", row)).toBeUndefined();
    expect(insertReason("ListTile", row)).toBeUndefined();
    expect(insertReason("TabBar", row)).toMatch(/full width/);
    expect(insertReason("TextField", flex)).toMatch(/needs a set width/);
    expect(insertReason("TabBar", column)).toBeUndefined();
    expect(insertReason("Switch", flex)).toBeUndefined();
  });

  it("standard templates need the material import too", () => {
    expect(insertReason("Card", column, false)).toMatch(/material\.dart/);
  });

  it("components: the engine's reason, or a Scaffold refusal", () => {
    const ok = { className: "SectionHeader", libraryUri: "package:a/x.dart", file: "/w/lib/x.dart", line: 3, superclass: "StatelessWidget", snippet: "const SectionHeader(title: '')" };
    expect(componentReason(ok, column)).toBeUndefined();
    expect(componentReason(ok, scaffold)).toMatch(/Select a Column or another widget inside it/);
    expect(componentReason({ ...ok, snippet: undefined, reason: "needs a Drink" }, column)).toBe("needs a Drink");
    const [item] = componentItems([ok]);
    expect(item).toMatchObject({ id: "component:package:a/x.dart#SectionHeader", label: "SectionHeader", detail: "x.dart:3", group: "Project", code: ok.snippet });
    expect(matches(item, "section")).toBe(true);
    expect(matches(item, "component")).toBe(true);
  });

  it("recents keep project component ids", () => {
    mem.stored = undefined;
    rememberRecent("component:package:a/x.dart#SectionHeader");
    expect(loadRecent()).toEqual(["component:package:a/x.dart#SectionHeader"]);
  });
});
