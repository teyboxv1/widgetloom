/** Phase 2: the text logic of batches, and of following widgets through source changes. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyTextEdits, composeEdits, diffOfEdits, mapOffset, offsetAt, parseWebviewToHost, positionAt, type SourceEdit } from "@widgetloom/protocol";
import { describe, expect, it } from "vitest";

const src = `Column(
  spacing: 8,
  children: [
    Text('a'),
    Text('b'),
  ],
)
`;
const swap = (text: string, from: string, to: string): SourceEdit => ({ offset: text.indexOf(from), length: from.length, replacement: to });
const at = (text: string, s: string) => text.indexOf(s);

const fixture = <T,>(name: string) => JSON.parse(readFileSync(resolve(__dirname, "../../../../packages/dart-code-engine/test/fixtures", name), "utf8")) as T;
/** [follow]: where each `Text` is before and after; -1 when it is gone. */
type EngineEdit = { name: string; before: string; edits: SourceEdit[]; follow: Record<string, number> };

describe("composeEdits", () => {
  it("gives edits of the original for steps that build on each other", () => {
    const one = swap(src, "8", "120");
    const mid = applyTextEdits(src, [one]);
    const two = swap(mid, "'b'", "'long b'");
    const mid2 = applyTextEdits(mid, [two]);
    const three = swap(mid2, "120", "12");
    const edits = composeEdits(src, [[one], [two], [three]]);
    expect(edits).toHaveLength(2);
    expect(applyTextEdits(src, edits)).toBe(applyTextEdits(mid2, [three]));
  });

  it("a step that undoes another leaves nothing", () => {
    expect(composeEdits(src, [[swap(src, "8", "9")], [swap(src.replace("8", "9"), "9", "8")]])).toEqual([]);
  });

  it("agrees with applying the steps one by one", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      let text = src;
      const steps: SourceEdit[][] = [];
      for (let i = 0; i < 4; i++) {
        const a = rnd(text.length);
        const b = a + rnd(6);
        const c = b + 1 + rnd(9);
        const step = [{ offset: a, length: Math.min(b, text.length) - a, replacement: "xy".repeat(rnd(3)) }];
        if (c < text.length) step.push({ offset: c, length: rnd(text.length - c + 1), replacement: "z".repeat(rnd(4)) });
        steps.push(step);
        text = applyTextEdits(text, step);
      }
      expect(applyTextEdits(src, composeEdits(src, steps))).toBe(text);
    }
  });
});

describe("mapOffset", () => {
  const follow = (edits: SourceEdit[], s: string) => {
    const to = mapOffset(src, edits, at(src, s));
    return to === undefined ? undefined : applyTextEdits(src, edits).slice(to, to + s.length);
  };
  it("follows a call past an edit, into a wrapper, and through a move", () => {
    expect(follow([swap(src, "Column(", "// note\nColumn(")], "Text('b')")).toBe("Text('b')");
    expect(follow([swap(src, "Text('b')", "Padding(\n  child: Text('b'),\n)")], "Text('b')")).toBe("Text('b')");
    expect(follow([swap(src, "Text('a'),\n    Text('b')", "Text('b'),\n    Text('a')")], "Text('a')")).toBe("Text('a')");
  });
  it("does not guess when the call is gone or became another", () => {
    expect(follow([swap(src, "Text('b'),", "")], "Text('b')")).toBeUndefined();
    expect(follow([swap(src, "Text('a'),\n    Text('b')", "Text('a'),\n    Text('a')")], "Text('a')")).toBeUndefined();
    expect(follow([swap(src, "Text('b')", "Icon(Icons.add)")], "Text('b')")).toBeUndefined();
  });
  it("follows a widget the formatter split, whose trailing comma came or went", () => {
    expect(follow([swap(src, "\n    Text('a'),", ""), swap(src, "],\n)", "],\n  end: Text(\n    'a',\n  )\n)")], "Text('a')")).toBe("Text(\n   ");
    // A comma inside a string is text, not layout.
    expect(follow([swap(src, "Text('a'),", ""), swap(src, "],\n)", "], x: Text('a, ))")], "Text('a')")).toBeUndefined();
  });
  // What the engine really writes; made and checked by its shared_fixtures_test.dart.
  it.each(fixture<EngineEdit[]>("engine_edits.json"))("follows every widget through the engine's own edit: $name", ({ before, edits, follow }) => {
    for (const [from, to] of Object.entries(follow)) expect(mapOffset(before, edits, Number(from))).toBe(to < 0 ? undefined : to);
    // And back again, when the edit is undone.
    const after = applyTextEdits(before, edits);
    let shift = 0;
    const undo = [...edits].sort((a, b) => a.offset - b.offset).map((e) => {
      const offset = e.offset + shift;
      shift += e.replacement.length - e.length;
      return { offset, length: e.replacement.length, replacement: before.slice(e.offset, e.offset + e.length) };
    });
    expect(applyTextEdits(after, undo)).toBe(before);
    for (const [from, to] of Object.entries(follow)) if (to >= 0) expect(mapOffset(after, undo, to)).toBe(Number(from));
  });
  it("positions and offsets agree, also with CRLF", () => {
    const crlf = src.replaceAll("\n", "\r\n");
    const position = positionAt(crlf, at(crlf, "Text('b')"));
    expect(position).toEqual({ line: 5, column: 5 });
    expect(offsetAt(crlf, position)).toBe(at(crlf, "Text('b')"));
  });
});

it("diffOfEdits shows the batch as one diff", () => {
  const { diff, changedLines, removedLines, addedLines } = diffOfEdits(src, [swap(src, "8", "12"), swap(src, "'b'", "'c'")], "main.dart");
  expect({ changedLines, removedLines, addedLines }).toEqual({ changedLines: 4, removedLines: 2, addedLines: 2 });
  expect(diff.match(/^--- /gm)).toHaveLength(1);
  expect(diff.split("\n").filter((l) => /^[-+] /.test(l))).toEqual(["-  spacing: 8,", "+  spacing: 12,", "-    Text('b'),", "+    Text('c'),"]);
});

it.each(fixture<{ name: string; before: string; after: string; removed: number; added: number; diff: string }[]>("line_diffs.json"))(
  "diffOfEdits shows and counts the same lines as the engine: $name",
  ({ before, after, removed, added, diff }) => {
    const whole = [{ offset: 0, length: before.length, replacement: after }];
    expect(diffOfEdits(before, whole, "a.dart")).toEqual({ diff, removedLines: removed, addedLines: added, changedLines: removed + added });
  },
);

it("the host accepts a batch only when each operation is valid", () => {
  const op = { type: "setSpacing", widgetId: "c", value: 4 };
  const ok = (operations: unknown, kind = "applyOperations") => parseWebviewToHost({ kind, operations }).ok;
  expect(ok([op, op])).toBe(true);
  expect(ok([op], "previewOperations")).toBe(true);
  expect(ok([])).toBe(false);
  expect(ok([op, { type: "nope" }])).toBe(false);
  expect(ok(Array(51).fill(op))).toBe(false);
  expect(ok([op, { type: "extractWidget", widgetId: "c", name: "Card" }])).toBe(false);
});
