import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Wa1500Import from "./Wa1500Import.svelte";
import type { Wa1500Client, Shooter, Wa1500Shooter } from "../lib/wa1500Import.svelte";

const hit: Wa1500Shooter = {
  waid: "W100",
  first_name: "Mike",
  last_name: "Anderson",
  country: "SWE",
  club: "Alpha",
  exists: false,
};

const saved: Shooter = {
  id: 5,
  last_name: "Anderson",
  first_name: "Mike",
  country: "SWE",
  club: "Alpha",
  waid: "W100",
  archived: false,
  classifications: {},
  wa1500_synced_at: null,
};

function createClient(overrides: Partial<Wa1500Client> = {}): Wa1500Client {
  return {
    search: vi.fn(async () => ({ kind: "ok" as const, results: [hit] })),
    importShooter: vi.fn(async () => ({
      kind: "saved" as const,
      shooter: saved,
      action: "created" as const,
    })),
    unarchive: vi.fn(async () => ({ kind: "ok" as const })),
    createShooter: vi.fn(async () => ({ kind: "ok" as const, shooter: saved })),
    ...overrides,
  };
}

describe("Wa1500Import", () => {
  it("focuses the search box on fine-pointer devices and skips autofocus on coarse-pointer devices", async () => {
    const client = createClient();
    const { unmount } = render(Wa1500Import, { onsaved: vi.fn(), client });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search WA1500" })),
    );
    expect(client.search).not.toHaveBeenCalled();
    unmount();

    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: false } as MediaQueryList);
    try {
      render(Wa1500Import, { onsaved: vi.fn(), client });
      await waitFor(() =>
        expect(document.activeElement).not.toBe(
          screen.getByRole("textbox", { name: "Search WA1500" }),
        ),
      );
    } finally {
      window.matchMedia = original;
    }
  });

  it("wires search submit, hit rendering, and single import to the workflow", async () => {
    const client = createClient({
      search: vi.fn(async () => ({
        kind: "ok" as const,
        results: [{ ...hit, exists: true }],
      })),
    });
    const onsaved = vi.fn();
    const onclose = vi.fn();
    render(Wa1500Import, { onsaved, onclose, client });
    const user = userEvent.setup();

    await user.type(screen.getByRole("textbox", { name: "Search WA1500" }), "anderson{Enter}");
    const btn = await screen.findByRole("button", { name: "Re-import Mike Anderson" });
    await user.click(btn);
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(saved));
    expect(onclose).toHaveBeenCalled();
  });

  it("renders conflict and archived branch views and dispatches choices", async () => {
    const candidate: Shooter = { ...saved, id: 9, waid: "", club: "Beta" };
    const archived: Shooter = { ...saved, archived: true };
    const importShooter = vi
      .fn()
      .mockResolvedValueOnce({ kind: "conflict" as const, candidates: [candidate] })
      .mockResolvedValueOnce({ kind: "archived" as const, shooter: archived })
      .mockResolvedValueOnce({
        kind: "saved" as const,
        shooter: saved,
        action: "updated" as const,
      });
    const client = createClient({ importShooter });
    const onsaved = vi.fn();
    render(Wa1500Import, { query: "anderson", onsaved, client });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Import Mike Anderson" }));
    const conflictDialog = await screen.findByRole("dialog", { name: "Name already exists" });
    await user.click(
      within(conflictDialog).getByRole("button", { name: /Update Mike Anderson · no WAID · Beta/ }),
    );
    expect(await screen.findByText(/matched an archived shooter/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Unarchive" }));
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(saved));
  });

  it("supports keyboard tab switching and manual shooter submission", async () => {
    const client = createClient();
    const onsaved = vi.fn();
    render(Wa1500Import, { onsaved, client });
    const user = userEvent.setup();

    const waTab = screen.getByRole("tab", { name: "WA1500 register" });
    waTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Manual entry" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    await user.type(screen.getByRole("textbox", { name: "Last name" }), "anderson");
    await user.type(screen.getByRole("textbox", { name: "First name" }), "Mike");
    await user.type(screen.getByRole("textbox", { name: "Country" }), "SWE");
    await user.type(screen.getByRole("textbox", { name: "Club" }), "Alpha");
    await user.click(screen.getByRole("button", { name: "Save shooter" }));
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(saved));
  });

  it("renders multi-mode bulk import confirmation and summary", async () => {
    const second: Wa1500Shooter = { ...hit, waid: "W200", first_name: "Sara", last_name: "Lind" };
    const client = createClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [hit, second] })),
    });
    const onsaved = vi.fn();
    const onclose = vi.fn();
    render(Wa1500Import, { query: "club", multi: true, onsaved, onclose, client });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Import all (2)" }));
    await user.click(screen.getByRole("button", { name: "Confirm import" }));
    expect(await screen.findByText("Imported 2 shooters.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onclose).toHaveBeenCalled();
  });
});
