import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import ClubSettings from "./ClubSettings.svelte";
import { stubFetch } from "../test/fetch";

describe("ClubSettings", () => {
  it("requires confirmation before removing the club logo", async () => {
    let hasLogo = true;
    const calls = stubFetch((call) => {
      if (call.path === "/api/club" && call.method === "GET")
        return {
          body: {
            name: "Club",
            has_logo: hasLogo,
            version: 1,
            unclassified_class: "Master",
            default_range_id: null,
          },
        };
      if (call.path === "/api/ranges" && call.method === "GET") return { body: { ranges: [] } };
      if (call.path === "/api/club/logo" && call.method === "DELETE") {
        hasLogo = false;
        return { status: 204 };
      }
      return { body: {} };
    });

    const user = userEvent.setup();
    render(ClubSettings);
    const removeButton = await screen.findByRole("button", { name: "Remove logo" });

    await user.click(removeButton);
    const dialog = await screen.findByRole("dialog");
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/club/logo")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/club/logo")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Remove logo" }));
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(within(confirmDialog).getByRole("button", { name: "Remove logo" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/club/logo")).toBe(true),
    );
  });
});
