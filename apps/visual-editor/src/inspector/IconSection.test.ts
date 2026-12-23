import { describe, expect, it } from "vitest";
import { searchIcons } from "./IconSection";

const names = ["add", "add_circle", "coffee", "coffee_maker", "local_cafe", "free_breakfast", "home", "home_filled"];

describe("searchIcons", () => {
  it("lists the first names with no query", () => {
    expect(searchIcons(names, "", 3)).toEqual(["add", "add_circle", "coffee"]);
  });
  it("puts names that start with the query first, shortest first", () => {
    expect(searchIcons(names, "coffee")).toEqual(["coffee", "coffee_maker"]);
    expect(searchIcons(names, "cafe")).toEqual(["local_cafe"]);
  });
  it("matches every word, with spaces or underscores", () => {
    expect(searchIcons(names, "home filled")).toEqual(["home_filled"]);
    expect(searchIcons(names, "add_circle")).toEqual(["add_circle"]);
    expect(searchIcons(names, "zzz")).toEqual([]);
  });
});
