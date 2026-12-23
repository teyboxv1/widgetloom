import { expect, it } from "vitest";
import { lineCount } from "./lineCount";

it("says what the diff shows", () => {
  expect(lineCount({ changedLines: 2, addedLines: 1, removedLines: 1 })).toBe("+1 −1");
  expect(lineCount({ changedLines: 5, addedLines: 5, removedLines: 0 })).toBe("+5");
  expect(lineCount({ changedLines: 0, addedLines: 0, removedLines: 0 })).toBe("0 lines");
  // From a host that only sends the total.
  expect(lineCount({ changedLines: 1 })).toBe("1 line");
});
