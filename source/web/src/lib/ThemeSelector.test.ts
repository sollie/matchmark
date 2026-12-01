import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubMatchMedia } from "../test/matchMedia";

const media = stubMatchMedia(true);
const { default: ThemeSelector } = await import("./ThemeSelector.svelte");
const { setTheme } = await import("./theme.svelte");

describe("ThemeSelector", () => {
  let meta: HTMLMetaElement;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    meta = document.createElement("meta");
    meta.name = "color-scheme";
    meta.content = "light dark";
    document.head.appendChild(meta);
    media.setDark(true);
    setTheme("auto");
  });

  afterEach(() => {
    meta.remove();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("shows the active system scheme in the Auto label and updates live on matchMedia changes", async () => {
    render(ThemeSelector);

    expect(screen.getByRole("radio", { name: "Auto (Dark)" })).toBeTruthy();

    media.setDark(false);
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: "Auto (Light)" })).toBeTruthy();
    });

    media.setDark(true);
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: "Auto (Dark)" })).toBeTruthy();
    });
  });

  it("updates meta color-scheme when switching between Light, Dark, and Auto", async () => {
    media.setDark(false);
    render(ThemeSelector);

    await fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(meta.getAttribute("content")).toBe("dark");

    await fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(meta.getAttribute("content")).toBe("light");

    await fireEvent.click(screen.getByRole("radio", { name: "Auto (Light)" }));
    expect(meta.getAttribute("content")).toBe("light dark");
  });
});
