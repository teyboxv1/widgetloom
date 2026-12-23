// Writes THIRD_PARTY_NOTICES.txt: the licence of everything shipped inside the extension.
// It then puts that file and LICENSE.md next to the extension, for `vsce package`.
// Needs `pnpm install`, `dart pub get` and a Flutter SDK (FLUTTER_ROOT, or `flutter` on PATH).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extension = path.join(root, "apps/vscode-extension");
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const sections = [];

function licenceText(dir, name) {
  const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|notice|copying)([.-]|$)/i.test(f)).sort();
  if (files.length === 0) throw new Error(`${name} has no licence file in ${dir}`);
  return files.map((f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n").trim()).join("\n\n");
}

// npm: the editor's runtime dependencies, and theirs. Tailwind's base styles end up in the built CSS too.
const editor = path.join(root, "apps/visual-editor");
const npm = new Map();
function addNpm(name, from) {
  let dir = fs.realpathSync(from);
  while (!fs.existsSync(path.join(dir, "node_modules", name, "package.json"))) {
    const up = path.dirname(dir);
    if (up === dir) throw new Error(`${name} is not installed`);
    dir = up;
  }
  const at = fs.realpathSync(path.join(dir, "node_modules", name));
  const pkg = json(path.join(at, "package.json"));
  const id = `${pkg.name} ${pkg.version}`;
  if (npm.has(id)) return;
  npm.set(id, { licence: pkg.license, text: licenceText(at, id) });
  for (const dep of Object.keys(pkg.dependencies ?? {})) addNpm(dep, at);
}
for (const dep of [...Object.keys(json(path.join(editor, "package.json")).dependencies), "tailwindcss"]) {
  if (!dep.startsWith("@widgetloom/")) addNpm(dep, editor);
}
for (const [id, p] of [...npm].sort(([a], [b]) => a.localeCompare(b))) sections.push([`${id} (${p.licence})`, p.text]);

// Dart: the packages compiled into the companion.
const graph = json(path.join(root, ".dart_tool/package_graph.json")).packages;
const configFile = path.join(root, ".dart_tool/package_config.json");
const config = json(configFile).packages;
const dart = new Set();
(function add(name) {
  if (dart.has(name)) return;
  dart.add(name);
  graph.find((p) => p.name === name).dependencies.forEach(add);
})("dart_runtime");
for (const name of [...dart].sort()) {
  if (name === "dart_runtime" || name === "dart_code_engine") continue;
  const uri = config.find((p) => p.name === name).rootUri;
  const dir = fileURLToPath(new URL(uri.endsWith("/") ? uri : `${uri}/`, new URL(`file:///${configFile.replace(/\\/g, "/")}`)));
  sections.push([`${name} ${graph.find((p) => p.name === name).version} (Dart package)`, licenceText(dir, name)]);
}

// The Dart runtime inside the companion, and the libraries built into it, from Flutter's own licence list.
const flutter =
  process.env.FLUTTER_ROOT ??
  (process.env.PATH ?? "").split(path.delimiter).filter((d) => fs.existsSync(path.join(d, "flutter"))).map((d) => path.dirname(d))[0];
if (!flutter) throw new Error("Flutter SDK not found: set FLUTTER_ROOT");
sections.push(["Dart SDK", fs.readFileSync(path.join(flutter, "bin/cache/dart-sdk/LICENSE"), "utf8").trim()]);
const engine = fs.readFileSync(path.join(flutter, "bin/cache/pkg/sky_engine/LICENSE"), "utf8").replace(/\r\n/g, "\n").split(/\n-{80}\n/);
for (const lib of ["dart", "boringssl", "double-conversion", "icu", "zlib"]) {
  const texts = new Set();
  for (const entry of engine) {
    const [names, ...body] = entry.trim().split("\n\n");
    if (names.split("\n").includes(lib)) texts.add(body.join("\n\n").trim());
  }
  if (texts.size === 0) throw new Error(`Flutter's licence list has no entry for ${lib}`);
  sections.push([`${lib} (in the Dart runtime)`, [...texts].join("\n\n---\n\n")]);
}

const line = "=".repeat(80);
const out = `Widgetloom includes the software below. Each part keeps its own licence.\n\n${sections.map(([title, text]) => `${line}\n${title}\n${line}\n\n${text}\n`).join("\n")}`;
fs.writeFileSync(path.join(root, "THIRD_PARTY_NOTICES.txt"), out);
for (const file of ["LICENSE.md", "THIRD_PARTY_NOTICES.txt"]) fs.copyFileSync(path.join(root, file), path.join(extension, file));
console.log(`${sections.length} notices, ${Math.round(out.length / 1024)} KB`);
