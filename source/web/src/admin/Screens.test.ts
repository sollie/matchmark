import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Screens from "./Screens.svelte";
import { stubFetch, type Call } from "../test/fetch";

const screenRow = {
  id: 3,
  name: "Gate",
  match_id: null,
  online: true,
  last_seen_at: "2026-01-01T00:00:00Z",
};
const matches = [{ id: 7, name: "Club match", date: "2026-01-01", course: "40", status: "draft" }];

function setup(
  respond?: (
    call: Call,
  ) =>
    { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }> | undefined,
) {
  const calls = stubFetch((call) => {
    const custom = respond?.(call);
    if (custom) return custom;
    if (call.path === "/api/screens" && call.method === "GET")
      return { body: { screens: [screenRow] } };
    if (call.path === "/api/screens/assignable-matches") return { body: { matches } };
    if (call.path === "/api/screens/stream") return { status: 401 };
    return { body: screenRow };
  });
  render(Screens);
  return { calls, user: userEvent.setup() };
}

describe("Screens", () => {
  it("lists screens with online state and assigns a match", async () => {
    const { calls, user } = setup();
    expect(await screen.findByText("Gate")).toBeTruthy();
    expect(screen.getByText("Online")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Match for Gate"), "7");
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT" && c.path === "/api/screens/3")?.body).toEqual({
        match_id: 7,
      }),
    );
  });

  it("approves a pending code", async () => {
    const { calls, user } = setup();
    await screen.findByText("Gate");
    await user.type(screen.getByLabelText("Pending code"), "ABC234");
    await user.click(screen.getByRole("button", { name: "Approve screen" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/screens/approve")?.body).toEqual({
        code: "ABC234",
        name: "",
      }),
    );
  });

  it("applies a match to all screens and removes a screen", async () => {
    const { calls, user } = setup();
    await screen.findByText("Gate");
    await user.selectOptions(screen.getByLabelText("Match for all screens"), "7");
    await user.click(screen.getByRole("button", { name: "Apply to all screens" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/screens/assignment")?.body).toEqual({
        match_id: 7,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Remove" }));
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(within(confirmDialog).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/screens/3")).toBe(true),
    );
  });

  it("marks approve, apply-all, match assignment, and remove controls busy while in flight", async () => {
    let finishApprove!: (reply: { status?: number; body?: unknown }) => void;
    let finishAssign!: (reply: { status?: number; body?: unknown }) => void;
    let finishAll!: (reply: { status?: number; body?: unknown }) => void;
    let finishRemove!: (reply: { status?: number; body?: unknown }) => void;
    const { user } = setup((call) => {
      if (call.path === "/api/screens/approve")
        return new Promise((resolve) => {
          finishApprove = resolve;
        });
      if (call.method === "PUT" && call.path === "/api/screens/3")
        return new Promise((resolve) => {
          finishAssign = resolve;
        });
      if (call.path === "/api/screens/assignment")
        return new Promise((resolve) => {
          finishAll = resolve;
        });
      if (call.method === "DELETE" && call.path === "/api/screens/3")
        return new Promise((resolve) => {
          finishRemove = resolve;
        });
      return undefined;
    });
    await screen.findByText("Gate");

    await user.type(screen.getByLabelText("Pending code"), "ABC234");
    const approveBtn = screen.getByRole("button", { name: "Approve screen" });
    await user.click(approveBtn);
    expect(approveBtn.getAttribute("aria-busy")).toBe("true");
    expect((approveBtn as HTMLButtonElement).disabled).toBe(true);
    finishApprove({ body: screenRow });
    await waitFor(() => expect(approveBtn.getAttribute("aria-busy")).toBeNull());

    const matchSelect = screen.getByLabelText("Match for Gate") as HTMLSelectElement;
    await user.selectOptions(matchSelect, "7");
    expect(matchSelect.getAttribute("aria-busy")).toBe("true");
    expect(matchSelect.disabled).toBe(true);
    finishAssign({ body: screenRow });
    await waitFor(() => expect(matchSelect.disabled).toBe(false));

    await user.selectOptions(screen.getByLabelText("Match for all screens"), "7");
    const applyAllBtn = screen.getByRole("button", { name: "Apply to all screens" });
    await user.click(applyAllBtn);
    expect(applyAllBtn.getAttribute("aria-busy")).toBe("true");
    expect((applyAllBtn as HTMLButtonElement).disabled).toBe(true);
    finishAll({ body: {} });
    await waitFor(() => expect(applyAllBtn.getAttribute("aria-busy")).toBeNull());

    const removeBtn = screen.getByRole("button", { name: "Remove" });
    await user.click(removeBtn);
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(within(confirmDialog).getByRole("button", { name: "Remove" }));
    expect(removeBtn.getAttribute("aria-busy")).toBe("true");
    expect((removeBtn as HTMLButtonElement).disabled).toBe(true);
    finishRemove({ status: 204 });
    await waitFor(() => expect(removeBtn.getAttribute("aria-busy")).toBeNull());
  });
});
