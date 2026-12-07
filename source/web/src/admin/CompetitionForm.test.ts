import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import CompetitionForm from "./CompetitionForm.svelte";
import { stubFetch } from "../test/fetch";
import { dateGroup, dateSegment, setDate } from "../test/datePicker";
import { choose } from "../test/select";

const candidates = [
  { username: "rita", waid: "1001" },
  { username: "ola", waid: "2002" },
];

function setup(officialCandidates: { username: string; waid: string }[] = []) {
  const calls = stubFetch((call) => {
    if (call.path === "/api/ranges") return { body: { ranges: [] } };
    if (call.path === "/api/officials/candidates") {
      return { body: { candidates: officialCandidates } };
    }
    return undefined;
  });
  const saved = vi.fn();
  render(CompetitionForm, { saved, cancel: vi.fn() });
  return { calls, saved, user: userEvent.setup() };
}

const writes = (calls: ReturnType<typeof setup>["calls"]) =>
  calls.filter((c) => c.method !== "GET");

afterEach(() => vi.restoreAllMocks());

describe("CompetitionForm", () => {
  it("explains a missing name, focuses it, links the error via aria-describedby, and saves nothing", async () => {
    const { calls, saved, user } = setup();
    const nameInput = screen.getByLabelText("Competition name");
    expect(nameInput.getAttribute("aria-describedby")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Enter a competition name.");
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(nameInput.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.activeElement).toBe(nameInput);
    expect(writes(calls)).toHaveLength(0);
    expect(saved).not.toHaveBeenCalled();

    await user.type(nameInput, "Spring");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(nameInput.getAttribute("aria-describedby")).toBeNull();
  });

  it("uses ISO date pickers and rejects an end date before the start date", async () => {
    const { calls, user } = setup();
    const startGroup = dateGroup("Start date");
    const endGroup = dateGroup("End date");
    expect(startGroup.getAttribute("data-date-field-input")).toBe("");
    expect(endGroup.getAttribute("data-date-field-input")).toBe("");
    await user.type(screen.getByLabelText("Competition name"), "Spring");
    await setDate(user, "Start date", "2026-03-02");
    await setDate(user, "End date", "2026-03-01");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("End date must not be before the start date.");
    expect(endGroup.getAttribute("aria-invalid")).toBe("true");
    expect(endGroup.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.activeElement).toBe(dateSegment(endGroup, "year"));
    expect(writes(calls)).toHaveLength(0);
  });

  it("shows a busy state and prevents duplicate submits while saving", async () => {
    let resolveSave!: () => void;
    const calls = stubFetch((call) => {
      if (call.path === "/api/ranges") return { body: { ranges: [] } };
      if (call.path === "/api/officials/candidates") return { body: { candidates: [] } };
      if (call.method === "POST" && call.path === "/api/competitions") {
        return new Promise((resolve) => {
          resolveSave = () => resolve({ status: 201, body: { id: 1 } });
        });
      }
      return undefined;
    });
    const saved = vi.fn();
    render(CompetitionForm, { saved, cancel: vi.fn() });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Competition name"), "Spring");
    const submit = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await user.click(submit);
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute("aria-busy")).toBe("true");
    await user.click(submit);
    expect(writes(calls)).toHaveLength(1);
    resolveSave();
    await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
  });

  it("saves a valid competition", async () => {
    const { calls, saved, user } = setup();
    await user.type(screen.getByLabelText("Competition name"), " Spring ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(writes(calls)[0].body).toMatchObject({ name: "Spring" });
  });

  it("loads official candidates once per form and submits trimmed non-blank WAIDs", async () => {
    const { calls, saved, user } = setup(candidates);
    await screen.findByRole("combobox", { name: "Pick referee from users" });
    expect(calls.filter((c) => c.path === "/api/officials/candidates")).toHaveLength(1);
    await user.type(screen.getByLabelText("Competition name"), "Spring");
    await choose(user, "Pick referee from users", "rita (1001)");
    await user.click(screen.getByRole("button", { name: "Add referee" }));
    await user.type(screen.getByLabelText("Referee WAID 2"), "   ");
    await user.click(screen.getByRole("button", { name: "Add range officer" }));
    await user.type(screen.getByLabelText("Range officer WAID 1"), " 2002 ");
    await user.click(screen.getByRole("button", { name: "Add range officer" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(writes(calls)[0].body).toMatchObject({
      referee_waids: ["1001"],
      range_officer_waids: ["2002"],
    });
  });
});
