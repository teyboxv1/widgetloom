# 08 — Source Editing Rules

Define these policies **before** building the UI. They protect real projects.

| Situation | Expected behavior |
|---|---|
| Literal `EdgeInsets.all(12)` | Replace the literal safely |
| Existing `TextStyle(fontSize: 14)` | Update only `fontSize` |
| Property missing | Insert a valid named argument (respect trailing commas / `child` last convention) |
| `Theme.of(context)...` | Show the resolved value; **don't silently overwrite** theme usage |
| Shared design token | Offer: edit the token definition **or** override this usage |
| Value comes from a variable | Trace the declaration, or mark it as not directly editable |
| `ListView.builder` item | Explain that the edit affects **all** instances |
| Generated Dart (`*.g.dart`, `*.freezed.dart`, `// GENERATED CODE`) | Read-only by default |
| Unsupported/custom layout | Inspection allowed; direct edits disabled, with a reason |
| Concurrent source edits | Re-check the document version/content before applying |
| Failed transformation | Leave the original file as it was; show the error |

## Hard rules

1. Never use regex as the main way to edit Dart.
2. Never regenerate a whole file or widget to change one property.
3. Never modify files outside the workspace, and respect Workspace Trust.
4. Never apply an edit computed against a stale document version.
5. Every supported edit must be reversible (via VS Code undo).
6. Formatting: the code an edit writes is laid out by `dart_style`, with the file's language version and the project's `formatter:` options. Running `dart format` afterwards changes nothing in it. The **edited range** is:
   - what the edit wrote: an inserted widget; a wrapper and everything in it, or what an unwrap leaves; a moved widget with its comments; an extracted class, its call and its preview; an added parameter, field and argument;
   - the largest already formatted code around that, so formatted code stays formatted. Unformatted code around it stays byte for byte.

   A property edit that replaces a value changes only the value and never rewraps its line. One that adds or removes an argument has only the second part. A reorder moves text as it is. If the file can't be formatted (a syntax error elsewhere), the edit is written unformatted. The full definition is in `packages/dart-code-engine/lib/src/format/edited_code.dart`.
7. Comments on their own lines above a widget belong to it: they move with it, go into a wrapper above it, and an insert lands above them.
