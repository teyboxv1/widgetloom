# 09 — Development Roadmap

Rough estimates for **one experienced developer with AI coding help**. These are planning numbers, not commitments.

| Phase | Duration | Name | Key deliverables |
|---|---|---|---|
| **0** | 1 wk | Feasibility & technical PoC | Standalone Dart program edits one `ElevatedButton`/`Padding` property via AST; minimal patch; unit tests; analyzer compatibility confirmed |
| **1** | 1 wk | IDE extension foundation | TS extension, React webview, project + SDK detection, commands, Dart process RPC; installable dev VSIX |
| **2** | 2 wks | Flutter runtime inspection | Launch app, VM Service connection, live widget tree, source locations, jump-to-source, reliable mapping |
| **3** | 2 wks | Visual property editing + code sync | Padding, dimensions, colors, alignment, text props; history; diffs; hot reload. **First end-to-end loop** ⭐ |
| **4** | 2–3 wks | Live preview + direct manipulation | Streaming, coordinate mapping, drag handles, snapping guides, layout-aware reorder |
| **5** | 3 wks | Visual editor redesign | Layers / canvas / inspector rebuild, direct manipulation of padding, size, flex and spacing, insert palette, transactions and preview-before-apply (5A–5G, done 2026-12-20) |
| **6** | 2 wks | Edit coverage | Shared (repeated) widget editing, text content, icons, corner radius, scroll padding, fill sizes, common Material properties; measured on Brew (BREW_COVERAGE.md) |
| **7** | 7–8 wks | Studio (STUDIO_PLAN.md, replaces the old Phase 7) | Move widgets between parents, inspector redesign, design tokens, Screens / Components / Theme sidebar, component canvas on `@Preview` (with size / text-scale / dark / RTL previews), insert library, create components (S1–S8). Layout-error checks move to later |
| **8** | 2 wks | Reliability, compatibility, beta | Real-repo testing, SDK version matrix, error recovery; private beta + docs |
| **9** | Later | AI + commercial features | Natural-language edits, design suggestions, layout restructuring, team features (Pro) |

**Total to private beta: ~24–26 weeks** (the Phase 5 redesign added about 3 weeks to the original 12–14, the coverage phase 2 more, and the Studio phase about 5 more than the old Phase 7).

## Milestones

- **M0 (end of Phase 0):** The AST engine changes padding 12→20 with a one-line diff. Tests pass.
- **M1 (end of Phase 3):** The first serious milestone. Visual edit → Dart file → hot reload works inside the IDE.
- **M2 (end of Phase 4):** It feels like a usable Figma-style canvas for supported layouts.
- **M3 (end of Phase 8):** Private beta.

Phases 4–8 turn something that technically works into something people want to use.
