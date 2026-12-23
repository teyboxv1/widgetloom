# 06 — Canvas Strategy

A VS Code webview is an embedded web page. Flutter does **not** automatically render a running Android app into it, so we have to bring the pixels in ourselves.

## Options

| Approach | Pros | Cons | Decision |
|---|---|---|---|
| ADB screenshots (`adb exec-out screencap -p`) | Simple, reliable | Not continuous | **MVP** |
| scrcpy stream | Real-time native preview | Needs video transport + decoding in the webview; the protocol is internal and changes between versions → isolate it behind an adapter | **Next** |
| Flutter Widget Previewer | Real Flutter rendering in the IDE | Needs explicit previews, limited with native plugins | Optional add-on mode |

Alternative to consider for screenshots: the Flutter `_flutter.screenshot` / inspector screenshot extensions, which don't depend on ADB and work on any device. Compare them in Sprint 0 (see OPEN_QUESTIONS).

## Staged implementation

### Stage 1 — Static frame + real runtime data
Screenshot shown in the editor. Widget tree from the Inspector. Select in the tree → highlight → edit → hot reload → refresh the screenshot.
**This proves the whole editing architecture.**

### Stage 2 — Click on the canvas
Coordinate mapping and hit-testing. Account for:
- device pixel ratio
- status/navigation bar insets
- scroll offsets
- orientation
- canvas zoom
- transformed widgets

Use Inspector geometry where possible. If it isn't enough, consider an optional debug-only runtime adapter. **Never rely on undocumented fields.**

### Stage 3 — Live stream
Replace manual refresh with a video bridge. Start only **after** selection and source mapping are reliable.

### Stage 4 — Direct manipulation (constrained)
- Drag to reorder children in `Row` / `Column`
- Resize widgets that have an explicit width/height
- Padding handles
- Alignment/spacing guides
- Move `Positioned` widgets inside a `Stack`

🚫 **No arbitrary X/Y positioning in normal layouts.** It produces brittle designs and fights Flutter's constraint system.
