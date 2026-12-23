# 10 — MVP Specification

**MVP definition:** the first installable version that can update Dart code through a visual interface.

## Checklist (0/22)

### Project & runtime
- [ ] Detect existing Flutter project
- [ ] Detect Flutter SDK
- [ ] Launch Android debug session
- [ ] Connect to VM Service
- [ ] Display widget hierarchy

### Visual selection
- [ ] Select widget from tree
- [ ] Show widget properties
- [ ] Jump to source
- [ ] Display Android screenshot
- [ ] Highlight supported widget bounds

### Editing
- [ ] Edit padding
- [ ] Edit width and height
- [ ] Edit basic colors
- [ ] Edit text size and weight
- [ ] Edit alignment
- [ ] Preview Dart diff
- [ ] Apply and undo changes

### Quality
- [ ] Run Dart diagnostics
- [ ] Trigger hot reload
- [ ] Handle failed edits
- [ ] Preserve unrelated code
- [ ] Support light/dark IDE themes

## Supported widgets in the MVP

`Padding`, `SizedBox`, `Container`, `Text`, `ElevatedButton` / `TextButton` / `OutlinedButton`, `Row`, `Column`, `Align`, `Center`.

Everything else: **inspect only**, with an `unsupportedReason`.
