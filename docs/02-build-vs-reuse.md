# 02 — Build vs Reuse

## What Flutter already gives us

| Foundation | What it does | Why it's not enough on its own |
|---|---|---|
| **Flutter Inspector** | Identifies widgets, their runtime hierarchy and their source creation locations (needs widget-creation tracking, which is on by default in debug builds) | Inspection only. No visual manipulation |
| **Flutter Property Editor** | Changes some constructor arguments and writes them to source | Limited with complex objects: `EdgeInsets`, `Color`, `TextStyle` |
| **Flutter Widget Previewer** | Real Flutter widget previews in VS Code and the browser | Needs explicit preview definitions and has trouble with native plugins, so it can't run arbitrary existing screens |

> ⚠️ The plan says the Widget Previewer is "stable from Flutter 3.47". Check this against the docs for the SDK you actually install (see OPEN_QUESTIONS).

## What we must build

1. **A visual manipulation layer.** Canvas, selection, handles, property controls.
2. **A source transformation engine.** Safe AST edits for complex values (`EdgeInsets`, `Color`, `TextStyle`, alignment, sizing, child reordering).
3. **A runtime-to-source mapping layer.** Telling apart a runtime instance, its source declaration, and a shared component definition.
4. **Edit transactions.** Validate → diff → apply → diagnostics → hot reload → confirm.

## Decision

**Reuse** Flutter's inspector, VM Service, daemon and analyzer. **Build** the missing manipulation and transformation layers.

This is far more realistic than writing a Flutter IDE or rendering engine from scratch.
