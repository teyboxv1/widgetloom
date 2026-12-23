import { expect, it } from "vitest";
import { diffLines } from "./DiffView";

it("prints what the parser makes of two files", () => {
  const diff = "--- a/lib/a.dart\n+++ b/lib/a.dart\n@@ -3,3 +3,3 @@\n a\n--- removed\n+++ added\n b\n--- a/lib/b.dart\n+++ b/lib/b.dart\n@@ -1 +1 @@\n-x\n+y\n";
  expect(diffLines(diff)).toMatchInlineSnapshot(`
    [
      {
        "kind": "file",
        "text": "lib/a.dart",
      },
      {
        "kind": "place",
        "text": "Line 3",
      },
      {
        "kind": "same",
        "text": " a",
      },
      {
        "kind": "removed",
        "text": "--- removed",
      },
      {
        "kind": "added",
        "text": "+++ added",
      },
      {
        "kind": "same",
        "text": " b",
      },
      {
        "kind": "file",
        "text": "lib/b.dart",
      },
      {
        "kind": "place",
        "text": "Line 1",
      },
      {
        "kind": "removed",
        "text": "-x",
      },
      {
        "kind": "added",
        "text": "+y",
      },
    ]
  `);
});
