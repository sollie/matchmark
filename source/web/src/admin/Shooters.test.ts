import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/svelte";
import Shooters from "./Shooters.svelte";
import { stubFetch } from "../test/fetch";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Shooters", () => {
  it("labels the actions column header for screen readers", async () => {
    stubFetch(() => ({ body: { shooters: [] } }));
    render(Shooters);
    const header = await screen.findByRole("columnheader", { name: "Actions" });
    expect(header.getAttribute("scope")).toBe("col");
    expect(header.querySelector(".sr-only")?.textContent).toBe("Actions");
  });
});
