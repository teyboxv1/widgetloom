# 07 — Repository Structure

A monorepo: a pnpm workspace for TypeScript plus Dart packages.

```
widgetloom/
├── apps/
│   ├── vscode-extension/
│   │   ├── src/
│   │   │   ├── extension.ts
│   │   │   ├── commands/
│   │   │   ├── sessions/        # flutter run --machine, device mgmt
│   │   │   ├── workspace/       # project detection, WorkspaceEdit
│   │   │   ├── webview/         # panel host, CSP, messaging
│   │   │   └── diagnostics/
│   │   └── package.json
│   └── visual-editor/
│       ├── src/
│       │   ├── components/{canvas,inspector,properties,toolbar}/
│       │   ├── features/{selection,dragging,resizing,history}/
│       │   ├── hooks/
│       │   └── stores/          # zustand
│       └── package.json
├── packages/
│   ├── protocol/                # shared TS types: VisualOperation, WidgetRecord, RPC
│   ├── dart-runtime/
│   │   ├── bin/                 # companion CLI entry (JSON-RPC stdio)
│   │   ├── lib/{vm_service,inspector,session}/
│   │   └── pubspec.yaml
│   └── dart-code-engine/
│       ├── lib/{parser,mapping,transforms,validation,diff}/
│       ├── test/
│       └── pubspec.yaml
├── examples/flutter_test_app/
├── tests/{integration,fixtures}/
├── docs/{architecture,protocol,compatibility,roadmap}.md
├── pnpm-workspace.yaml
└── README.md
```

## Why this structure

- **`dart-code-engine` works without any UI.** You can unit-test source edits against plain `.dart` fixtures. This is where the core IP lives.
- **`visual-editor` receives normalised data** (`WidgetRecord`) and never talks to Flutter protocols directly.
- **`protocol` is the contract** between all layers.
- This keeps the door open for other IDEs (JetBrains, Zed) later.

## Note

Consider a **single Dart executable** that exposes both runtime and code-engine RPC methods (two libraries, one `bin/`). That means one process to spawn and ship. Decide in Sprint 1.
