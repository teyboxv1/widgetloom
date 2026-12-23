import { insertKinds, wrapKinds, type InsertKind, type ProjectComponent, type WrapKind } from "@widgetloom/protocol";
import { insertLabels } from "../catalog";
import { loadState, saveState } from "../vscode";

export type PaletteGroup = "Layout" | "Content" | "Standard Components" | "Project" | "Wrap";

/** Palette groups in display order (after Recent). */
export const paletteGroups: readonly PaletteGroup[] = ["Layout", "Content", "Standard Components", "Project", "Wrap"];

interface ItemBase {
  label: string;
  detail: string;
  icon: string;
  keywords: string[];
  /** The code the right pane shows: what an insert writes, before re-indenting. */
  code: string;
}

export type PaletteItem =
  | (ItemBase & { id: `insert:${InsertKind}`; kind: "insert"; template: InsertKind; group: PaletteGroup })
  | (ItemBase & { id: `component:${string}`; kind: "component"; component: ProjectComponent; group: "Project" })
  | (ItemBase & { id: `wrap:${WrapKind}`; kind: "wrap"; wrapper: WrapKind; group: "Wrap" });

const inserts: Record<InsertKind, { label: string; group: PaletteGroup; icon: string; keywords: string[] }> = {
  SizedBoxHeight: { label: "SizedBox height", group: "Layout", icon: "arrow-both", keywords: ["gap", "space", "vertical", "spacer"] },
  SizedBoxWidth: { label: "SizedBox width", group: "Layout", icon: "arrow-both", keywords: ["gap", "space", "horizontal"] },
  Spacer: { label: "Spacer", group: "Layout", icon: "fold", keywords: ["flex", "fill", "gap", "space"] },
  Container: { label: "Container", group: "Layout", icon: "primitive-square", keywords: ["box", "rectangle"] },
  Text: { label: "Text", group: "Content", icon: "symbol-text", keywords: ["label", "string", "copy"] },
  Icon: { label: "Icon", group: "Content", icon: "star-empty", keywords: ["symbol", "glyph"] },
  Divider: { label: "Divider", group: "Content", icon: "dash", keywords: ["line", "rule", "separator"] },
  Placeholder: { label: "Placeholder", group: "Content", icon: "symbol-misc", keywords: ["box", "todo", "stub"] },
  FilledButton: { label: "Button", group: "Standard Components", icon: "circle-large-filled", keywords: ["filled", "primary", "cta", "press"] },
  OutlinedButton: { label: "Outlined button", group: "Standard Components", icon: "circle-large", keywords: ["button", "secondary", "press"] },
  TextButton: { label: "Text button", group: "Standard Components", icon: "link", keywords: ["button", "flat", "link", "press"] },
  TextField: { label: "TextField", group: "Standard Components", icon: "edit", keywords: ["input", "form", "entry", "text field"] },
  Switch: { label: "Switch", group: "Standard Components", icon: "symbol-boolean", keywords: ["toggle", "on", "off", "bool"] },
  Slider: { label: "Slider", group: "Standard Components", icon: "settings", keywords: ["range", "value", "volume"] },
  Checkbox: { label: "Checkbox", group: "Standard Components", icon: "check", keywords: ["tick", "check", "bool", "form"] },
  Radio: { label: "Radio", group: "Standard Components", icon: "record", keywords: ["radio group", "option", "choice", "select"] },
  ListTile: { label: "ListTile", group: "Standard Components", icon: "list-flat", keywords: ["row", "item", "list", "settings item"] },
  Card: { label: "Card", group: "Standard Components", icon: "credit-card", keywords: ["surface", "panel", "elevation"] },
  Chip: { label: "Chip", group: "Standard Components", icon: "tag", keywords: ["tag", "pill", "badge", "filter"] },
  ExpansionTile: { label: "Accordion", group: "Standard Components", icon: "chevron-down", keywords: ["expansion tile", "collapse", "expand", "section"] },
  TabBar: { label: "Tab group", group: "Standard Components", icon: "layout-panel", keywords: ["tabs", "tab bar", "tab item", "pages"] },
  NavigationBar: { label: "Bottom nav", group: "Standard Components", icon: "layout-statusbar", keywords: ["navigation bar", "tabs", "bottom", "scaffold"] },
  FloatingActionButton: { label: "FAB", group: "Standard Components", icon: "add", keywords: ["floating action button", "fab", "scaffold", "add"] },
};

/**
 * What each template writes, shown in the palette's code pane. Checked
 * against the engine's own output (`palette_code.json`, see catalog.test.ts). In a
 * const list the leading `const` is dropped; a TextField or ListTile in a
 * Row is wrapped in `Expanded`.
 */
export const insertCode: Record<InsertKind, string> = {
  Text: "Text('New text')",
  SizedBoxHeight: "SizedBox(height: 16)",
  SizedBoxWidth: "SizedBox(width: 16)",
  Divider: "Divider()",
  Icon: "Icon(Icons.circle)",
  Placeholder: "Placeholder()",
  Spacer: "Spacer()",
  Container: "Container(width: 48, height: 48, color: Colors.grey)",
  FilledButton: "FilledButton(onPressed: () {}, child: const Text('Button'))",
  OutlinedButton: "OutlinedButton(onPressed: () {}, child: const Text('Button'))",
  TextButton: "TextButton(onPressed: () {}, child: const Text('Button'))",
  TextField: "const TextField(decoration: InputDecoration(labelText: 'Label'))",
  Switch: "Switch(value: false, onChanged: (value) {})",
  Slider: "Slider(value: 0.5, onChanged: (value) {})",
  Checkbox: "Checkbox(value: false, onChanged: (value) {})",
  Radio: [
    "RadioGroup<int>(",
    "  groupValue: 0,",
    "  onChanged: (value) {},",
    "  child: const Row(",
    "    mainAxisSize: MainAxisSize.min,",
    "    children: [",
    "      Radio(value: 0),",
    "      Text('Option 1'),",
    "      Radio(value: 1),",
    "      Text('Option 2'),",
    "    ],",
    "  ),",
    ")",
  ].join("\n"),
  ListTile: [
    "ListTile(",
    "  leading: const Icon(Icons.circle),",
    "  title: const Text('Title'),",
    "  subtitle: const Text('Subtitle'),",
    "  onTap: () {},",
    ")",
  ].join("\n"),
  Card: ["const Card(", "  child: Padding(padding: EdgeInsets.all(16), child: Text('Card')),", ")"].join("\n"),
  Chip: "const Chip(label: Text('Chip'))",
  ExpansionTile: ["const ExpansionTile(", "  title: Text('Section'),", "  children: [ListTile(title: Text('Item'))],", ")"].join("\n"),
  TabBar: [
    "const DefaultTabController(",
    "  length: 2,",
    "  child: Column(",
    "    mainAxisSize: MainAxisSize.min,",
    "    children: [",
    "      TabBar(",
    "        tabs: [",
    "          Tab(text: 'Tab 1'),",
    "          Tab(text: 'Tab 2'),",
    "        ],",
    "      ),",
    "      SizedBox(",
    "        height: 200,",
    "        child: TabBarView(",
    "          children: [",
    "            Center(child: Text('Tab 1')),",
    "            Center(child: Text('Tab 2')),",
    "          ],",
    "        ),",
    "      ),",
    "    ],",
    "  ),",
    ")",
  ].join("\n"),
  NavigationBar: [
    "bottomNavigationBar: NavigationBar(",
    "  selectedIndex: 0,",
    "  onDestinationSelected: (index) {},",
    "  destinations: const [",
    "    NavigationDestination(icon: Icon(Icons.home), label: 'Home'),",
    "    NavigationDestination(icon: Icon(Icons.settings), label: 'Settings'),",
    "  ],",
    ")",
  ].join("\n"),
  FloatingActionButton: ["floatingActionButton: FloatingActionButton(", "  onPressed: () {},", "  child: const Icon(Icons.add),", ")"].join("\n"),
};

const wrapKeywords: Partial<Record<WrapKind, string[]>> = {
  Padding: ["space", "inset", "margin"],
  Center: ["middle", "align"],
  Align: ["alignment", "position"],
  SizedBox: ["size", "width", "height", "constrain"],
  Container: ["box", "background", "color", "decoration"],
  Expanded: ["flex", "fill", "grow"],
  Flexible: ["flex", "shrink", "grow"],
  Row: ["horizontal", "flex"],
  Column: ["vertical", "flex"],
  Stack: ["layer", "overlap", "z"],
  Positioned: ["absolute", "stack", "offset"],
};

/**
 * What each wrapper writes around a widget (`…`) that doesn't fit on one
 * line. Checked against the engine's own output, like [insertCode].
 */
const inChild = (wrapper: WrapKind, args = "") => `${wrapper}(\n${args && `  ${args},\n`}  child: …,\n)`;
const inChildren = (wrapper: WrapKind) => `${wrapper}(\n  children: [\n    …,\n  ],\n)`;
export const wrapCode: Record<WrapKind, string> = {
  Padding: inChild("Padding", "padding: const EdgeInsets.all(8)"),
  Center: inChild("Center"),
  Align: inChild("Align", "alignment: Alignment.center"),
  SizedBox: inChild("SizedBox"),
  Container: inChild("Container"),
  Expanded: inChild("Expanded"),
  Flexible: inChild("Flexible"),
  Row: inChildren("Row"),
  Column: inChildren("Column"),
  Stack: inChildren("Stack"),
  Positioned: inChild("Positioned"),
  SingleChildScrollView: inChild("SingleChildScrollView"),
};

const wrapIcons: Partial<Record<WrapKind, string>> = {
  Row: "split-horizontal", Column: "split-vertical", Stack: "layers", Positioned: "location",
  Expanded: "arrow-both", Flexible: "arrow-both", Padding: "symbol-ruler", Center: "location", Align: "location",
};

export const paletteItems: PaletteItem[] = [
  ...insertKinds.map((template): PaletteItem => ({
    id: `insert:${template}`,
    kind: "insert",
    template,
    detail: insertLabels[template],
    code: insertCode[template],
    ...inserts[template],
  })),
  ...wrapKinds.map((wrapper): PaletteItem => ({
    id: `wrap:${wrapper}`,
    kind: "wrap",
    wrapper,
    label: `Wrap with ${wrapper}`,
    detail: wrapCode[wrapper].includes("children:") ? `${wrapper}(children: […])` : `${wrapper}(child: …)`,
    code: wrapCode[wrapper],
    group: "Wrap",
    icon: wrapIcons[wrapper] ?? "symbol-namespace",
    keywords: [wrapper.toLowerCase(), ...(wrapKeywords[wrapper] ?? [])],
  })),
];

/** Palette entries for the project's own widget classes (`engine.components`). */
export function componentItems(components: readonly ProjectComponent[]): PaletteItem[] {
  return components.map((component) => {
    const file = component.file.split(/[\\/]/).pop() ?? component.file;
    return {
      id: `component:${component.libraryUri}#${component.className}`,
      kind: "component",
      component,
      label: component.className,
      detail: `${file}:${component.line}`,
      code: component.snippet ?? `${component.className}(…)`,
      group: "Project",
      icon: component.superclass === "StatefulWidget" ? "symbol-event" : "symbol-class",
      keywords: ["component", "project", component.superclass.toLowerCase(), file.toLowerCase()],
    };
  });
}

/** Every word of [query] appears in the item's label, code or keywords. */
export function matches(item: PaletteItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [item.label, item.detail, ...item.keywords].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

const RECENT_MAX = 5;

/** Recently used palette ids, newest first, kept in the webview state across panel reloads. */
export function loadRecent(): string[] {
  const saved = (loadState() as { palette?: { recent?: unknown } } | undefined)?.palette?.recent;
  const known = new Set<string>(paletteItems.map((i) => i.id));
  return Array.isArray(saved)
    ? saved.filter((id): id is string => typeof id === "string" && (known.has(id) || id.startsWith("component:"))).slice(0, RECENT_MAX)
    : [];
}

export function rememberRecent(id: string): string[] {
  const next = [id, ...loadRecent().filter((r) => r !== id)].slice(0, RECENT_MAX);
  const current = (loadState() as Record<string, unknown> | undefined) ?? {};
  saveState({ ...current, palette: { recent: next } });
  return next;
}
