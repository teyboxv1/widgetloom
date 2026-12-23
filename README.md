# Widgetloom

A visual editor for **existing** Flutter apps that runs inside Cursor and VS Code. You edit the UI in a Figma-like canvas, and Widgetloom writes small, targeted changes into your real Dart source.

> **Status:** beta, Windows only. Formerly called FlutterCanvas.
>
> **Licence:** source-available under [PolyForm Shield 1.0.0](LICENSE.md). You can use, read and change it, but you can't use it to offer a competing product. Credits for the software it includes are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## The one-sentence thesis

Click a widget in the running app → Widgetloom finds the Dart constructor that built it → applies a small AST-based edit → hot reload shows the result. Nothing else in the file changes.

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
- **Device:** Android emulator + physical Android devices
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

Widgetloom is an independent project. It isn't made or endorsed by Google. Flutter and the related logo are trademarks of Google LLC.
