import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Entries from "./Entries.svelte";
import { stubFetch } from "../test/fetch";
import { choose, optionLabels } from "../test/select";
import { rulebook, type RulebookCourse } from "../lib/rulebook.svelte";
import type { components } from "../lib/api/schema";

type EntryWithSegments = components["schemas"]["EntryWithSegments"];

const shooters = [
  {
    id: 7,
    last_name: "Doe",
    first_name: "Jane",
    country: "SWE",
    club: "Club",
    waid: "",
    archived: false,
    classifications: {},
    wa1500_synced_at: null,
  },
  {
    id: 8,
    last_name: "Roe",
    first_name: "Rick",
    country: "SWE",
    club: "Club",
    waid: "",
    archived: false,
    classifications: {},
    wa1500_synced_at: null,
  },
];

const entry = (overrides: Partial<EntryWithSegments> = {}): EntryWithSegments => ({
  id: 1,
  match_id: 5,
  shooter_id: 7,
  category: "Pistol 1500",
  lane: 1,
  withdrawn: false,
  classification_at_match: null,
  class: null,
  club: null,
  country: null,
  remarks: null,
  segments: [
    {
      segment_number: 1,
      expected_shots: 30,
      status: "accepted",
      scorer_lane: 2,
      scorer_name: "Rick Roe",
      score: 287,
      shots_entered: 30,
      x: 0,
      "10": 0,
      "9": 0,
      "8": 0,
      "7": 0,
      "0": 0,
      miss: 0,
    },
    {
      segment_number: 2,
      expected_shots: 30,
      status: "open",
      scorer_lane: null,
      scorer_name: null,
      score: 0,
      shots_entered: 0,
      x: 0,
      "10": 0,
      "9": 0,
      "8": 0,
      "7": 0,
      "0": 0,
      miss: 0,
    },
  ],
  ...overrides,
});

const course = (key: string, categories: string[]) =>
  ({
    key,
    label: key,
    categories,
    segments: key === "150" ? [{ number: 1, name: "Match 1", stages: [1, 2], shots: 24 }] : [],
  }) as unknown as RulebookCourse;

function setup(
  entries: EntryWithSegments[] = [entry()],
  courseKey = "150",
  respond?: Parameters<typeof stubFetch>[0],
) {
  rulebook.courses = [
    course("150", [
      "Revolver 1500",
      "Pistol 1500",
      "Revolver Optical Sight 1500",
      "Pistol Optical Sight 1500",
    ]),
    course("40", ["Revolver 1500"]),
  ];
  const calls = stubFetch(respond);
  const reload = vi.fn(async () => {});
  const view = render(Entries, { matchId: 5, course: courseKey, entries, shooters, reload });
  return { calls, reload, view, user: userEvent.setup() };
}

afterEach(() => vi.restoreAllMocks());

describe("Entries", () => {
  it("offers only the categories the course allows when adding and editing", async () => {
    const { user } = setup([entry({ category: "Revolver 1500" })], "40");
    expect(await optionLabels(user, "Entry category")).toEqual(["Revolver 1500"]);
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(await optionLabels(user, "Move category")).toEqual(["Revolver 1500"]);
  });

  it("renders entries as a semantic list of cards without a table", () => {
    setup([entry()], "150");
    expect(screen.queryByRole("table")).toBeNull();
    const list = screen.getByRole("list", { name: "Entries" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByRole("group", { name: "Lane 1 Match 1" })).toBeTruthy();
    expect(within(items[0]).getByRole("group", { name: "Lane 1 Segment 2" })).toBeTruthy();
  });

  it("hides decorative status glyphs in the ring-count dialog from assistive technology", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog)
        .getByText(/30 to go/)
        .querySelector('[aria-hidden="true"]')?.textContent,
    ).toBe("⚠");
    const x = within(dialog).getByLabelText("X");
    await user.clear(x);
    await user.type(x, "30");
    expect(
      within(dialog)
        .getByText(/Shots match/)
        .querySelector('[aria-hidden="true"]')?.textContent,
    ).toBe("✓");
    await user.clear(x);
    await user.type(x, "35");
    expect(
      within(dialog)
        .getByText(/5 too many/)
        .querySelector('[aria-hidden="true"]')?.textContent,
    ).toBe("⚠");
  });

  it("keeps the current category of a legacy entry selectable when editing", async () => {
    const { user } = setup([entry({ category: "Pistol 1500" })], "40");
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(await optionLabels(user, "Move category")).toEqual(["Pistol 1500", "Revolver 1500"]);
  });

  it("falls back to the first allowed category when the course changes", async () => {
    const { view, user } = setup([], "150");
    await choose(user, "Entry category", "Pistol Optical Sight 1500");
    await view.rerender({ course: "40" });
    expect(await optionLabels(user, "Entry category")).toEqual(["Revolver 1500"]);
    expect(screen.getByRole("combobox", { name: "Entry category" }).textContent).toContain(
      "Revolver 1500",
    );
  });

  it("labels each segment as Accepted or Open", () => {
    setup();
    const item = within(screen.getByRole("list", { name: "Entries" }))
      .getAllByRole("listitem")
      .find((el) => el.textContent?.includes("Jane Doe"))!;
    expect(within(item).getByText("Accepted")).toBeTruthy();
    expect(within(item).getByText("Open")).toBeTruthy();
  });

  it("shows scores and tells scored-but-unlocked segments from untouched ones", () => {
    const segment = (n: number, status: "open" | "accepted", score: number, shots: number) => ({
      segment_number: n,
      expected_shots: 30,
      status,
      scorer_lane: null,
      scorer_name: null,
      score,
      shots_entered: shots,
      x: 0,
      "10": 0,
      "9": 0,
      "8": 0,
      "7": 0,
      "0": 0,
      miss: 0,
    });
    setup([
      entry({
        segments: [
          segment(1, "accepted", 287, 30),
          segment(2, "open", 295, 30),
          segment(3, "open", 0, 0),
        ],
      }),
    ]);
    const item = within(screen.getByRole("list", { name: "Entries" }))
      .getAllByRole("listitem")
      .find((el) => el.textContent?.includes("Jane Doe"))!;
    expect(within(item).getByText("Accepted")).toBeTruthy();
    expect(within(item).getByText("287")).toBeTruthy();
    expect(within(item).getByText("Scored, not locked")).toBeTruthy();
    expect(within(item).getByText("295")).toBeTruthy();
    expect(within(item).getAllByText("Open")).toHaveLength(1);
    expect(within(item).getAllByText("pts")).toHaveLength(2);
  });

  it("unlocks a locked segment and reloads", async () => {
    const { calls, reload, user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 1: Unlock" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/matches/5/entries/1/segments/1/unlock",
    ]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("corrects the frozen classification and class of an entry", async () => {
    const frozen = entry({
      club: "Club",
      country: "SWE",
      classification_at_match: { value: 0, name: "Unclassified" },
      class: { value: 4, name: "Master" },
    });
    const { calls, user } = setup([frozen]);
    expect(screen.getByText("Unclassified / Master")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Correct class for Jane Doe" }));
    await choose(user, "Classification at match", "Expert");
    await choose(user, "Class", "Expert");
    await user.click(screen.getByRole("button", { name: "Save class" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "PUT /api/matches/5/entries/1/classification",
    ]);
    expect(calls[0].body).toEqual({ classification_at_match: 3, class: 3 });
  });

  it("sets remarks without touching lane or category", async () => {
    const { calls, user } = setup([entry({ remarks: "Late" })]);
    expect(screen.getByText("Late")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit remarks for Jane Doe" }));
    const input = screen.getByRole("textbox", { name: "Remarks for Jane Doe" });
    await user.clear(input);
    await user.type(input, "Changed pistol");
    await user.click(screen.getByRole("button", { name: "Save remarks" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["PUT /api/matches/5/entries/1"]);
    expect(calls[0].body).toEqual({ category: "Pistol 1500", lane: 1, remarks: "Changed pistol" });
  });

  it("offers no class correction before the entry is frozen", () => {
    setup();
    expect(screen.queryByRole("button", { name: /Correct class/ })).toBeNull();
  });

  it("locks an open segment", async () => {
    const { calls, user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Lock" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/matches/5/entries/1/segments/2/lock",
    ]);
  });

  it("overwrites counts and locks the segment when asked", async () => {
    const { calls, user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    const x = screen.getByLabelText("X");
    await user.clear(x);
    await user.type(x, "30");
    await user.click(screen.getByRole("button", { name: "Save and lock" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "PUT /api/matches/5/entries/1/segments/2",
      "POST /api/matches/5/entries/1/segments/2/lock",
    ]);
    expect(calls[0].body).toEqual({ x: 30, 10: 0, 9: 0, 8: 0, 7: 0, 0: 0, miss: 0 });
  });

  it("shows the entered total against the expected shots", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    expect(screen.getByText("30 to go", { exact: false })).toBeTruthy();
    const x = screen.getByLabelText("X");
    await user.clear(x);
    await user.type(x, "30");
    expect(screen.getByText("Shots match", { exact: false })).toBeTruthy();
    await user.type(x, "1");
    expect(screen.getByText("271 too many", { exact: false })).toBeTruthy();
  });

  it("edits counts in a modal dialog named after the shooter and segment, focusing the first input", async () => {
    const { user } = setup();
    const edit = screen.getByRole("button", { name: "Lane 1 segment 2: Edit" });
    await user.click(edit);
    const dialog = screen.getByRole("dialog", { name: "Jane Doe, Segment 2" });
    expect(document.activeElement).toBe(within(dialog).getByLabelText("X"));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(edit);
  });

  it("shows stored counts read-only and pre-fills the inputs", async () => {
    const stored = entry({
      segments: [
        {
          ...entry().segments[0],
          status: "open",
          score: 280,
          shots_entered: 30,
          x: 2,
          "10": 20,
          "9": 8,
        },
      ],
    });
    const { user } = setup([stored]);
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 1: Edit" }));
    const dialog = screen.getByRole("dialog", { name: /^Jane Doe, / });
    const previous = within(dialog).getByRole("region", { name: "Stored counts" });
    expect(previous.textContent).toContain("X 2");
    expect(previous.textContent).toContain("10 20");
    expect(previous.textContent).toContain("9 8");
    expect(previous.textContent).toContain("30 / 30");
    expect(previous.textContent).toContain("Open");
    expect(within(dialog).queryByText("No counts entered yet")).toBeNull();
    expect((within(dialog).getByLabelText("X") as HTMLInputElement).value).toBe("2");
    expect((within(dialog).getByLabelText("10") as HTMLInputElement).value).toBe("20");
    expect((within(dialog).getByLabelText("9") as HTMLInputElement).value).toBe("8");
  });

  it("notices changed stored counts without touching the inputs", async () => {
    const stored = entry({
      segments: [{ ...entry().segments[0], status: "open", "10": 30 }, entry().segments[1]],
    });
    const { user, view } = setup([stored]);
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 1: Edit" }));
    const dialog = screen.getByRole("dialog", { name: /^Jane Doe, / });
    await user.clear(within(dialog).getByLabelText("10"));
    await user.type(within(dialog).getByLabelText("10"), "25");
    expect(within(dialog).queryByText("Stored counts changed since you opened this")).toBeNull();

    const changed = entry({
      segments: [{ ...stored.segments[0], "10": 28, "9": 2 }, stored.segments[1]],
    });
    await view.rerender({ entries: [changed] });
    expect(within(dialog).getByText("Stored counts changed since you opened this")).toBeTruthy();
    expect((within(dialog).getByLabelText("10") as HTMLInputElement).value).toBe("25");
    expect(within(dialog).getByRole("region", { name: "Stored counts" }).textContent).toContain(
      "10 28",
    );
  });

  it("does not notice a reload that leaves the stored counts unchanged", async () => {
    const { user, view } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 1: Edit" }));
    await view.rerender({ entries: [entry()] });
    expect(screen.queryByText("Stored counts changed since you opened this")).toBeNull();
  });

  it("says no counts were entered for a segment without counts", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Jane Doe, Segment 2" });
    expect(within(dialog).getByText("No counts entered yet")).toBeTruthy();
    expect((within(dialog).getByLabelText("X") as HTMLInputElement).value).toBe("0");
  });

  it("does not submit when Enter is pressed in an input", async () => {
    const { calls, user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    await user.type(screen.getByLabelText("X"), "3{Enter}");
    expect(calls).toEqual([]);
    expect(screen.getByRole("dialog", { name: "Jane Doe, Segment 2" })).toBeTruthy();
  });

  it("closes on Cancel", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  describe("unsaved changes guard", () => {
    const openEdit = async () => {
      const ctx = setup();
      await ctx.user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
      return ctx;
    };
    const dialogEl = () => screen.getByRole("dialog", { name: "Jane Doe, Segment 2" });
    const closers = [
      [
        "Cancel",
        async (u: ReturnType<typeof userEvent.setup>) =>
          u.click(screen.getByRole("button", { name: "Cancel" })),
      ],
      [
        "Close button",
        async (u: ReturnType<typeof userEvent.setup>) =>
          u.click(screen.getByRole("button", { name: "Close" })),
      ],
      ["Esc", async (u: ReturnType<typeof userEvent.setup>) => u.keyboard("{Escape}")],
    ] as const;

    it.each(closers)("%s closes a clean dialog immediately", async (_n, close) => {
      const { user } = await openEdit();
      await close(user);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each(closers)("%s on a dirty dialog asks before discarding", async (_n, close) => {
      const { user } = await openEdit();
      const x = screen.getByLabelText("X");
      await user.clear(x);
      await user.type(x, "3");
      await close(user);
      const dialog = dialogEl();
      expect(within(dialog).getByText("Discard changes?")).toBeTruthy();
      await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
      expect(within(dialog).queryByText("Discard changes?")).toBeNull();
      expect((within(dialog).getByLabelText("X") as HTMLInputElement).value).toBe("3");
      await close(user);
      await user.click(within(dialogEl()).getByRole("button", { name: "Discard" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("treats reverting to the original counts as clean", async () => {
      const { user } = await openEdit();
      const x = screen.getByLabelText("X");
      await user.clear(x);
      await user.type(x, "4");
      await user.clear(x);
      await user.type(x, "0");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("closes after a successful save", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    await user.click(screen.getByRole("button", { name: "Save counts" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open with inputs kept and the error inside the dialog when saving fails", async () => {
    const { user } = setup([entry()], "150", () => ({
      status: 422,
      body: { error: "invalid input" },
    }));
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    const x = screen.getByLabelText("X");
    await user.clear(x);
    await user.type(x, "5");
    await user.click(screen.getByRole("button", { name: "Save and lock" }));
    const dialog = screen.getByRole("dialog", { name: "Jane Doe, Segment 2" });
    expect(within(dialog).getByRole("alert").textContent?.trim()).toBe("invalid input");
    expect((within(dialog).getByLabelText("X") as HTMLInputElement).value).toBe("5");
  });

  it("saves counts without locking", async () => {
    const { calls, user } = setup();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 2: Edit" }));
    await user.click(screen.getByRole("button", { name: "Save counts" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "PUT /api/matches/5/entries/1/segments/2",
    ]);
  });

  it.each([
    ["Withdraw", "POST", "/api/matches/5/entries/1/withdraw"],
    ["Remove", "DELETE", "/api/matches/5/entries/1"],
  ])("asks before %s and only sends when confirmed", async (label, method, path) => {
    const { calls, user } = setup();
    await user.click(screen.getByRole("button", { name: label }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: label }));
    expect(screen.getByRole("dialog").textContent).toContain("Jane Doe");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: `${label} entry` }),
    );
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`${method} ${path}`]);
  });

  it("marks withdrawn entries in text", () => {
    setup([entry({ withdrawn: true })]);
    expect(screen.getByText("Withdrawn")).toBeTruthy();
  });
});

describe("Entries awaiting acceptance", () => {
  const awaiting = () =>
    entry({
      segments: [
        {
          segment_number: 1,
          expected_shots: 30,
          status: "awaiting_acceptance",
          scorer_lane: 2,
          scorer_name: "Rick Roe",
          score: 287,
          shots_entered: 30,
          x: 0,
          "10": 0,
          "9": 0,
          "8": 0,
          "7": 0,
          "0": 0,
          miss: 0,
        },
      ],
    });

  it("accepts a segment that awaits acceptance", async () => {
    const { calls, reload, user } = setup([awaiting()]);
    expect(screen.getByText("Awaiting acceptance")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Lane 1 segment 1: Accept" }));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/matches/5/entries/1/segments/1/accept",
    ]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("offers no accept for an accepted segment", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Lane 1 segment 1: Accept" })).toBeNull();
  });

  it("imports a shooter from WA1500 inside the picker and selects it for the entry", async () => {
    const imported = {
      id: 11,
      last_name: "Anderson",
      first_name: "Mike",
      country: "SWE",
      club: "Alpha",
      waid: "W100",
    };
    const calls = stubFetch((c) => {
      if (c.path === "/api/shooters" && c.method === "GET") return { body: { shooters: [] } };
      if (c.path === "/api/wa1500/search")
        return {
          body: {
            results: [
              {
                waid: "W100",
                first_name: "Mike",
                last_name: "Anderson",
                country: "SWE",
                club: "Alpha",
              },
            ],
          },
        };
      if (c.path === "/api/shooters/import")
        return { status: 201, body: { id: 11, action: "created" } };
      if (c.path === "/api/shooters/11") return { body: imported };
      return { status: 201, body: {} };
    });
    render(Entries, {
      matchId: 5,
      course: "150",
      entries: [],
      shooters,
      reload: vi.fn(async () => {}),
    });
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "ande");
    await user.click(await screen.findByRole("option", { name: "Search WA1500 / add new" }));
    expect((screen.getByRole("textbox", { name: "Search WA1500" }) as HTMLInputElement).value).toBe(
      "ande",
    );
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(screen.getByRole("button", { name: "Import Mike Anderson" }));
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: "Shooter" }) as HTMLInputElement).value).toBe(
        "Mike Anderson",
      ),
    );
    expect(screen.queryByRole("textbox", { name: "Search WA1500" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add entry" }));
    const post = calls.find((c) => c.method === "POST" && c.path === "/api/matches/5/entries");
    expect(post?.body).toMatchObject({ shooter_id: 11 });
  });

  it("explains an archived shooter and offers an inline unarchive", async () => {
    const calls = stubFetch((c) => {
      if (c.path === "/api/shooters" && c.method === "GET")
        return { body: { shooters: [shooters[0]] } };
      if (c.path === "/api/matches/5/entries")
        return { status: 409, body: { error: "shooter_archived" } };
      return { body: { ...shooters[0] } };
    });
    render(Entries, {
      matchId: 5,
      course: "150",
      entries: [],
      shooters,
      reload: vi.fn(async () => {}),
    });
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "Doe");
    await user.click(await screen.findByRole("option", { name: /Jane Doe/ }));
    await user.click(screen.getByRole("button", { name: "Add entry" }));
    expect(await screen.findByText(/This shooter is archived/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Unarchive" }));
    await waitFor(() => expect(screen.queryByText(/This shooter is archived/)).toBeNull());
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/shooters/7/unarchive")).toBe(
      true,
    );
  });

  it("focuses the first invalid field when Add entry validation fails", async () => {
    stubFetch(() => ({ body: { shooters } }));
    render(Entries, {
      matchId: 5,
      course: "150",
      entries: [],
      shooters,
      reload: vi.fn(async () => {}),
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add entry" }));
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Shooter" }));
  });

  it("skips input autofocus in the counts dialog on coarse-pointer devices", async () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: false } as MediaQueryList);
    try {
      const { user } = setup();
      await user.click(screen.getByRole("button", { name: "Lane 1 segment 1: Edit" }));
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog)
          .getAllByRole("spinbutton")
          .includes(document.activeElement as never),
      ).toBe(false);
    } finally {
      window.matchMedia = original;
    }
  });
});
