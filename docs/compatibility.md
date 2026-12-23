# Compatibility Matrix

| Component | Tested version | Status |
|---|---|---|
| Flutter SDK | 3.44.5 stable (`f94f4fc76b`, engine `83675ed276`) | ✅ Sprint 0 |
| Dart SDK | 3.12.2 | ✅ Sprint 0 |
| `package:analyzer` | 14.5.0 (pinned `^14.5.0`) | ✅ Sprint 0 |
| `package:vm_service` | 15.4.0 | ✅ Sprint 0 |
| Daemon protocol (`flutter run --machine`) | 0.6.1 | ✅ Sprint 0 |
| Android | Emulator `Pixel_8_Pro`, x86_64 | ✅ Sprint 0 |
| Gradle / AGP / Kotlin (template) | 9.1.0 / 9.0.1 / 2.3.20 | ✅ builds |
| OS | Windows 10.0.26300 | ✅ Sprint 0 |
| Node / pnpm / TypeScript | 20+ / 11.17 / 5.9.3 | ✅ typecheck |
| VS Code / Cursor | not yet tested | ⬜ Phase 1 |

Proposed minimum for the first release: **Dart 3.12 / Flutter 3.44** (the analyzer API and dot shorthands both depend on it).
