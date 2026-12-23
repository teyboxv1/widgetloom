import * as fs from "node:fs";
import * as path from "node:path";
import Mocha from "mocha";

/** FC_SUITE picks the test file: "extension" (default) or "dartcode". */
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: "tdd", color: true, timeout: 120_000 });
  const suite = process.env.FC_SUITE || "extension";
  for (const f of fs.readdirSync(__dirname).filter((f) => f === `${suite}.test.js`)) {
    mocha.addFile(path.join(__dirname, f));
  }
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} test(s) failed`)) : resolve()));
  });
}
