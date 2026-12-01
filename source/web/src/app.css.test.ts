import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app.css", "utf8");

describe("base stylesheet reduced-motion rules", () => {
  it("does not define a global 0.01ms prefers-reduced-motion override", () => {
    expect(css).not.toMatch(/prefers-reduced-motion\s*:\s*reduce/);
    expect(css).not.toMatch(/0\.01ms/);
  });
});
