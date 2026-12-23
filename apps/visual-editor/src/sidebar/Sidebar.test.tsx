import type { ProjectSymbols, WidgetRecord } from "@widgetloom/protocol";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paletteItems } from "../insertion/catalog";
import { usePalette } from "../insertion/state";
import { useView } from "../state/view";
import { useEditor } from "../store";
import { send } from "../vscode";
import { componentCanvas, instancesOf, matchesQuery, useSidebar } from "./model";
import { Sidebar } from "./Sidebar";
import { useTokenFocus } from "../theme/tokenFocus";

vi.mock("../vscode", () => ({ send: vi.fn(), loadState: () => undefined, saveState: () => {} }));

const rec = (runtimeId: string, widgetType: string, children: string[] = [], parentRuntimeId?: string, local = true): WidgetRecord => ({
  runtimeId,
  widgetType,
  children,
  parentRuntimeId,
  createdByLocalProject: local,
  editable: true,
  editKind: "custom",
  supportedOperations: [],
  source: { file: "/w/lib/main.dart", line: 1, column: 1 },
});

const symbols: ProjectSymbols = {
  packageName: "brew_app",
  components: [
    { id: "component:lib/main.dart#BrewApp", name: "BrewApp", kind: "stateful", relPath: "lib/main.dart", line: 13, column: 7, uses: 1 },
    { id: "component:lib/widgets/drink_card.dart#DrinkCard", name: "DrinkCard", kind: "stateless", relPath: "lib/widgets/drink_card.dart", line: 7, column: 7, uses: 1 },
    { id: "component:lib/screens/home_screen.dart#HomeScreen", name: "HomeScreen", kind: "stateful", relPath: "lib/screens/home_screen.dart", line: 7, column: 7, uses: 1 },
  ],
  screens: [
    { id: "component:lib/screens/detail_screen.dart#DetailScreen", name: "DetailScreen", relPath: "lib/screens/detail_screen.dart", line: 6, column: 7, reasons: ["scaffold", "route"] },
    { id: "component:lib/screens/home_screen.dart#HomeScreen", name: "HomeScreen", relPath: "lib/screens/home_screen.dart", line: 7, column: 7, reasons: ["tab"] },
  ],
  colors: [
    { id: "color:lib/theme.dart#BrewColors.espresso", name: "BrewColors.espresso", owner: "BrewColors", field: "espresso", relPath: "lib/theme.dart", line: 6, column: 16, value: "#FF3E2723", source: "Color(0xFF3E2723)", uses: 1 },
    { id: "color:lib/theme.dart#BrewColors.caramel", name: "BrewColors.caramel", owner: "BrewColors", field: "caramel", relPath: "lib/theme.dart", line: 8, column: 16, value: "#FFC67C4E", source: "Color(0xFFC67C4E)", uses: 3 },
  ],
  colorSchemeRoles: [{ role: "primary", uses: 2 }],
  fileCount: 8,
  elapsedMs: 120,
};

// Home screen with two DrinkCards; a Flutter "DrinkCard"-named record from elsewhere must not count.
function seed(extra: Partial<ReturnType<typeof useEditor.getState>> = {}) {
  const records = [
    rec("app", "BrewApp", ["home"]),
    rec("home", "HomeScreen", ["list"], "app"),
    rec("list", "ListView", ["c1", "c2", "x"], "home"),
    rec("c1", "DrinkCard", [], "list"),
    rec("c2", "DrinkCard", [], "list"),
    rec("x", "DrinkCard", [], "list", false),
  ];
  useEditor.setState({
    busy: false,
    selecting: undefined,
    records: Object.fromEntries(records.map((r) => [r.runtimeId, r])),
    rootIds: ["app"],
    selection: undefined,
    projectSymbols: symbols,
    projectSymbolsError: undefined,
    ...extra,
  });
}

const tab = (name: string) => screen.getByRole("tab", { name });
const items = (list: string) => within(screen.getByRole("list", { name: list })).queryAllByRole("button");
const sent = () => vi.mocked(send).mock.calls.map((c) => c[0]);

beforeEach(() => {
  seed();
  useSidebar.setState({ tab: "screens", query: "", layersOpen: true });
  usePalette.setState({ open: undefined });
  vi.mocked(send).mockClear();
});
afterEach(() => {
  cleanup();
  componentCanvas.open = undefined;
});

describe("sidebar model", () => {
  it("finds the user's instances in tree order, skipping same-named widgets from elsewhere", () => {
    const { records, rootIds } = useEditor.getState();
    expect(instancesOf(records, rootIds, "DrinkCard").map((r) => r.runtimeId)).toEqual(["c1", "c2"]);
    expect(instancesOf(records, rootIds, "Missing")).toEqual([]);
  });

  it("matches every word of the query", () => {
    expect(matchesQuery("drink card", "DrinkCard", "lib/widgets/drink_card.dart")).toBe(true);
    expect(matchesQuery("drink home", "DrinkCard")).toBe(false);
    expect(matchesQuery("  ", "x")).toBe(true);
  });
});

describe("Sidebar", () => {
  it("has three tabs with Layers under them, and switches", () => {
    render(<Sidebar />);
    expect(screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label"))).toEqual(["Screens", "Components", "Theme"]);
    expect(tab("Screens").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tree")).toBeTruthy();
    expect(items("Screens").map((b) => b.textContent)).toEqual([
      expect.stringContaining("DetailScreen"),
      expect.stringContaining("HomeScreen"),
    ]);
    fireEvent.click(tab("Theme"));
    expect(tab("Theme").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tree")).toBeTruthy();
    // Layers folds away and the choice is kept.
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(screen.queryByRole("tree")).toBeNull();
    expect(useSidebar.getState().layersOpen).toBe(false);
  });

  it("Screens: shows why, and a click asks the host to show the screen", () => {
    useSidebar.setState({ tab: "screens" });
    render(<Sidebar />);
    const [detail, home] = items("Screens");
    expect(detail.textContent).toContain("Scaffold · route");
    expect(detail.title).toContain("lib/screens/detail_screen.dart:6");
    expect(detail.getAttribute("aria-current")).toBeNull();
    fireEvent.click(detail);
    expect(sent()).toEqual([{ kind: "openScreen", symbolId: "component:lib/screens/detail_screen.dart#DetailScreen" }]);
    vi.mocked(send).mockClear();
    fireEvent.click(home);
    // The host selects it, once the app shows it.
    expect(sent()).toEqual([{ kind: "openScreen", symbolId: "component:lib/screens/home_screen.dart#HomeScreen" }]);
    act(() => useEditor.getState().receive({ kind: "screenOpened", symbolId: "x", showing: true, text: "Now showing HomeScreen." }));
    expect(useEditor.getState().status).toEqual({ tone: "info", text: "Now showing HomeScreen." });
  });

  it("Components → Project: use counts, on-screen markers, and click selects the next instance each time", () => {
    useSidebar.setState({ tab: "components" });
    render(<Sidebar />);
    const card = items("Project components").find((b) => b.textContent?.includes("DrinkCard"))!;
    expect(card.textContent).toContain("Used in 1 place");
    expect(card.title).toContain("Used in 1 place · 2 on this screen");
    expect(within(card).getByTitle("2 on screen")).toBeTruthy();
    fireEvent.click(card);
    expect(sent()).toContainEqual({ kind: "selectWidget", runtimeId: "c1" });
    act(() => useEditor.setState({ selection: { runtimeId: "c1" } }));
    vi.mocked(send).mockClear();
    fireEvent.click(card);
    expect(sent()).toEqual([
      { kind: "revealSymbol", symbolId: "component:lib/widgets/drink_card.dart#DrinkCard" },
      { kind: "selectWidget", runtimeId: "c2" },
    ]);
  });

  it("Components → Project: the component canvas hook can take over", () => {
    const open = vi.fn(() => true);
    componentCanvas.open = open;
    useSidebar.setState({ tab: "components" });
    render(<Sidebar />);
    fireEvent.click(items("Project components")[0]);
    expect(open).toHaveBeenCalledWith(symbols.components[0]);
    expect(sent()).toEqual([]);
  });

  it("Components → Standard: lists the palette's templates from its catalog and opens the palette with one chosen", () => {
    useSidebar.setState({ tab: "components" });
    const { rerender } = render(<Sidebar />);
    const templates = paletteItems.filter((i) => i.kind === "insert");
    const rows = items("Standard components");
    expect(rows.map((b) => b.textContent)).toEqual(templates.map((t) => expect.stringContaining(t.label)));
    // Nothing selected: the rows say why and do nothing.
    expect(rows[0].getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(rows[0]);
    expect(usePalette.getState().open).toBeUndefined();
    act(() => useEditor.setState({ selection: { runtimeId: "list" } }));
    rerender(<Sidebar />);
    const text = items("Standard components").find((b) => b.textContent?.includes("Text"))!;
    fireEvent.click(text);
    expect(usePalette.getState().open).toMatchObject({ runtimeId: "list", query: "Text", choose: "insert:Text" });
  });

  it("Theme: swatches, values and the definition; colorScheme roles", () => {
    useSidebar.setState({ tab: "theme" });
    render(<Sidebar />);
    const [espresso, caramel] = items("Color tokens");
    expect(espresso.textContent).toContain("espresso");
    expect(espresso.textContent).toContain("#3E2723");
    expect(espresso.title).toContain("BrewColors.espresso");
    expect(espresso.title).toContain("lib/theme.dart:6");
    expect((espresso.querySelector("span[aria-hidden]") as HTMLElement).style.background).toBe("rgb(62, 39, 35)");
    fireEvent.click(caramel);
    // A token opens in the theme workspace (the right panel), not in source.
    expect(sent()).toEqual([]);
    expect(useTokenFocus.getState().tokenId).toBe("color:lib/theme.dart#BrewColors.caramel");
    expect(caramel.getAttribute("aria-current")).toBe("true");
    act(() => useTokenFocus.getState().focus(undefined));
    expect(screen.getByRole("list", { name: "Color scheme roles" }).textContent).toContain("colorScheme.primary×2");
  });

  it("search filters the active tab; switching tabs clears it; Esc clears", () => {
    useSidebar.setState({ tab: "components" });
    render(<Sidebar />);
    const box = screen.getByRole("searchbox", { name: "Filter components" });
    fireEvent.change(box, { target: { value: "drink" } });
    expect(items("Project components").map((b) => b.textContent)).toEqual([expect.stringContaining("DrinkCard")]);
    fireEvent.click(tab("Theme"));
    expect(useSidebar.getState().query).toBe("");
    const themeBox = screen.getByRole("searchbox", { name: "Filter theme" });
    fireEvent.change(themeBox, { target: { value: "nothing" } });
    expect(items("Color tokens")).toHaveLength(0);
    expect(screen.getByText("No colors match.")).toBeTruthy();
    fireEvent.keyDown(themeBox, { key: "Escape" });
    expect(useSidebar.getState().query).toBe("");
    expect(items("Color tokens")).toHaveLength(2);
  });

  it("Layers keeps its own search next to the tab search", () => {
    render(<Sidebar />);
    expect(screen.getByRole("searchbox", { name: "Filter screens" })).toBeTruthy();
    expect(screen.getByLabelText("Search widgets")).toBeTruthy();
  });

  it("the collapse button collapses the sidebar; in a drawer it closes it", () => {
    useView.setState({ narrow: false, panels: { left: { width: 240, collapsed: false }, right: { width: 300, collapsed: false } } });
    render(<Sidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(useView.getState().panels.left.collapsed).toBe(true);
    cleanup();
    const close = vi.fn();
    render(<Sidebar onClose={close} />);
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(close).toHaveBeenCalled();
  });

  it("states: indexing, no package, and a failed refresh over the last index", () => {
    useSidebar.setState({ tab: "screens" });
    seed({ projectSymbols: undefined });
    const { rerender } = render(<Sidebar />);
    expect(screen.getByText("Indexing your package…")).toBeTruthy();
    act(() => useEditor.setState({ projectSymbols: null }));
    rerender(<Sidebar />);
    expect(screen.getByText(/Open a Flutter app/)).toBeTruthy();
    act(() => useEditor.getState().receive({ kind: "projectSymbols", symbols, error: "lib/x.dart: boom" }));
    rerender(<Sidebar />);
    expect(screen.getByRole("alert").textContent).toContain("Showing the last index: lib/x.dart: boom");
    expect(items("Screens")).toHaveLength(2);
  });
});

describe("the on-screen dot", () => {
  const view = { devicePixelRatio: 1, physicalWidth: 400, physicalHeight: 800 };
  const shown = { box: [0, 0, 400, 100], visible: [0, 0, 400, 100] };
  const hidden = { box: [0, 0, 400, 100], visible: [0, 0, 0, 0], painted: false };
  const scrolled = { box: [0, 900, 400, 100], visible: [0, 900, 0, 0] };
  const lay = (rects: Record<string, unknown>) => useEditor.setState({ layout: { rects: rects as never, view } });
  const dot = () => within(screen.getByRole("list", { name: "Screens" })).queryByRole("img");
  afterEach(() => useEditor.setState({ layout: undefined }));

  it("is a ring while the screen is on a hidden tab, and the row on show is the current one", () => {
    lay({ app: shown, home: hidden });
    render(<Sidebar />);
    expect(dot()?.title).toBe("In the app, but not showing");
    const [detail, home] = items("Screens");
    expect(home.title).toContain("Click to open its tab in the app");
    expect(detail.title).toContain("how to get there");
    expect(home.getAttribute("aria-current")).toBeNull();
    act(() => lay({ app: shown, home: shown }));
    expect(dot()?.title).toBe("Showing in the app now");
    expect(home.title).toContain("Showing in the app now");
    expect(home.getAttribute("aria-current")).toBe("true");
  });

  it("counts only the instances showing, not hidden or scrolled-away ones", () => {
    lay({ app: shown, home: shown, list: shown, c1: shown, c2: scrolled });
    useSidebar.setState({ tab: "components" });
    render(<Sidebar />);
    const card = items("Project components").find((b) => b.textContent?.includes("DrinkCard"))!;
    expect(within(card).getByRole("img").title).toBe("1 on screen");
  });

  it("doesn't flash on between a new tree and its rects", () => {
    lay({ app: shown, home: hidden });
    render(<Sidebar />);
    act(() => useEditor.setState({ records: { app2: rec("app2", "BrewApp", ["home2"]), home2: rec("home2", "HomeScreen", [], "app2") }, rootIds: ["app2"] }));
    expect(dot()?.title).toBe("In the app, but not showing");
    act(() => lay({ app2: shown, home2: shown }));
    expect(dot()?.title).toBe("Showing in the app now");
  });
});
