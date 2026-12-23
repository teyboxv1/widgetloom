# 12 — Automated Quality Assurance

This product modifies developers' source code. **Reliability matters more than the number of controls.**

## Test matrix

| Category | What to verify |
|---|---|
| AST unit tests | Edit values, insert properties, keep syntax and comments intact |
| Mapping tests | A runtime widget resolves to the correct source |
| Extension tests | Open editor, project detection, messaging, file changes |
| Integration tests | Visual edit → Dart file change → hot reload |
| Regression tests | No unwanted edits or behavior changes |
| Compatibility tests | Supported Flutter/Dart versions |
| UI tests | Canvas zoom, selection, resize, RTL, responsive |
| Failure tests | Device disconnect, malformed source, stale widget IDs, unsaved changes |
| Security tests | No unauthorized commands or workspace access |

## Golden-file approach for the engine

`test/fixtures/<case>/input.dart` + `operation.json` → `expected.dart`. The test asserts a byte-exact match **and** that the diff touches only the expected lines.

## Initial test app fixtures (`examples/flutter_test_app`)

1. Login screen: `Column`, `Row`, `TextField`, `ElevatedButton`
2. Form with validation and reactive state
3. `ListView.builder` with repeated items
4. Custom design-system button
5. Arabic RTL screen
6. Tablet layout with constraints / breakpoints

Then test against a **real existing app on a separate Git branch**. Never touch production code.

## Beta acceptance metrics (engineering targets)

| Metric | Target |
|---|---|
| Correct source mapping (supported fixtures) | ≥ 95% |
| Valid source changes (supported ops) | 100% in automated regression tests |
| Unrelated Dart modifications | Zero |
| Failed transformation handling | No silent corruption |
| Undo | All supported edits reversible |
| Selection responsiveness | < 150 ms (excluding frame capture) |
| Hot reload | Succeeds after every valid edit |
| Debug data sent to third parties | None by default |

Measure on real Windows hardware + an Android emulator before publishing any benchmarks.
