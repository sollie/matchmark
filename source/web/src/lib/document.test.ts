import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

const html = readFileSync("index.html", "utf8");

describe("entry HTML document", () => {
  it("uses uppercase DOCTYPE and declares color-scheme and text-scale metadata", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toMatch(/<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/);
    expect(html).toMatch(/<meta\s+name="text-scale"\s+content="scale"\s*\/?>/);
  });

  it("loads the pre-paint theme bootstrap as a blocking external script with no inline scripts", () => {
    expect(html).toMatch(/<script\s+src="\/theme-init\.js"><\/script>/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });
});

describe("pre-paint theme bootstrap script", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.head.querySelector('meta[name="color-scheme"]')?.remove();
  });

  function runBootstrap() {
    const meta = document.createElement("meta");
    meta.name = "color-scheme";
    meta.content = "light dark";
    document.head.appendChild(meta);
    const script = readFileSync("public/theme-init.js", "utf8");
    new Function(script)();
    return meta;
  }

  it("applies stored light mode to data-theme and meta color-scheme", () => {
    localStorage.setItem("matchmark-theme", "light");
    const meta = runBootstrap();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(meta.getAttribute("content")).toBe("light");
  });

  it("applies stored dark mode to data-theme and meta color-scheme", () => {
    localStorage.setItem("matchmark-theme", "dark");
    const meta = runBootstrap();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(meta.getAttribute("content")).toBe("dark");
  });

  it("keeps light dark and leaves data-theme unset when no valid mode is stored", () => {
    const meta = runBootstrap();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(meta.getAttribute("content")).toBe("light dark");
  });
});
