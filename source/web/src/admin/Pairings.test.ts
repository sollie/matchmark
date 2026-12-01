import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Pairings from "./Pairings.svelte";
import { stubFetch } from "../test/fetch";

const entries = [
  { id: 1, lane: 1, withdrawn: false },
  { id: 2, lane: 2, withdrawn: false },
] as never[];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const calls = stubFetch((call) => {
    if (call.path === "/api/matches/5/pairings" && call.method === "GET")
      return {
        body: {
          pairings: [
            { id: 1, lane: 1, revoked: false },
            { id: 2, lane: 2, revoked: true },
          ],
        },
      };
    return { body: {} };
  });
  render(Pairings, { matchId: 5, entries, finished: false });
  return { calls, user: userEvent.setup() };
}

describe("Pairings", () => {
  it("shows which devices are active and requires confirmation before revoking one", async () => {
    const { calls, user } = setup();
    expect(await screen.findByText("1 active device")).toBeTruthy();
    expect(screen.getAllByText("paired")).toHaveLength(1);
    expect(screen.getAllByText("revoked")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Revoke" }));
    const dialog = await screen.findByRole("dialog");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Revoke" }));
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(within(confirmDialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "DELETE" && c.path === "/api/matches/5/pairings/1"),
      ).toBe(true),
    );
  });

  it("marks Create pairing link busy while in flight and prevents duplicate submits", async () => {
    let resolvePair!: () => void;
    const calls = stubFetch((call) => {
      if (call.path === "/api/matches/5/pairings" && call.method === "GET")
        return { body: { pairings: [] } };
      if (call.path === "/api/matches/5/pairings" && call.method === "POST") {
        return new Promise((resolve) => {
          resolvePair = () => resolve({ status: 201, body: { lane: 1, token: "tok123" } });
        });
      }
      return { body: {} };
    });
    render(Pairings, { matchId: 5, entries, finished: false });
    const user = userEvent.setup();
    const laneSelect = (await screen.findByLabelText("Pairing lane")) as HTMLSelectElement;
    expect(laneSelect.name).toBe("lane");
    await user.selectOptions(laneSelect, "1");
    const submit = screen.getByRole("button", {
      name: "Create pairing link",
    }) as HTMLButtonElement;
    await user.click(submit);
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute("aria-busy")).toBe("true");
    await user.click(submit);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    resolvePair();
    await waitFor(() => expect(submit.disabled).toBe(false));
  });

  it("copies the issued pairing URL with temporary accessible confirmation", async () => {
    stubFetch((call) => {
      if (call.path === "/api/matches/5/pairings" && call.method === "GET")
        return { body: { pairings: [] } };
      if (call.path === "/api/matches/5/pairings" && call.method === "POST")
        return { status: 201, body: { lane: 1, token: "tok123" } };
      return { body: {} };
    });

    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);

    render(Pairings, { matchId: 5, entries, finished: false });
    await user.selectOptions(await screen.findByLabelText("Pairing lane"), "1");
    await user.click(screen.getByRole("button", { name: "Create pairing link" }));

    const input = (await screen.findByLabelText("Pairing link")) as HTMLInputElement;
    const copyButton = screen.getByRole("button", { name: "Copy link" }) as HTMLButtonElement;
    await user.click(copyButton);

    expect(writeText).toHaveBeenCalledWith(input.value);
    expect(copyButton.disabled).toBe(false);
    const status = screen.getByRole("status");
    expect(status.textContent?.trim()).toBe("Pairing link copied.");

    await vi.advanceTimersByTimeAsync(2500);
    expect(status.textContent?.trim()).toBe("");
  });

  it("surfaces accessible fallback feedback when clipboard writing fails or is unavailable", async () => {
    stubFetch((call) => {
      if (call.path === "/api/matches/5/pairings" && call.method === "GET")
        return { body: { pairings: [] } };
      if (call.path === "/api/matches/5/pairings" && call.method === "POST")
        return { status: 201, body: { lane: 1, token: "tok123" } };
      return { body: {} };
    });

    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    render(Pairings, { matchId: 5, entries, finished: false });
    await user.selectOptions(await screen.findByLabelText("Pairing lane"), "1");
    await user.click(screen.getByRole("button", { name: "Create pairing link" }));

    const copyButton = await screen.findByRole("button", { name: "Copy link" });
    await user.click(copyButton);

    const status = screen.getByRole("status");
    expect(status.textContent?.trim()).toBe("Copy failed. Select the link and copy it manually.");

    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    await user.click(copyButton);
    expect(status.textContent?.trim()).toBe("Copy failed. Select the link and copy it manually.");
  });
});
