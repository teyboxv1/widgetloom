import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { insertCode, wrapCode } from "./catalog";

it("shows exactly the code the engine writes", () => {
  // Made and checked by the engine's own shared_fixtures_test.dart.
  const engine = JSON.parse(readFileSync(resolve(__dirname, "../../../../packages/dart-code-engine/test/fixtures/palette_code.json"), "utf8"));
  expect(wrapCode).toEqual(engine.wrap);
  expect(insertCode).toEqual(engine.insert);
});
