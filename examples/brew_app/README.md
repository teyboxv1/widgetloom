# Brew

A realistic coffee-ordering app for exercising Widgetloom: a menu home screen (header, search, promo banner in a `Stack`, category chips, repeated drink cards), a product detail screen and an order screen, with a bottom navigation bar.

Most values are literals, so Widgetloom can edit them. A few come from `BrewColors` in `lib/theme.dart`, so Widgetloom should show them as theme-driven and refuse literal edits. The drink cards and chips are built in loops, so they are inspect-only.

Device session (from the repository root, with an emulator running):

```
pnpm --filter widgetloom build
FC_EXAMPLE=brew_app FC_E2E_DEVICE=emulator-5554 node apps/vscode-extension/out/test/runTests.js
```

The suite works on a temporary copy: this folder is never edited. Screenshots and a timing report go to `planning/evidence/brew/`.
