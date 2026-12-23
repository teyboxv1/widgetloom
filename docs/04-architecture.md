# 04 — System Architecture

Five modules that can each be tested on their own:

```
1. IDE Extension Host        Commands • Workspace • Debug sessions • File ops
2. Visual Editor             React webview • selection • drag/drop • properties
3. Runtime Bridge            Flutter Inspector • VM Service • device • preview
4. Dart Transformation Engine AST matching • safe edits • validation • diffs
5. Source Sync & Hot Reload  WorkspaceEdit • analyzer diagnostics • refresh
```

## Communication flow

```
Cursor / VS Code Extension (TypeScript)
        │  postMessage            ▲
        ▼                         │
React Visual Editor (webview)     │
                                  │
Extension ── JSON-RPC / stdio ──► Dart companion process
                                   ├─ dart-runtime  ── VM Service WS ──► Running Flutter app
                                   └─ dart-code-engine (analyzer, AST edits)
Extension ── spawns ──► flutter run --machine  (owns the debug session in the MVP)
```

---

## Module A — IDE Extension Host

The coordinator. It does **not** render Flutter or transform Dart.

Responsibilities:
- Detect Flutter projects (`pubspec.yaml` with a `flutter` dependency)
- Find the Flutter SDK and connected Android devices
- Launch and manage the visual editor tab (`vscode.window.createWebviewPanel`)
- Sidebar view for the widget hierarchy (optional)
- Track the active Flutter session
- Pass messages between the webview and the Dart process
- Apply approved changes via `WorkspaceEdit`
- Undo/redo, notifications, settings, diagnostics

### First-version commands

| Command | Description |
|---|---|
| `Widgetloom: Open Editor` | Opens the visual workspace |
| `Widgetloom: Start Flutter App` | Launches the app in debug mode |
| `Widgetloom: Connect to App` | Connects to a supported running session |
| `Widgetloom: Select Widget` | Turns on widget inspection |
| `Widgetloom: Jump to Source` | Opens the matching Dart constructor |
| `Widgetloom: Preview Changes` | Shows the code diff |
| `Widgetloom: Apply Changes` | Applies the edit to the source file |
| `Widgetloom: Refresh Preview` | Updates the canvas |

## Module B — Flutter Runtime Bridge (Dart CLI)

- `package:vm_service` → VM Service protocol
- `package:dtd` → Tooling daemon (after the MVP)
- Talks to the extension over JSON-RPC/stdio

**MVP session strategy:** Widgetloom launches the app itself with `flutter run --machine`. That gives a documented, machine-readable stream: the `app.debugPort` event (VM Service URI) and the `app.restart` command (hot reload/restart).

**Later:** attach to sessions started by the Dart-Code extension. Don't depend on private Dart-Code APIs in v1.

## Module C — Source Mapping Engine

The central problem: **which Dart constructor produced the widget the user clicked?**

The Inspector gives widget trees plus `creationLocation` (file, line, column) when widget-creation tracking is on.

```ts
interface WidgetRecord {
  runtimeId: string;           // inspector object id (instance)
  widgetType: string;
  parentRuntimeId?: string;
  children: string[];
  source?: {
    file: string;
    line: number;
    column: number;
    startOffset?: number;
    endOffset?: number;
  };
  bounds?: { x: number; y: number; width: number; height: number };
  editable: boolean;
  unsupportedReason?: string;
}
```

### Three identities that must stay separate

| Identity | Example | Editing meaning |
|---|---|---|
| **Runtime instance** | Item #37 of a `ListView.builder` | Select / highlight only |
| **Source declaration** | The one `ListTile(...)` constructor in the builder | Editing it affects **all** instances |
| **Shared component definition** | A custom `AppButton` used on 12 screens | Edit the definition, or override at the call site |

## Module D — Dart Transformation Engine (the core IP)

Built first. Uses `package:analyzer` to resolve the file and find the constructor. Produces **targeted source edits**, never regex, never whole-file regeneration.

Pipeline:
1. Receive a typed visual operation (e.g. `setPadding`)
2. Resolve the runtime widget → source location
3. Find and validate the matching `InstanceCreationExpression` / `MethodInvocation` AST node
4. Check that the property is safe to edit
5. Generate a minimal `SourceEdit` (offset, length, replacement)
6. Return the diff → the extension applies it via `WorkspaceEdit`
7. Validate with diagnostics → trigger hot reload

Example: padding 12 → 20 should produce exactly:

```diff
 Padding(
-  padding: const EdgeInsets.all(12),
+  padding: const EdgeInsets.all(20),
   child: ElevatedButton(
```

It must keep comments, callbacks, imports, state management and unrelated formatting.

> Note: unresolved/unknown Dart code (e.g. `Padding` written without `new`) parses as a `MethodInvocation`, not an `InstanceCreationExpression`, unless the file is **resolved**. Always work on resolved units.

## Module E — Source Sync & Hot Reload

- Apply through `WorkspaceEdit`, so it integrates with VS Code undo and dirty buffers
- Before applying, check that the document version matches the one the edit was computed against
- Run analyzer diagnostics on the edited file
- Send `app.restart` with `fullRestart: false`
- Confirm that the runtime updated (re-fetch the widget tree / screenshot)
