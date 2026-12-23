# 11 — UI/UX Architecture

The layout should feel familiar to people who use Figma, Cursor or Flutter DevTools.

```
┌─ SIDEBAR ─────┬──────── CANVAS ────────┬─ PROPERTIES ───┐
│ Scaffold      │  ┌──────────────────┐  │ Button         │
│ ↳ Column      │  │ Inspection Form  │  │ Width:  Auto   │
│   ↳ Text      │  │ Model number     │  │ Height: 48     │
│   ↳ TextField │  │ [   Submit   ]◄──┼──┤ Padding: 16    │
│   ↳ Button ◄──┤  └──────────────────┘  │ Radius: 8      │
│               │                        │ Color: Theme ⓘ │
├───────────────┴────────────────────────┴────────────────┤
│ 1 selected · lib/screens/form.dart        ✓ No errors   │
└─────────────────────────────────────────────────────────┘
```

## UX rules that matter most

1. Selecting a widget highlights it in **both** the tree and the canvas.
2. Where feasible, show the change visually **before** writing the source.
3. Unsupported operations explain **why** they are disabled.
4. Values driven by source code show **where they come from** (theme, variable, token).
5. Switching between visual and code editing keeps the selection.
6. Account for RTL, text scaling, scroll containers, rotation and responsive constraints.
7. Follow the VS Code theme (light/dark/high-contrast) via `--vscode-*` CSS variables.

## Sidebar (Studio S4)

The left sidebar has four tabs in its header: **Layers** (the running widget tree), **Screens**, **Components** and **Theme**. The header also has a search button, which filters the active tab (Layers keeps its own search box), and a collapse button. In a small window the sidebar is the left drawer, and the collapse button closes it. The open tab is kept across panel reloads.

The three new tabs read an index the engine builds from the user's package (`engine.projectSymbols`, read-only, resolved in the warm analysis context: about 11 s cold on Brew, under 200 ms warm). The host sends it as `projectSymbols` when the panel opens and again after any `lib/**/*.dart` file changes. It indexes the launched app, else the package of the running app's widgets, else the only Flutter app in the workspace. A failed refresh keeps the last index and says so. The webview gets package-relative paths and ids only: clicking an item sends `revealSymbol` (a screen: `openScreen`) with an id, and the host maps it to a file.

| Tab | Shows | Click |
|---|---|---|
| Screens | Widget classes that are screens, with the reason: **Scaffold** (its `build` returns a `Scaffold`), **route** (the page of a route, `home:` or `routes:`), **tab** (a child of an `IndexedStack` / `PageView` / `TabBarView` that is a Scaffold body). A filled dot means it is showing now, a ring that a tab may open it. | Opens the class, then shows the screen in the running app by tapping its tab, and says what is showing afterwards. A screen that no tab leads to is explained instead: what it needs and what to tap. |
| Components → Project | The package's own `StatelessWidget` / `StatefulWidget` classes (not abstract, not generated), with constructor calls in `lib/` (×N) and how many are on screen. | Opens the class and selects its first instance; clicking again selects the next one. The component canvas (S5) hooks in here through `componentCanvas.open` in `sidebar/model.ts`. |
| Components → Standard | The insert palette's templates, read from `insertion/catalog.ts`. | Opens the insert palette at the selection with that template chosen. A choice that does not fit stays chosen with its reason; another option is never picked silently. Disabled while nothing is selected. |
| Theme | `const` Colors in the package (`static const` fields like `BrewColors.espresso`, and top-level constants) with a swatch, `#AARRGGBB`, uses and definition line; and the `Theme.of(context).colorScheme` roles `lib/` reads (no value: it depends on the running theme). Read-only here: colours are picked and their values edited from the inspector (S3). | Opens the definition. |

## Inspector (Studio S2, S3, S7)

Sections, top to bottom: Content, Icon, Position, Size, Flex, Alignment, Gap, Options, Padding and margin, Typography, Text layout, Appearance, Corners, Border, Shadow, Arrange, Structure, then **Component** (S7) and, in a component-canvas cell, **Preview** (S5). Each heading folds its section; the folded set is kept for the next widget and across reloads.

- **Size:** Fixed / Hug / Fill per axis (Container, SizedBox).
- **Alignment:** a 3 × 3 grid next to the main/cross selects.
- **Options:** Visible, an Opacity slider, Clip, and Scroll (wrap in a scroll view).
- **Corners:** one radius, or each corner after the split toggle.
- **Colour fields** (fill, text, border, shadow): a swatch and hex box, plus a **Tokens** button listing the package's colour tokens. A token value shows as a chip; **×** turns it back into a literal; **Edit <token>** under it changes the token's value at its definition and always shows its code first, with "used in N places". Theme colours show their name, read-only.
- **Component:** **Create component** (a name, then a preview of the new class, the call left behind and a default `<file>.previews.dart`). Inside a component, each literal has **Make parameter**, previewed with "N call sites updated".

## Component canvas (Studio S5)

The toolbar's **Component canvas** button swaps the running app for the package's `@Preview` widgets, one cell each with its name and grouped under headings; **Back to main canvas** returns. The first open starts `flutter widget-preview` (headless, about 45 s cold on Brew, with progress shown); it then keeps running. Widgets in a cell are selected and edited like the app's: an edit of the component's own code is previewed as shared ("all N"). The **Preview** section edits the cell itself: Add variant, Add toggle (for `bool` parameters), name, size, brightness and text scale, and literal values of the preview's arguments (others, like `drinks[0]`, are shown read-only). A cell scrolled out of the previewer's own view has no position and is left off the canvas.

## Insert palette (Studio S6)

`I` or `/` opens one search over standard templates and the package's own components. Groups: Recent, Layout, Content, **Standard Components** (buttons, text field, switch, slider, checkbox, radio group, list tile, card, chip, expansion tile, tabs, navigation bar, FAB), **Project**, Wrap. Each item has an icon, and a code pane shows what will be written. A template that doesn't fit the selected parent stays visible, disabled, with the reason (for example "only a Scaffold"). A project component whose required parameters can't be filled says which one.

## Edit transactions (Phase 5G)

An edit goes through phases the host reports as `transaction` messages. The status bar shows them while it waits: **Validating…** (the engine computes the edit, nothing written), **Saving…** (the WorkspaceEdit), **Reloading the app…** (hot reload or restart, then a tree refresh). The phases only inform. Success is reported by `applied` **without** `reloadError`, and nothing before it may say the app changed. A saved edit whose reload failed is an error notice ("The app didn't update") with Retry reload, Hot restart and Undo it. An edit saved with no app connected says so: "saved (no app connected, so nothing reloaded)".

### Enter, Esc and leaving a field

One rule for every value typed in the panel (`inspector/valueField.tsx`):

| Key | What happens |
|---|---|
| Enter | Applies everything pending on the widget as one change: one history entry, one write, one reload. This also holds when the field itself is unchanged. The footer says "Enter in a field applies it" or "applies all N". |
| Enter, nothing pending | Nothing. |
| Enter on a value that can't be written | Nothing is written. The message under the field says what is allowed. |
| Enter when the code has to be seen first (the setting below, shared code, a colour token) | Shows the code. The next Enter applies it. A key held down does not. |
| Shift+Enter | A new line, in the Text field only. Enter never adds a line break to the text, and a line break at the end of pasted text is dropped. |
| Enter that ends an IME composition | Belongs to the IME. |
| Esc | Discards the code under review if there is some. Otherwise puts the source's value back in this field. |
| Leaving the field | Writes nothing. A value that can be written stays pending, one that can't is replaced by the source's value. |

Dropdowns, pickers, sliders, toggles and grids keep Enter for themselves. A choice there is a pending change, applied with the button or with Enter in a field.

A field says why it can't take a value while it is typed ("Use a number from 0."), and the message is linked to the field for screen readers. The limits are in `inspector/limits.ts` and are the ones the host checks.

From the click on, the footer reads **Applying…** and takes no second click. A refused change stays in the panel to be corrected.

### Review code before applying

The `widgetloom.previewBeforeApply` setting (off by default) is also a toolbar toggle. When it is on, every edit stops at its code, and nothing is written until it is applied. That covers canvas gestures, inspector changes, the palette, the context menu, Layers moves and Delete.

- A strip above the status bar shows **Code to review · ‹label› · N lines · not applied yet** with **Show code**, **Apply ↵** and **Discard esc**. It shows code, not a picture of the result: there is none before the app reloads.
- The changed lines are open by themselves when the edit changes several widgets or files, or was asked for with **Review code**. Otherwise **Show code** opens them, and that choice is remembered. Long code scrolls, also with the arrow keys.
- Discard drops the changes the code was made from, so every field shows the source again. Typing another value closes the strip and keeps the changes pending.
- A review that is refused, or that would change nothing, is a message and no strip.
- The canvas chip on the widget reads **Not applied yet · ‹label›**.
- Enter applies and Esc discards, from anywhere outside a text field. In a field, see the table above. The inspector's own Apply button reads **Review code** in this mode.

Every apply in the webview goes through one store call, `requestApply`, so no path can skip the review. A canvas gesture that needs several reload-separated steps can't be shown as one diff. It still applies step by step, but no gesture needs that today.

### History

The History list (under Properties) groups consecutive edits of the same widget: scrubbing padding five times reads as one block. A later edit of the same widget after another one starts a new group, because undo walks the list in order. The current step is marked, and undone entries are struck through.

Every state is a button. It says what a click does before the click ("Go back to here (15 steps)", "Redo up to here (3 steps)"), and the state before the first edit is in the list too. The history keeps 50 entries; when older ones were dropped, that first state is called "Before the oldest edit listed".

Undo and redo take any number of quick presses:

- Each press moves a target in the history. The host walks there one entry at a time, checks each against the files as they are, and reloads the app once, 250 ms after the last press. Presses that arrive during that reload are done after it, with one more reload.
- The status bar counts: **Undoing 2 of 3…**. A press past either end, or one that cannot count, gets a message.
- If a file was changed by hand since an entry, the walk stops there. The steps before it stand, the app reloads, and the notice names the entry and how many steps are left.
- An Undo pressed while an edit is being written waits for that edit and undoes it. If the edit wrote nothing (refused, or stopped at a preview), the Undo does nothing and says so, rather than taking back an older edit.
- Each entry is one step in VS Code's own undo. The files are saved together at the end.

### Keys right after a click

A click asks the host to select, and the answer takes a moment. Until then, Delete, Enter, F12, `I` and the menu key are about the clicked widget. What needs the widget's values waits with a notice instead: arrow keys, drags, Apply, and buttons of the widget still shown in the panel. Without an answer in 10 seconds nothing is selected.

### Small windows

Below 1000 px of width, both sidebars become icon rails. The open panel slides over the canvas as a drawer, so the canvas keeps its width. The toolbar's panel toggles open the drawers, and Esc or ✕ closes them. The saved wide layout is not touched.

### Keyboard and screen readers

`?` or the toolbar's keyboard button opens the full shortcut list, kept in `components/Shortcuts.tsx`.

| Element | How it is exposed |
|---|---|
| Tree rows | `treeitem` with level, expanded and selected state, named by widget type ("can't be changed here" when not editable) |
| Sidebar tabs | `tablist` of `tab`s with selected state; the active list is a `tabpanel`, its items `listitem` buttons |
| Menu items | `menuitem` with `aria-keyshortcuts` |
| Padding handles | `slider` with value, minimum and orientation |
| Phase text | a polite live region |
| Pending preview | a named `status` region |

A test (`polish.test.tsx`) fails if any button, tree item, menu item, radio, text field, checkbox, slider or combobox in the app has no accessible name.
