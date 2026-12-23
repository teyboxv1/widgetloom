# 05 — Visual Operations Protocol

Never send vague instructions ("move this button") to an AI or straight to the code. Every edit is a **typed command**.

```ts
type VisualOperation =
  | { type: "setPadding"; widgetId: string;
      value: { left: number; top: number; right: number; bottom: number } }
  | { type: "setColor"; widgetId: string;
      property: "backgroundColor" | "color"; value: string }
  | { type: "setDimension"; widgetId: string;
      dimension: "width" | "height"; value: number }
  | { type: "setAlignment"; widgetId: string;
      axis: "main" | "cross"; value: string }
  | { type: "reorderChild"; parentWidgetId: string;
      widgetId: string; targetIndex: number; anchor?: ChildAnchor }
  | { type: "setPosition"; widgetId: string;   // a Positioned inside a Stack
      left?: number; top?: number; right?: number; bottom?: number }
  | { type: "deleteWidget"; widgetId: string }
  | { type: "deleteWidgets"; widgetIds: string[] }
  | { type: "wrapWidgets"; widgetIds: string[]; wrapper: "Row" | "Column" | "Stack" }
  | { type: "unwrapWidget"; widgetId: string }
  | { type: "wrapWidget"; widgetId: string; wrapper: WrapKind }
  | { type: "insertWidget"; parentWidgetId: string; index: number; anchor?: ChildAnchor; template: InsertKind }
  | { type: "insertWidget"; parentWidgetId: string; index: number; anchor?: ChildAnchor;   // a project component (S6)
      template: "component"; className: string; libraryUri: string };
```

## Why typed commands

- Each operation can be unit-tested on its own
- They are easy to record in undo history
- You can inspect them as a diff before applying
- AI can generate them later **without** uncontrolled access to the repo

## Edit transaction (every operation)

```
Visual Operation
   ↓  Find Dart AST node
   ↓  Check editability
   ↓  Generate source patch
   ↓  Validate patch (re-parse, no new errors)
   ↓  Preview diff
   ↓  Apply WorkspaceEdit
   ↓  Run Dart diagnostics
   ↓  Trigger hot reload
   ↓  Confirm runtime update
```

Rules:
- If diagnostics fail → report it and **offer** to revert. Never overwrite newer user changes automatically.
- MVP: **one logical operation = one undoable source edit**. Batches come later.

## Output canonicalisation (decide in Sprint 0)

| Input padding | Output |
|---|---|
| all four equal | `EdgeInsets.all(n)` |
| left==right, top==bottom | `EdgeInsets.symmetric(horizontal:, vertical:)` |
| otherwise | `EdgeInsets.fromLTRB(...)` or `EdgeInsets.only(...)` |
| existing is `EdgeInsetsDirectional` | keep it directional (RTL-safe) |

Keep `const` if the original was `const` and the new value is still a constant expression.

### Colors, alignment, reordering (Phase 3)

| Operation | Rule |
|---|---|
| `setColor` | Output is always `Color(0xAARRGGBB)`. An existing `Color(0x…)` literal only has its number replaced. `Colors.*` / `CupertinoColors.*` references (including `.shadeN` and `[N]`) and `Color.fromARGB/fromRGBO` with literal arguments are replaced whole. Anything else (variables, `Theme.of`, `colorScheme`, `withOpacity`) is refused. `const` is added only when the spot isn't already a constant context. |
| `setColor` targets | Container → `color`, or `BoxDecoration.color` if it has a `decoration:` literal · Text → `TextStyle.color` · Icon → `color` · buttons → `styleFrom(backgroundColor / foregroundColor)` · AppBar → `backgroundColor / foregroundColor` · Scaffold → `backgroundColor` |
| `setAlignment` | Row/Column `mainAxisAlignment` / `crossAxisAlignment`. Only the enum constant name changes (`MainAxisAlignment.x` or `.x`). Setting the default value when the argument is absent writes nothing. `baseline` is not offered (it needs `textBaseline`). |
| `reorderChild` | Only `children: [ … ]` list literals. A `for`, `if` or spread entry is one block: widgets move past it, it is never split and its text never changes (see "Positions in a list"). Each entry moves with comments on their own lines above it and a comment at the end of its line; separators, indentation and trailing commas stay in place. Refused when several entries share one line's comment. The child must be a direct entry (not made by a block, not wrapped, not built by a helper). The engine returns where the child is afterwards, so it stays selected after the reload. |

### Positions in a list

What is on screen does not count like the source: one `for` shows many widgets or none, an `if` may show nothing, and a lazy `ListView` only builds what is near the viewport. So `reorderChild`, `insertWidget` and `moveWidget` name a neighbour:

```ts
type ChildAnchor =
  | { side: "before" | "after"; widgetId: string }   // next to this child on screen
  | { side: "end" };                                 // after the last entry in the source
```

- `targetIndex` / `index` is for display when there is an `anchor`. Without one, it counts the children on screen and the host turns it into an anchor.
- The host sends the engine a `placement`: the side, which child, and the source location of every child on screen. The engine matches those to the list's entries. It refuses when more than one match gives a different place, or when the screen contradicts the source.
- Before or after a widget that a block made means before or after the whole block.
- `inspect` returns `childLists`, the entries of every `children:` list in the file, so the editor knows a refusal before the user confirms. `packages/protocol/src/children.ts` mirrors the engine's matching; both are tested with `packages/dart-code-engine/test/fixtures/child_lists.json`.
- In the editor a block that shows something counts as one position. The canvas snaps a drop inside a block to its nearer edge and draws the line there. The layers tree refuses a drop between two widgets of one block.

### Text content (Phase 6B)

| Operation | Rule |
|---|---|
| `setText` | Replaces the string literal that `Text('...')` shows. It keeps the quote character, triple quotes and raw form (a raw literal becomes a normal one only when the new text needs an escape). Quotes, `$`, `\\` and line breaks are escaped. Replacing a literal with a literal keeps `const` valid. Refused: interpolation (`'Hi $name'`), adjacent strings, variables and getters (`l10n.title`, so translations are never overwritten), and `Text.rich`. On an Elevated, Filled, Outlined or TextButton (also the `.icon` and `.tonal` forms) it edits the plain `Text` that is the button's label, by the same rules; a label that is anything else is refused. |

### Gap and spacers (UX-021)

`setSpacing N` on a Row or Column makes N the distance seen between its widgets. An empty `SizedBox` between them with one written number along the axis (`height` in a Column, `width` in a Row) is a **spacer**; `Spacer`, `Expanded`, `Divider` and every other widget is not.

| Case | What happens |
|---|---|
| Spacers between the widgets | Removed, and `spacing: N` is written, in one edit. A `spacing:` that was there counts in the distance and is replaced. Gap 0 writes no `spacing:` when there was none. |
| Different sizes, or only between some | Every distance becomes N. A note names the distances before. |
| At the start or end | Made smaller by N, so the space there stays the same. If it is smaller than N it can't stay: a note says what it becomes. |
| Next to an `if`, `for` or spread | The block stays. A note says that the widgets it makes get the gap too. |
| Inside an `if`, `for` or spread, or with a size that is not a written number | Refused: the gap would be added to it. |
| `spaceBetween`, `spaceAround`, `spaceEvenly` | A note where the free space is shared out differently. |
| A comment at a spacer | Goes with it, with a note. |

A result with `notes` is shown for review before it is written. `inspect` returns `spacers` (count, distances, the most common one, what converting to it changes, or why it can't be done).

### Several widgets at once (UX-027)

`deleteWidgets { widgetIds }` and `wrapWidgets { widgetIds, wrapper: Row | Column | Stack }` change siblings as one edit and one history entry. The host sends the first one's location and the others as `siblings`. Each has to be an entry of one and the same `children:` list; one made by an `if`, a `for` or a condition refuses the edit. Wrapping also needs them next to each other in the source, and refuses Expanded, Flexible, Spacer and (except into a Stack) Positioned, which depend on the parent they are in. Comments stay with their widgets. Every other operation is about one widget, and the editor refuses it while several are selected.

### Move to another parent (Phase 7 S1)

`moveWidget { widgetId, newParentWidgetId, targetIndex, anchor? }` cuts a widget out of its parent and puts it into another one, in one edit and one history entry.

| Rule | Detail |
|---|---|
| Source | A `children: [...]` entry (comments on their own lines above it travel with it) or a `child:` argument (the argument is removed). Widgets built by `for`/`if`/spread entries, builders or helpers are refused. |
| Target | A `children: [...]` list literal, next to the `anchor` ("Positions in a list"), or a Container / SizedBox with no child yet (`child:` is added, index 0). A target that already has a child is refused. |
| Text | Moved as written, re-indented to its new depth. |
| Scope | Refused when the widget uses a local variable or parameter that is not visible at the target, or an implicit member of another class. |
| Other refusals | Moving into the widget's own subtree; the same parent (the host turns that into `reorderChild`); another file (not supported yet); anything the analyzer rejects afterwards, such as a non-const widget moved into a `const` list. |

Editor:
- **Canvas:** drag the selection. Over another Row, Column or empty box that takes it, that container is framed and a line shows where the widget will land. Over its own parent, the drag is the usual reorder.
- **Layers:** the middle of a row drops inside it; its top or bottom edge drops before or after it, in its parent.
- **Hover "+":** hovering a child of a Row or Column shows a + in the gaps before and after it, and hovering the Row or Column shows one in every gap. The + opens the insert palette at that gap.

### Inspector redesign operations (Phase 7 S2)

| Operation | Rule |
|---|---|
| `setDimension` `"hug"` | Removes `width:` / `height:` from a Container or SizedBox, so it takes its content's size. Nothing to remove is a no-op. |
| `setVisible { visible }` | Targets a widget or a `Visibility` directly around it. `false` wraps the widget in `Visibility(visible: false, child: …)` or sets an existing wrapper's `visible:`. `true` removes a wrapper that has nothing but `visible` and `child`; one with `maintainSize` and so on is kept and set to `true`. A non-literal `visible:` is refused. |
| `setOpacity { value 0–1 }` | Same rules with `Opacity(opacity: …)`. `1` removes a wrapper that only sets opacity. |
| `setRadius { value: {topLeft, topRight, bottomRight, bottomLeft} }` | Writes `BorderRadius.only(...)` and leaves out zero corners; equal corners write `BorderRadius.circular(n)`. Literal `.only`, `.vertical` and `.horizontal` radii are read and replaced. Radii from variables stay refused. A CircleAvatar refuses per-corner radii. |
| `setBorder { width, color }` | `border: Border.all(color: …, width: …)` in the Container's or DecoratedBox's BoxDecoration; a Container `color:` moves into a new BoxDecoration. Width `0` removes the border. A `Border(top: …)` with separate sides is refused (all sides only for now). |
| `setShadow { value: {color, blur, x, y, spread} \| null }` | `boxShadow: [BoxShadow(...)]` with only the non-zero fields written. `null` removes it. A list with more than one shadow, or a shared shadow constant, is refused. |
| `setClip { value: none \| hardEdge \| antiAlias }` | `clipBehavior:` on a Container (refused without a decoration; `none` removes the argument) or a Stack. |
| `wrapWidget SingleChildScrollView` | The inspector's **Scroll** box: checking wraps; unchecking unwraps the scroll view around the widget. |

The engine's source inspection reports these as properties `visible`, `opacity`, `clip`, `border` and `shadow`, plus `radius`. Values with several parts are in `values`: the four corners, `{width, color}`, or `{color, blur, x, y, spread}`.

Inspector, top to bottom: Size (Fixed / Hug / Fill for Container and SizedBox), Alignment (a 3 × 3 grid beside the two selects; it fills both drafts, which are applied as two entries), Gap, Options (Visible, Opacity slider, Clip, Scroll), Padding and margin, Typography, Appearance, Corners (one radius, or each corner after the split toggle), Border, Shadow. Every section folds from its heading and stays folded for the next widget.

### Colour tokens (Phase 7 S3)

A token is a `static const` field (`BrewColors.espresso`) or a top-level `const` in the user's package (`lib/`) whose initializer is a `Color(0x...)` literal or whose type is written `Color`.

| Operation | Rule |
|---|---|
| `setColor { token }` | Writes the token by name instead of `value`. It replaces a literal, a `Colors.*` name or another token. Its import is added, in the file's own style and place (as for a project component, above), unless the token's file is already imported or is the same file. A name that isn't a token of this package is refused, and so are tokens from other packages. |
| `setBorder { colorToken }`, `setShadow { value: { colorToken } }` | Same, for the border's and the shadow's colour. |
| `setTokenValue { token, value }` | Edits the token's initializer in the file that defines it (`theme.dart`), not the widget's file; every use changes after one reload. Only a literal initializer is replaced; one computed from something else is refused. The host always shows it as a preview first, labelled "used in N places" (text matches of the name in `lib/`), and its undo entry is for the token's file. |

`engine.tokens { file }` lists the package's tokens with `name`, `value` (`#AARRGGBB`), `file`, `line`, `library` and `uses`. Source inspection reports a token argument as state `token` with `token: {name, value, file, line}`. A `Theme.of(context).colorScheme.X` or `textTheme.X` argument stays state `theme` (read-only) and also carries `token: {name: "colorScheme.X", theme: true}`. A border's or shadow's colour token is in `values.colorToken`.

Inspector: a token shows as a chip (swatch and name; the tooltip gives the value, where it is defined and how often it is used). Each colour field has a **Tokens** button that lists the package's tokens, and **×** turns a token back into a literal. When the value is a token, **Edit <name>** below it changes the token's value at its definition. A theme colour shows its name, read-only.

Not done in S3: shadow tokens (`static const List<BoxShadow>`), text-style tokens, and writing `Theme.of(context).colorScheme.*`.

### Component canvas previews (Phase 7 S5)

These operations edit a top-level function annotated with `@Preview(...)` (from `package:flutter/widget_previews.dart`), never the component. `widgetId` is the widget the preview function returns, or the cell. A widget that isn't returned by a `@Preview` function, a function with several `@Preview` annotations, or a non-top-level function is refused.

| Operation | Rule |
|---|---|
| `addPreviewVariant { name? }` | Copies the preview function right after itself with a new function name and `name:` (the given one, or the old name plus " 2", numbered if taken). The new variant's widget is selected. |
| `addPreviewToggle { parameter }` | Two copies with the `bool` constructor argument `parameter` set to `false` and to `true`. A parameter that isn't `bool`, is positional, or doesn't exist is refused. |
| `setPreviewArgument { name, value: {kind, value} }` | Sets one named argument of the returned constructor call. Kinds: `string`, `number`, `bool`, `color`, `enum` (`Type.value`), `icon` (`Icons.name`), `null`, `absent` (removes the argument; refused when it is required). A non-literal argument (`drinks[0]`), a positional one, or a value that doesn't fit the parameter's type is refused. |
| `setPreviewOptions { size?, brightness?, textScaleFactor?, name? }` | Cell properties on the annotation: `size: Size(w, h)`, `brightness: Brightness.light/dark`, `textScaleFactor`, `name`. `null` removes one; a missing key leaves it. At least one is required. |

`engine.preview` (read-only, at a location) returns the preview function, its annotation (name, group, size, brightness, text scale, whether it has `theme:` or `wrapper:`) and the component's parameters with the preview's arguments, for the Preview section. The host never forces these into a diff preview even when the widget is in several cells: they edit the preview function, not the shared widget.

`engine.projectSymbols { packageRoot, workspaceRoot? }` (S4, read-only) indexes the package for the sidebar; see docs/11 "Sidebar".

### Insert library (Phase 7 S6)

`insertWidget` has 15 standard templates on top of the 8 basics, and a second form that inserts one of the project's own widgets. Every template is idiomatic Material code with **stub callbacks** (`onPressed: () {}`, `onChanged: (value) {}`) and **literal values**. Widgetloom never writes state: a Switch is `value: false`, and wiring it to state is the developer's job. `const` is written where it is valid, and left out inside a list that is already const.

| Template | Writes | Placement |
|---|---|---|
| `FilledButton`, `OutlinedButton`, `TextButton` | `FilledButton(onPressed: () {}, child: const Text('Button'))` | Any `children:` list that is not const (the callback can't be const) |
| `TextField` | `const TextField(decoration: InputDecoration(labelText: 'Label'))` | In a Row it is wrapped in `Expanded` (a Row gives unbounded width). Refused in a Flex and a horizontal ListView |
| `Switch`, `Slider`, `Checkbox` | `Switch(value: false, onChanged: (value) {})`, `Slider(value: 0.5, …)` | Not in a const list |
| `Radio` | `RadioGroup<int>(groupValue: 0, onChanged: (value) {}, child: const Row(… Radio(value: 0), Text('Option 1'), Radio(value: 1), Text('Option 2') …))`. Flutter 3.44 deprecates `Radio.groupValue`, so the group value sits on `RadioGroup` | Not in a const list |
| `ListTile` | `ListTile(leading: const Icon(Icons.circle), title: …, subtitle: …, onTap: () {})` | Like TextField (Expanded in a Row); not in a const list |
| `Card`, `Chip` | `const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('Card')))`, `const Chip(label: Text('Chip'))` | Anywhere |
| `ExpansionTile` (accordion) | `const ExpansionTile(title: Text('Section'), children: [ListTile(title: Text('Item'))])` | Like TextField |
| `TabBar` (tab group) | `const DefaultTabController(length: 2, child: Column(mainAxisSize: min, children: [TabBar(tabs: …), SizedBox(height: 200, child: TabBarView(…))]))`. The controller comes from `DefaultTabController`, so no state is written; the fixed height lets the view sit in a Column or a list | Refused in a Row, a Flex and a horizontal ListView |
| `NavigationBar` | `bottomNavigationBar: NavigationBar(selectedIndex: 0, onDestinationSelected: (index) {}, destinations: const [ … Home, Settings ])` | **Only a Scaffold**, into its empty `bottomNavigationBar:` slot |
| `FloatingActionButton` | `floatingActionButton: FloatingActionButton(onPressed: () {}, child: const Icon(Icons.add))` | **Only a Scaffold**, into its empty `floatingActionButton:` slot (two FABs on one route clash on their hero tag) |

A Scaffold accepts `insertWidget` only for those two slot templates; anything else is refused with "insert it into its body". A slot that already has a value is refused. Multi-line templates are re-indented at the insertion point. **Not included:** `BottomSheet`, which is shown with `showModalBottomSheet` from a callback, not placed in a widget tree, so there is no honest insert.

**Project components:** `{ template: "component", className, libraryUri }` inserts `ClassName(...)` from the user's package.

| Rule | Detail |
|---|---|
| Class | A public (or same-file private), concrete, non-generic subclass of `Widget`, declared inside the package of the edited file, with an unnamed constructor. |
| Required parameters | Filled with typed placeholders the developer replaces: `String` → `''`, `int`/`double`/`num` → `0`, `bool` → `false`, nullable or `dynamic` → `null`, a `void` function type → an empty stub (`() {}`, `(value) {}`). Any other type (a model class, an enum, a `Color`…) is refused with the parameter's name and type: Brew's `DrinkCard(drink: …)` is refused for that reason. |
| const | `const` when the constructor is const and no stub was needed; dropped in a const list. A non-const call into a const list is refused. |
| Layout | As `dart format` writes it (rule 6 of `08-source-editing-rules.md`). |
| Import | Added when the class is not visible in the file: the `package:` URI when the file is outside `lib/` or already uses `package:` imports of its own package, otherwise a relative path (Brew's style). It goes into its sorted place among the imports, with a blank line before a new section. Refused when another class of the same name is visible, or the library is imported with a prefix or `show`/`hide`. |
| `engine.components` | Companion request `{ packageRoot, workspaceRoot? }` → every public concrete widget class under `lib/` (generated files skipped) with `className`, `libraryUri`, `file`, `line`, `superclass`, and either `snippet` (what an insert writes outside a const list) or `reason`. The palette sends `listComponents { runtimeId }` when it opens; the host answers with `projectComponents`. |

Editor (insert palette, `I` or `/`): one search over standard templates and project components. Groups: Recent, Layout, Content, **Standard Components**, **Project**, Wrap; each item has an icon. The right pane shows the code the highlighted option writes (a live preview comes after the S5 spike). Options the engine would refuse are disabled with its reason (`insertion/compat.ts` mirrors the placement rules; a const list, a horizontal ListView and a taken Scaffold slot are only checked by the engine). The context menu's Insert submenus offer the slot templates only on a Scaffold, and the others only elsewhere.

### Create and refactor components (Phase 7 S7)

| Operation | Rule |
|---|---|
| `extractWidget { name }` | Moves the widget into a new `StatelessWidget` called `name` at the end of the file and puts `Name()` where it was. The Dart analysis server does the refactor (`edit.getRefactoring EXTRACT_WIDGET`): the engine starts `dart language-server --protocol=analyzer` on first use and keeps it. The engine then writes `<snake_name>.previews.dart` next to the file with `@Preview(group: 'Name', name: 'Name')`. If the app has one top-level `x = ThemeData(...)`, the preview gets a theme from it. If the file already exists, the preview is appended to it. Required parameters get placeholders (`''`, `0`, `false`, `null`); when one has no obvious placeholder, no preview is written and a note says so. Refused if a class with that name already exists in the package, or if the refactor reports an error. |
| `addComponentParameter { argument, name }` | Turns a literal into a constructor parameter of the component around the widget. That is the `StatelessWidget` whose `build` holds the widget, or the `StatefulWidget` of a `State` (then the reference is `widget.name`). `argument` is `text` for a Text's string; otherwise it is the named argument. The engine writes `required this.name` in the unnamed constructor and `final T name;` after the last field. `T` is the argument's declared type, so a `color:` literal becomes `Color`. The literal becomes the reference, and a `const` above it inside `build` is removed. Every unnamed-constructor call in the package, the previews included, gets `name: <old literal>`, so the app looks the same. Refused for non-literal values, a name the class already uses, a widget outside a component, a class without an unnamed constructor, and generated files that call it. |

Both results may write other files: `TransformResult.otherFiles` is `[{file, created, sourceSha256?, newSha256, edits}]`. A created file is one edit at offset 0. `callSites` is how many calls Add parameter changed, and `notes` holds anything the user should read. The engine checks every file against the analyzer before it answers. The host always previews these two operations first, labelled "· N call sites updated" for Add parameter. It applies them as one `WorkspaceEdit` and one history entry. Undo checks each file's hash and deletes a created file; redo creates it again. Inspect reports `component {className, kind, parameters}` for a widget inside a component. The inspector's **Component** block shows a "Make parameter" row for each literal, and a name box with **Create component**.

### Gaps, Fill and the Material long tail (Phase 6E)

| Operation | Rule |
|---|---|
| `setPadding` | Also on `ListView` (including `.builder`), `GridView`, `SingleChildScrollView` (`padding:`) and `ListTile` (`contentPadding:`), with the same EdgeInsets rules. |
| `setDimension` `"infinity"` | Writes `double.infinity` ("Fill") on a Container or SizedBox. An existing `double.infinity` reads as Fill and can become a number again. Other widgets refuse Fill. |
| `setDimension` targets | `Divider` → `height` (a width is refused) · `IconButton` → `iconSize` (square, like `Icon` → `size`) |
| `setRadius` on `CircleAvatar` | Writes the plain number `radius:`. |
| `setColor` targets | `Divider` → `color` · `CircleAvatar` → `backgroundColor` · `Card` → `color` · `IconButton` → `color` |
| `setMargin` on `Card` | Same as Container margin. |
| `setTextStyle` `lineHeight` | Writes `TextStyle.height` (a multiple of the font size). |
| `setTextLayout` | `textAlign` (`TextAlign.*`), `maxLines` (a whole number) and `overflow` (`TextOverflow.*`) of a `Text(...)`, in one edit. Existing constants change only their name. Variables are refused, and so is `Text.rich`. |

Not done in 6E: `Divider.thickness` and `Card.elevation` (no Brew use; they need a new number property).

### Corner radius (Phase 6D)

| Operation | Rule |
|---|---|
| `setRadius` | One radius for all corners. It edits `BoxDecoration.borderRadius` on a Container or DecoratedBox, and `ClipRRect.borderRadius`. An existing `BorderRadius.circular(n)` or `BorderRadius.all(Radius.circular(n))` keeps its form; only the number changes. An absent radius is inserted as `BorderRadius.circular(n)`, or as `BorderRadius.all(Radius.circular(n))` in a constant context, because `circular` is not const. A Container with only `color:` gets `decoration: BoxDecoration(color: …, borderRadius: …)`, since a Container can't have both. Per-corner forms (`vertical`, `only`, `horizontal`), variables and non-literal decorations are refused. |
| Canvas | A handle inside the top-left corner of the selection. Dragging it inward along the diagonal grows the radius, up to half the shorter side. One `setRadius` is sent on release. |

### Icons (Phase 6C)

| Operation | Rule |
|---|---|
| `setIcon` | Swaps the `Icons.x` glyph of an `Icon(...)` for `Icons.y`: only the name after the dot changes, so `const` stays valid. The name must exist in the `Icons` class of the project's own Flutter SDK. A glyph from a variable or another class (`CupertinoIcons`) is refused. An `Icon` inside a button is edited like any other `Icon`. |
| `setDimension` on `Icon` | Icons are square: `width` or `height` writes `size:`. An absent size takes the IconTheme value (24 by default). |
| `engine.iconNames` | Companion request for the picker: every `IconData` constant of the `Icons` class the selected Icon reads from. The host fetches it once per companion. |

### Structural edits (Phase 4b)

| Operation | Rule |
|---|---|
| `deleteWidget` | Removes a direct `children:` list entry (comments travel with it). A required `child:` is replaced with `const SizedBox.shrink()` — the parent stays. Refused for if/for/spread entries, variables, and anything that isn't a direct child. |
| `wrapWidget` | Replaces `W` with a fixed wrapper (`Padding`, `Center`, `Align`, `SizedBox`, `Container`, `Expanded`, `Flexible`, `Row`, `Column`, `Stack`, `Positioned`). `Expanded`/`Flexible` only inside Flex; `Positioned` only inside Stack. Defaults: `Padding` → `EdgeInsets.all(8)`, `Align` → `Alignment.center`. |
| `unwrapWidget` | Replaces a single-child wrapper with its `child:` expression. Refused for named constructors and widgets that use `children:`. |
| `insertWidget` | Inserts a fixed palette template into a parent's `children: [...]`, next to the `anchor` ("Positions in a list") (`Text`, `SizedBoxHeight`/`Width`, `Divider`, `Icon`, `Placeholder`, `Spacer`, `Container`; Phase 7 S6 adds the standard library and project components, above). No free-form Dart. Templates never add the material import (refused if `package:flutter/material.dart` is missing); only a project component adds its own import. `Spacer` only inside Flex. |

### Canvas gestures (Phase 4)

The canvas never edits code by itself: every handle or drag ends in one of the typed operations above, sent through the same preview/apply path.

| Gesture | Operation | Rule |
|---|---|---|
| Padding handle (Padding, or a Container without `margin`) | `setPadding` | Drag one side; Alt mirrors the opposite side, Shift sets all four. |
| Resize handle (widgets that support `setDimension`) | `setDimension` | Width and height are separate operations, so a corner drag is two history entries. Snaps to the parent's and siblings' edges and centres. |
| Drag a selected child of Row / Column / Wrap / ListView | `reorderChild` | The target is how many other positions have their centre before the pointer; all the widgets of one `for`/`if`/spread are one position. |
| Drag a selected `Positioned` | `setPosition` | Only inside a `Stack`. Existing `left/top/right/bottom` literals change by the drag distance (`right/bottom` the opposite way); with none on an axis, `left`/`top` is inserted relative to the Stack. Refused for `Positioned.fill`/`.directional`/named constructors, non-literal values, and when an axis would end up with more than two of `left/right/width` (or `top/bottom/height`). |

Free X/Y dragging anywhere else is deliberately not offered: it would mean wrapping widgets in Stacks or adding offsets, which changes the layout model rather than a property.

Widget positions come from `inspector.rects` (the companion evaluates `RenderBox.getTransformTo(null)` for every widget in one VM `evaluate`, ~15–20 ms) and are refreshed after every reload and, throttled, on `Flutter.Frame` events (scrolling, animations, typing). Rects are logical pixels with the origin at the top left of the Flutter view; `visible` is the box clipped by its ancestors, empty when scrolled off screen.

### Preview, apply, undo

A preview computes the diff and writes nothing. "Apply this diff" writes exactly the previewed edits, and only if the document version is unchanged since the preview. Each applied operation is one history entry. Undo and redo re-apply the stored inverse or forward edits through `WorkspaceEdit`, but only when the file's content hash matches what Widgetloom left; otherwise they refuse and point to the editor's own undo. Every apply hot reloads and refreshes the tree and canvas; undo and redo do so once for all the steps asked for in one go (`docs/11-ui-ux.md`, History). If the reload fails, the saved edit is reported with an "Undo it" button.

## Protocol location

Shared TypeScript types live in `packages/protocol`. The Dart side mirrors them (hand-written to start; JSON-schema codegen can come later).
