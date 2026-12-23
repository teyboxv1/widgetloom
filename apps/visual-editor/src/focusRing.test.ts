import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Keyboard focus is visible on every Tab stop and arrow step, in every theme (UX-025). */
const src = resolve(__dirname);
const css = readFileSync(join(src, "index.css"), "utf8");

/** The variables a theme block sets. */
function theme(selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(at, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/--fc-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const dark = theme(":root");
const light = { ...dark, ...theme("body.vscode-light") };

describe("focus ring", () => {
  it.each([
    ["dark", dark],
    ["light", light],
  ])("stands out from everything it is drawn on: %s", (_, t) => {
    for (const on of ["canvas", "sidebar", "toolbar", "input", "selected", "hover", "secondary"]) expect(contrast(t.focus, t[on]), on).toBeGreaterThanOrEqual(3);
    expect(contrast(t["focus-on-primary"], t.primary), "primary").toBeGreaterThanOrEqual(3);
  });

  it("high contrast uses VS Code's own focus colour", () => {
    const hc = theme("body.vscode-high-contrast-light");
    expect(hc.focus).toBe("var(--vscode-focusBorder)");
    expect(hc["focus-on-primary"]).toBe("var(--vscode-editor-background)");
  });

  it("is outside every layer, so `outline-none` can't take it away", () => {
    const rule = css.indexOf("*:focus-visible,");
    const before = css.slice(0, rule).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rule).toBeGreaterThan(0);
    expect(before.split("{").length).toBe(before.split("}").length);
    expect(css.slice(rule, css.indexOf("}", rule))).toContain("outline: 2px solid var(--fc-focus)");
  });

  it("no component builds or removes its own", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith(".tsx") && !n.includes(".test.") ? [join(dir, n)] : []));
    expect(files(src).filter((f) => /focus-visible:(outline|ring)|!outline-none|outline-none!/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
