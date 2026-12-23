import { build } from "esbuild";
import { globSync } from "node:fs";

const production = process.argv.includes("--production");

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode", "mocha"],
  sourcemap: !production,
  minify: production,
  logLevel: "warning",
};

await build({ ...common, entryPoints: ["src/extension.ts"], outfile: "out/extension.js" });

if (!production) {
  await build({
    ...common,
    entryPoints: globSync("src/test/**/*.ts"),
    outdir: "out/test",
    outbase: "src/test",
    external: [...common.external, "@vscode/test-electron"],
  });
}
