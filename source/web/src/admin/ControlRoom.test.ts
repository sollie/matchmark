import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import ControlRoom from "./ControlRoom.svelte";
import { stubFetch, type Call } from "../test/fetch";

const roomData = {
  current_segment: 1,
  can_start_next: true,
  can_accept_all: true,
  lanes: [
    {
      entry_id: 11,
      lane: 1,
      shooter_name: "Ada Lovelace",
      scorer_name: "Grace Hopper",
      status: "awaiting_acceptance" as const,
      disputed: false,
      disputes: 0,
      paired: true,
      connected: true,
    },
  ],
};

function setup(
  respond?: (
    call: Call,
  ) =>
    { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }> | undefined,
) {
  const calls = stubFetch((call) => {
    const custom = respond?.(call);
    if (custom) return custom;
    if (call.path === "/api/matches/5/control-room") return { body: roomData };
    return { status: 204 };
  });
  render(ControlRoom, {
    props: { matchId: 5, course: "40", version: 1, changed: vi.fn().mockResolvedValue(undefined) },
  });
  return { calls, user: userEvent.setup() };
}

describe("ControlRoom", () => {
  it("marks Start next segment, Accept all, Accept, and Unlock busy while in flight", async () => {
    let finishNext!: (reply: { status?: number; body?: unknown }) => void;
    let finishAcceptAll!: (reply: { status?: number; body?: unknown }) => void;
    let finishAccept!: (reply: { status?: number; body?: unknown }) => void;
    let finishUnlock!: (reply: { status?: number; body?: unknown }) => void;
    const { calls, user } = setup((call) => {
      if (call.path === "/api/matches/5/next-segment")
        return new Promise((resolve) => {
          finishNext = resolve;
        });
      if (call.path === "/api/matches/5/accept-all")
        return new Promise((resolve) => {
          finishAcceptAll = resolve;
        });
      if (call.path === "/api/matches/5/entries/11/segments/1/accept")
        return new Promise((resolve) => {
          finishAccept = resolve;
        });
      if (call.path === "/api/matches/5/entries/11/segments/1/unlock")
        return new Promise((resolve) => {
          finishUnlock = resolve;
        });
      return undefined;
    });

    const nextBtn = await screen.findByRole("button", { name: "Start next segment" });
    await user.click(nextBtn);
    expect(nextBtn.getAttribute("aria-busy")).toBe("true");
    expect((nextBtn as HTMLButtonElement).disabled).toBe(true);
    await user.click(nextBtn);
    expect(calls.filter((c) => c.path === "/api/matches/5/next-segment")).toHaveLength(1);
    finishNext({ status: 204 });
    await waitFor(() => expect(nextBtn.getAttribute("aria-busy")).toBeNull());

    const acceptAllBtn = screen.getByRole("button", { name: "Accept all" });
    await user.click(acceptAllBtn);
    expect(acceptAllBtn.getAttribute("aria-busy")).toBe("true");
    expect((acceptAllBtn as HTMLButtonElement).disabled).toBe(true);
    finishAcceptAll({ status: 204 });
    await waitFor(() => expect(acceptAllBtn.getAttribute("aria-busy")).toBeNull());

    const acceptBtn = screen.getByRole("button", { name: "Control room lane 1: Accept" });
    await user.click(acceptBtn);
    expect(acceptBtn.getAttribute("aria-busy")).toBe("true");
    expect((acceptBtn as HTMLButtonElement).disabled).toBe(true);
    finishAccept({ status: 204 });
    await waitFor(() => expect(acceptBtn.getAttribute("aria-busy")).toBeNull());

    const unlockBtn = screen.getByRole("button", { name: "Control room lane 1: Unlock" });
    await user.click(unlockBtn);
    expect(unlockBtn.getAttribute("aria-busy")).toBe("true");
    expect((unlockBtn as HTMLButtonElement).disabled).toBe(true);
    finishUnlock({ status: 204 });
    await waitFor(() => expect(unlockBtn.getAttribute("aria-busy")).toBeNull());
  });
});
