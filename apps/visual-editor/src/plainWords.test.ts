import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { refusalHelp } from "./refusals";

/**
 * Every text of the webview and the host that a user can read, taken from the source (UX-016, UX-017).
 * It must not name syntax tree nodes, operations, project phases or "view only". The engine's own
 * texts are held to the same words by `refusal_texts_test.dart`.
 */
const banned =
  /\b(literals?|constructors?|(positional|named) arguments?|analy[sz]e[rds]?|syntax|AST|NamedArgument|nullable|callbacks?|(un)?bounded|subtree|in scope|visual operations?|visually|inspect[- ]only|read[- ]only|view[- ]only|(not|un)[- ]?supported|not (possible|available|implemented) yet|phase \d+|out of range|root widget|source location|untrusted|trusted workspace|outside the workspace|project index)\b|children:|child:/i;

/** Written to a log, sent to a program or used as a key: never shown. */
const hidden = /(^|\.)(appendLine|trace|warn|debug|info|log|describe|querySelector(All)?|test|match|request|setProperty|register(Command)?)$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "test" ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$|^vscodeStub|Harness|^test|^catalog\.ts$|^video\.ts$/.test(name) ? [path] : [];
  });
}

// `catalog.ts` holds the Dart code the palette shows, `video.ts` what it writes to the log.
/** Sentences and labels in [path]: strings, templates (values as `…`) and text between tags. */
function texts(path: string): { text: string; at: string }[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: { text: string; at: string }[] = [];
  const add = (node: ts.Node, text: string) => {
    // One word is a key or an operation name; a class list has no capital.
    if (/\s/.test(text.trim()) && /[A-Z…]/.test(text)) found.push({ text: text.replace(/\s+/g, " ").trim(), at: `${basename(path)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}` });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isJsxAttribute(node) && node.name.getText() === "className") return;
    if (ts.isCallExpression(node) && hidden.test(node.expression.getText())) return;
    if (ts.isStringLiteralLike(node)) add(node, node.text);
    else if (ts.isJsxText(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      add(node, node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join(""));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const src = resolve(__dirname);
const host = resolve(__dirname, "../../vscode-extension/src");

describe("what a user reads", () => {
  it.each([
    ["the editor", src],
    ["VS Code", host],
  ])("%s speaks plain words", (_, dir) => {
    const all = files(dir).flatMap(texts);
    expect(all.length).toBeGreaterThan(100);
    expect(all.flatMap(({ text, at }) => (banned.test(text) ? [`${at} says "${banned.exec(text)![0]}": ${text}`] : []))).toEqual([]);
  }, 30_000);

  it("every refusal has a title in plain words", () => {
    for (const help of Object.values(refusalHelp)) {
      expect(help.title).toMatch(/^[A-Z]/);
      expect(help.title).not.toMatch(banned);
    }
  });
});
