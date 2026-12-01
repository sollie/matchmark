import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Wa1500Import from "./Wa1500Import.svelte";
import { stubFetch, type Call } from "../test/fetch";

const hit = {
  waid: "W100",
  first_name: "Mike",
  last_name: "Anderson",
  country: "SWE",
  club: "Alpha",
};
const saved = {
  id: 5,
  last_name: "Anderson",
  first_name: "Mike",
  country: "SWE",
  club: "Alpha",
  waid: "W100",
  archived: false,
};
const other = { ...saved, id: 9, waid: "", club: "Beta" };

function setup(
  respond: (call: Call) => { status?: number; body?: unknown } | undefined,
  extra: Record<string, unknown> = {},
) {
  const calls = stubFetch((call) => {
    if (call.path === "/api/shooters/5" || call.path === "/api/shooters/9")
      return { body: call.path.endsWith("9") ? other : saved };
    return respond(call);
  });
  const onsaved = vi.fn();
  const onclose = vi.fn();
  render(Wa1500Import, { onsaved, onclose, ...extra });
  return { calls, onsaved, onclose, user: userEvent.setup() };
}

async function search(user: ReturnType<typeof userEvent.setup>, text = "anderson") {
  await user.type(screen.getByRole("textbox", { name: "Search WA1500" }), text);
  await user.click(screen.getByRole("button", { name: "Search" }));
}

describe("Wa1500Import", () => {
  it("searches only when the button is pressed", async () => {
    const { user, calls } = setup((c) =>
      c.path === "/api/wa1500/search" ? { body: { results: [hit] } } : undefined,
    );
    await user.type(screen.getByRole("textbox", { name: "Search WA1500" }), "anderson");
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("button", { name: "Import Mike Anderson" })).toBeTruthy();
    expect(calls[0].search).toContain("q=anderson");
  });

  it("focuses the search box and does not search while empty", async () => {
    const { calls } = setup(() => undefined);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search WA1500" })),
    );
    expect(calls).toHaveLength(0);
  });

  it("skips autofocus on coarse-pointer devices", async () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: false } as MediaQueryList);
    try {
      setup(() => undefined);
      await waitFor(() =>
        expect(document.activeElement).not.toBe(
          screen.getByRole("textbox", { name: "Search WA1500" }),
        ),
      );
    } finally {
      window.matchMedia = original;
    }
  });

  it("searches on mount when opened with a query", async () => {
    const calls = stubFetch((c) =>
      c.path === "/api/wa1500/search" ? { body: { results: [hit] } } : undefined,
    );
    render(Wa1500Import, { query: "anderson", onsaved: vi.fn() });
    expect(await screen.findByRole("button", { name: "Import Mike Anderson" })).toBeTruthy();
    expect(calls[0].search).toContain("q=anderson");
  });

  it("searches when Enter is pressed in the box", async () => {
    const { user, calls } = setup((c) =>
      c.path === "/api/wa1500/search" ? { body: { results: [hit] } } : undefined,
    );
    await user.type(screen.getByRole("textbox", { name: "Search WA1500" }), "anderson{Enter}");
    expect(await screen.findByRole("button", { name: "Import Mike Anderson" })).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it("imports, reports the saved shooter and closes in single mode", async () => {
    const { user, calls, onsaved, onclose } = setup((c) =>
      c.path === "/api/wa1500/search"
        ? { body: { results: [hit] } }
        : { status: 201, body: { id: 5, action: "created" } },
    );
    await search(user);
    const importButton = await screen.findByRole("button", { name: "Import Mike Anderson" });
    await user.click(importButton);
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ id: 5 })));
    expect(onclose).toHaveBeenCalled();
    const post = calls.find((c) => c.path === "/api/shooters/import");
    expect(post?.body).toEqual(hit);
  });

  it("stays open and badges imported hits in multi mode", async () => {
    const secondHit = { ...hit, waid: "W200", first_name: "Sara", last_name: "Lind" };
    const { user, onsaved, onclose } = setup(
      (c) =>
        c.path === "/api/wa1500/search"
          ? { body: { results: [hit, secondHit] } }
          : { status: 201, body: { id: 5, action: "created" } },
      { multi: true },
    );
    await search(user);
    await user.click(await screen.findByRole("button", { name: "Import Mike Anderson" }));
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ id: 5 })));
    expect(onclose).not.toHaveBeenCalled();
    expect(screen.getByText("Imported")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import Sara Lind" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onclose).toHaveBeenCalled();
  });

  it("lets the admin update a name-matching candidate inline inside the dialog", async () => {
    let imports = 0;
    const { user, calls, onsaved } = setup((c) => {
      if (c.path === "/api/wa1500/search") return { body: { results: [hit] } };
      imports++;
      return imports === 1
        ? { status: 409, body: { error: "name_conflict", candidates: [other] } }
        : { status: 200, body: { id: 9, action: "updated" } };
    });
    await search(user);
    await user.click(screen.getByRole("button", { name: "Import Mike Anderson" }));
    const dialog = await screen.findByRole("dialog", { name: "Name already exists" });
    await user.click(
      within(dialog).getByRole("button", { name: /Update Mike Anderson · no WAID · Beta/ }),
    );
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ id: 9 })));
    const resend = calls.filter((c) => c.path === "/api/shooters/import")[1];
    expect(resend.body).toEqual({ ...hit, update_shooter_id: 9 });
  });

  it("creates a new shooter after a conflict", async () => {
    let imports = 0;
    const { user, calls } = setup((c) => {
      if (c.path === "/api/wa1500/search") return { body: { results: [hit] } };
      imports++;
      return imports === 1
        ? { status: 409, body: { error: "name_conflict", candidates: [other] } }
        : { status: 201, body: { id: 5, action: "created" } };
    });
    await search(user);
    await user.click(screen.getByRole("button", { name: "Import Mike Anderson" }));
    await user.click(await screen.findByRole("button", { name: "Create new shooter" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === "/api/shooters/import")).toHaveLength(2),
    );
    expect(calls.filter((c) => c.path === "/api/shooters/import")[1].body).toEqual({
      ...hit,
      create_new: true,
    });
  });

  it("falls back to manual entry when WA1500 is unavailable", async () => {
    const { user, calls, onsaved } = setup((c) =>
      c.path === "/api/wa1500/search"
        ? { status: 503, body: { error: "wa1500 unavailable" } }
        : { status: 201, body: { id: 5 } },
    );
    await search(user);
    expect((await screen.findByRole("alert")).textContent).toContain("wa1500 unavailable");
    await user.type(screen.getByRole("textbox", { name: "Last name" }), "anderson");
    await user.type(screen.getByRole("textbox", { name: "First name" }), "mIKE");
    await user.type(screen.getByRole("textbox", { name: "Country" }), "SWE");
    await user.type(screen.getByRole("textbox", { name: "Club" }), "Alpha");
    await user.click(screen.getByRole("button", { name: "Save shooter" }));
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ id: 5 })));
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/shooters")?.body).toEqual({
      last_name: "ANDERSON",
      first_name: "Mike",
      country: "SWE",
      club: "Alpha",
      waid: "",
    });
  });

  it("offers manual entry tab when nothing is found and supports keyboard tab switching", async () => {
    const { user } = setup(() => ({ body: { results: [] } }));
    await search(user, "nobody");
    expect(await screen.findByText("No WA1500 results")).toBeTruthy();
    const waTab = screen.getByRole("tab", { name: "WA1500 register" });
    waTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Manual entry" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("textbox", { name: "Last name" })).toBeTruthy();
  });

  it("asks to unarchive a matched archived shooter and then imports", async () => {
    let imports = 0;
    const { user, calls, onsaved } = setup((c) => {
      if (c.path === "/api/wa1500/search") return { body: { results: [hit] } };
      if (c.path === "/api/shooters/5/unarchive") return { body: { ...saved } };
      imports++;
      return imports === 1
        ? {
            status: 409,
            body: { error: "shooter_archived", shooter: { ...saved, archived: true } },
          }
        : { status: 200, body: { id: 5, action: "updated" } };
    });
    await search(user);
    await user.click(screen.getByRole("button", { name: "Import Mike Anderson" }));
    const alert = await screen.findByText(/matched an archived shooter/);
    expect(alert).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Unarchive" }));
    await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ id: 5 })));
    expect(calls.map((c) => `${c.method} ${c.path}`).filter((c) => c.includes("/5"))).toEqual([
      "POST /api/shooters/5/unarchive",
      "GET /api/shooters/5",
    ]);
    expect(calls.filter((c) => c.path === "/api/shooters/import")).toHaveLength(2);
  });

  it("labels an existing WAID hit as Re-import", async () => {
    const { user } = setup((c) => {
      if (c.path === "/api/wa1500/search") return { body: { results: [{ ...hit, exists: true }] } };
      return { status: 200, body: { id: 5, action: "updated" } };
    });
    await search(user);
    const btn = await screen.findByRole("button", { name: "Re-import Mike Anderson" });
    expect(btn.textContent?.trim()).toBe("Re-import");
  });

  it("imports all remaining hits after confirmation in multi mode and skips conflicts for review", async () => {
    const second = {
      waid: "4001",
      first_name: "Ada",
      last_name: "Lovelace",
      country: "GBR",
      club: "London",
      exists: true,
    };
    const third = {
      waid: "4002",
      first_name: "Grace",
      last_name: "Hopper",
      country: "USA",
      club: "Navy",
    };
    const { user, onsaved, calls } = setup(
      (c) => {
        if (c.path === "/api/wa1500/search") return { body: { results: [hit, second, third] } };
        if (c.path === "/api/shooters/import") {
          const body = c.body as { waid: string };
          if (body.waid === "W100") return { status: 201, body: { id: 5, action: "created" } };
          if (body.waid === "4001") return { status: 200, body: { id: 6, action: "updated" } };
          return { status: 409, body: { error: "name_conflict", candidates: [other] } };
        }
        return { body: { ...saved, id: c.path.endsWith("/6") ? 6 : 5 } };
      },
      { multi: true },
    );
    await search(user, "club");
    await user.click(await screen.findByRole("button", { name: "Import all (3)" }));
    expect(screen.getByText("Import all 3 shooters? Existing WAIDs will be updated.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Confirm import" }));
    await waitFor(() =>
      expect(screen.getByText("Imported 2 of 3. 1 needs individual review.")).toBeTruthy(),
    );
    expect(onsaved).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Imported")).toBeTruthy();
    expect(screen.getByText("Updated")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import Grace Hopper" })).toBeTruthy();
    expect(calls.filter((c) => c.path === "/api/shooters/import")).toHaveLength(3);
  });
});
