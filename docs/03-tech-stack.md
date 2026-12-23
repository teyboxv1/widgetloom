# 03 — Technology Stack

| Layer | Technology | Responsibility |
|---|---|---|
| IDE integration | TypeScript + VS Code Extension API | Commands, panels, project detection, file editing |
| Visual editor | React + TypeScript (Vite build) | Canvas, selection, toolbar, properties |
| UI components | shadcn/ui + Radix | Consistent editor interface |
| Styling | Tailwind CSS (mapped to VS Code theme variables) | Editor layout and styling |
| Canvas interactions | SVG + HTML overlays + Pointer Events | Selection outlines, drag handles, guides |
| Editor state | Zustand | Selected widgets, edit sessions, history |
| Runtime communication | Dart VM Service (`package:vm_service`) + Flutter Inspector service extensions | Runtime widget information |
| Tool coordination | Dart Tooling Daemon (`package:dtd`) | Connecting dev tools (used after the MVP, for attaching) |
| Dart processing | `package:analyzer` | Parse and resolve source |
| Source transformations | Dart AST + targeted source edits | Update widgets safely |
| Code formatting | `dart format` (scoped to the edited range where possible) | Format modified Dart |
| Device management | Flutter CLI (`flutter run --machine`) + ADB | Run and inspect Android apps |
| Live refresh | Flutter hot reload (`app.restart` via daemon) | Reflect changes |
| Testing | Vitest + `package:test` + Flutter integration tests + `@vscode/test-electron` | Validate extension and edits |
| Package mgmt | pnpm workspaces (TS), `dart pub` workspaces (Dart) | Monorepo |
| Distribution | VSIX, VS Code Marketplace, Open VSX (needed for Cursor) | Installation |

## Deliberately excluded from the MVP

- ❌ Backend server
- ❌ Database
- ❌ User accounts / auth
- ❌ AI / LLM infrastructure
- ❌ Telemetry sent to third parties

The MVP runs **entirely on the developer's machine**.

## Why a Dart companion process (not pure TypeScript)?

The official Dart packages already do what we need (`vm_service`, `dtd`, `analyzer`). Re-implementing the Dart analyzer in TypeScript is not realistic. The extension talks to the Dart process over **JSON-RPC on stdio**.
