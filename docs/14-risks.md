# 14 — Engineering Risks

| Risk | Severity | Mitigation |
|---|---|---|
| A runtime widget can't be mapped to a single source location | 🔴 Critical | Validate source tracking; fall back to read-only |
| An AST edit changes unrelated behavior | 🔴 Critical | Minimal patches, golden fixtures, diagnostics, undo |
| A Flutter version changes Inspector internals | 🟠 High | Adapter layer, supported-version matrix |
| Device preview and widget bounds drift out of sync | 🟠 High | Frame IDs, geometry validation, resync |
| Dragging produces invalid constraint layouts | 🟠 High | Only allow operations that make sense for the parent layout |
| Existing IDE debugger conflicts with a second session | 🟠 High | MVP owns its own session; supported attach path later |
| Theme/state values mistaken for literals | 🟠 High | Analyse where each property's value comes from; guarded edits |
| Extension gets slow in large repos | 🟡 Medium | Lazy tree loading; analysis in a separate process |

## Security

- Runtime bridge stays on the machine (VM Service bound to localhost)
- File operations limited to the selected workspace
- Respect VS Code **Workspace Trust** (disable in untrusted workspaces)
- Strict webview **Content Security Policy** (nonce scripts, no remote origins, `localResourceRoots` restricted)
- Webview messages are validated against the protocol schema; the webview never sends raw file paths for writing

## Version compatibility

- Pin `package:analyzer` and test it against the supported Dart SDK versions (the analyzer's API changes often between major versions)
- Don't rely on internal Flutter or Dart-Code APIs without a compatibility adapter
- Publish a `docs/compatibility.md` matrix: Flutter SDK × Dart SDK × VS Code × Cursor
