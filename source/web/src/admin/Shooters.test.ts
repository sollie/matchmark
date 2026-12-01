import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import Shooters from "./Shooters.svelte";
import { navigate } from "../lib/router.svelte";
import { stubFetch } from "../test/fetch";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  navigate("/", true);
});

describe("Shooters", () => {
  it("labels the actions column header for screen readers", async () => {
    stubFetch(() => ({ body: { shooters: [] } }));
    render(Shooters);
    const header = await screen.findByRole("columnheader", { name: "Actions" });
    expect(header.getAttribute("scope")).toBe("col");
    expect(header.querySelector(".sr-only")?.textContent).toBe("Actions");
  });

  it("sets enterkeyhint to search on the shooter search input", () => {
    stubFetch(() => ({ body: { shooters: [] } }));
    render(Shooters);
    const input = screen.getByRole("searchbox", { name: "Search shooters" });
    expect(input.getAttribute("enterkeyhint")).toBe("search");
  });

  it("ignores Enter during IME composition and commits search on normal Enter", async () => {
    vi.useFakeTimers();
    const calls = stubFetch(() => ({ body: { shooters: [] } }));
    render(Shooters);
    const input = screen.getByRole("searchbox", { name: "Search shooters" });

    await fireEvent.input(input, { target: { value: "doe" } });

    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(window.location.search).toBe("");
    expect(calls.some((c) => c.search.includes("q=doe"))).toBe(false);

    await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(window.location.search).toBe("");
    expect(calls.some((c) => c.search.includes("q=doe"))).toBe(false);

    await fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.search).toBe("?q=doe");
    vi.useRealTimers();
    await waitFor(() => expect(calls.some((c) => c.search.includes("q=doe"))).toBe(true));
  });
});
