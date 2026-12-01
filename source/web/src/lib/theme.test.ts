import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubMatchMedia } from "../test/matchMedia";

describe("theme mode state", () => {
  let meta: HTMLMetaElement;

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    meta = document.createElement("meta");
    meta.name = "color-scheme";
    meta.content = "light dark";
    document.head.appendChild(meta);
  });

  afterEach(() => {
    meta.remove();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    vi.unstubAllGlobals();
  });

  it("synchronizes data-theme, meta color-scheme, and localStorage on setTheme", async () => {
    stubMatchMedia(false);
    const { theme, setTheme } = await import("./theme.svelte");

    expect(theme.value).toBe("auto");
    expect(meta.getAttribute("content")).toBe("light dark");

    setTheme("dark");
    expect(theme.value).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(meta.getAttribute("content")).toBe("dark");
    expect(localStorage.getItem("matchmark-theme")).toBe("dark");

    setTheme("light");
    expect(theme.value).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(meta.getAttribute("content")).toBe("light");
    expect(localStorage.getItem("matchmark-theme")).toBe("light");

    setTheme("auto");
    expect(theme.value).toBe("auto");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(meta.getAttribute("content")).toBe("light dark");
    expect(localStorage.getItem("matchmark-theme")).toBeNull();
  });

  it("syncs Mode across tabs via storage events", async () => {
    stubMatchMedia(false);
    const { theme } = await import("./theme.svelte");

    window.dispatchEvent(new StorageEvent("storage", { key: "other-key", newValue: "dark" }));
    expect(theme.value).toBe("auto");
    expect(meta.getAttribute("content")).toBe("light dark");

    window.dispatchEvent(new StorageEvent("storage", { key: "matchmark-theme", newValue: "dark" }));
    expect(theme.value).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(meta.getAttribute("content")).toBe("dark");

    window.dispatchEvent(new StorageEvent("storage", { key: "matchmark-theme", newValue: null }));
    expect(theme.value).toBe("auto");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(meta.getAttribute("content")).toBe("light dark");

    window.dispatchEvent(
      new StorageEvent("storage", { key: "matchmark-theme", newValue: "light" }),
    );
    expect(theme.value).toBe("light");

    window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    expect(theme.value).toBe("auto");
    expect(meta.getAttribute("content")).toBe("light dark");
  });

  it("tracks system prefers-color-scheme live without clearing an explicit Mode override", async () => {
    const media = stubMatchMedia(true);
    const { theme, systemScheme, setTheme } = await import("./theme.svelte");

    expect(systemScheme.value).toBe("dark");

    setTheme("light");
    media.setDark(false);
    expect(systemScheme.value).toBe("light");
    expect(theme.value).toBe("light");
    expect(localStorage.getItem("matchmark-theme")).toBe("light");

    media.setDark(true);
    expect(systemScheme.value).toBe("dark");
    expect(theme.value).toBe("light");
  });
});
