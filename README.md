# Widgetloom

**Click it. Change it. It's in your code.**

A visual editor for the Flutter app you already have, inside VS Code and Cursor. Click a widget in your running app, change it, and Widgetloom writes a small, clean edit to your Dart code.

![Editing a Flutter app with Widgetloom](docs/media/widgetloom-demo.gif)

**[Install for VS Code](https://marketplace.visualstudio.com/items?itemName=widgetloom.widgetloom)** · **[Get it for Cursor](https://open-vsx.org/extension/widgetloom/widgetloom)** · [Report a problem](https://github.com/teyboxv1/widgetloom/issues)

In Cursor, you can also open Extensions and search for **Widgetloom**.

> Beta, Windows only for now. Free to use, with the source public under [PolyForm Shield](LICENSE.md).

## Why Widgetloom

- **Works on the app you already have.** Nothing to import, export or rebuild.
- **Writes real Dart.** It changes only the lines it needs, and leaves the rest of your file alone.
- **Shows your real app.** The canvas is your running app, not an imitation.
- **Stays on your computer.** No account, no telemetry, no server.

## What you can do

- **See opacity and most colors change as you drag**, before any code is written.
- **Edit** size, spacing, colors, text, corners, shadows and layout.
- **Type over text** right on the canvas.
- **Insert, move, wrap and delete** widgets, including several at once.
- **Check the code first**, if you like, before each change is written.
- **Undo** any change, one step at a time.

## Get started

You need 64-bit Windows and Flutter 3.44 or newer.

1. Open your Flutter project in VS Code or Cursor.
2. Press **Ctrl+Shift+P** and run **Widgetloom: Start Flutter App**.
3. Pick **Chrome**, then click any widget.

Already running your app? Use **Widgetloom: Connect to Running App**.

If it saves you time, a star helps other Flutter developers find it.

---

# For developers

Click a widget in the running app → Widgetloom finds the Dart constructor that built it → applies a small AST-based edit → hot reload shows the result.

## Core principles

1. **The source code comes first.** The Flutter repo is the only source of truth. There is no proprietary design format.
2. **Edits don't touch anything else.** Logic, architecture, comments and unrelated formatting stay as they are.
3. **It feels native to the IDE.** The canvas is a normal Cursor/VS Code editor tab.
4. **Real Flutter rendering.** The canvas shows the actual running app, not HTML imitations of widgets.
5. **Rules before AI.** Simple edits never use AI tokens.
6. **Incremental adoption.** You can open a complex existing app without migrating it.

## Documentation index

| # | Doc | What it covers |
|---|-----|----------------|
| 01 | [Product vision](docs/01-product-vision.md) | Goal, target user, IDE layout concept |
| 02 | [Build vs reuse](docs/02-build-vs-reuse.md) | What Flutter already gives us, and what we must build |
| 03 | [Tech stack](docs/03-tech-stack.md) | Technologies per layer, and what we are deliberately leaving out |
| 04 | [System architecture](docs/04-architecture.md) | The five modules, data flow, WidgetRecord model |
| 05 | [Visual operations protocol](docs/05-visual-operations-protocol.md) | Typed edit commands and the transaction pipeline |
| 06 | [Canvas strategy](docs/06-canvas-strategy.md) | Screenshot → click mapping → live stream → direct manipulation |
| 07 | [Repository structure](docs/07-repository-structure.md) | Monorepo layout and why it is split this way |
| 08 | [Source editing rules](docs/08-source-editing-rules.md) | Safety policies for every editing situation |
| 09 | [Roadmap](docs/09-roadmap.md) | Phases 0–7 with deliverables |
| 10 | [MVP spec](docs/10-mvp-spec.md) | The 22-item MVP checklist |
| 11 | [UI/UX](docs/11-ui-ux.md) | Editor layout and the UX rules that matter |
| 12 | [QA & testing](docs/12-qa-testing.md) | Test matrix, fixtures, beta acceptance metrics |
| 13 | [AI integration](docs/13-ai-integration.md) | AI comes after the rule-based engine works; token budget rules |
| 14 | [Risks](docs/14-risks.md) | Risk register, security and version compatibility |

## Target environment (first release)

- **OS:** Windows (cross-platform later)
- **Device:** Chrome, Android emulators and Android devices
- **IDE:** VS Code and Cursor (VSIX, Marketplace, Open VSX)
- **Infra:** Runs fully on your machine. No backend, accounts, database or AI.

## Build the extension

You need Node 20+, pnpm and a Flutter SDK, on Windows.

```powershell
pnpm install
dart pub get
pnpm package
```

This writes `apps/vscode-extension/widgetloom-win32-x64.vsix`. The same file installs in VS Code and Cursor with **Extensions: Install from VSIX**.

Before running the engine's tests for the first time, run `flutter pub get` in `packages/dart-code-engine/test/fixtures`.

---

## Licence

Source-available under [PolyForm Shield 1.0.0](LICENSE.md). You can use, read and change it, but you can't use it to offer a competing product. Credits for the software it includes are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

Widgetloom is an independent project. It isn't made or endorsed by Google. Flutter and the related logo are trademarks of Google LLC.
