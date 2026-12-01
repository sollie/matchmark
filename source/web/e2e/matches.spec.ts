import type { Page } from "@playwright/test";
import {
  addEntry,
  choose,
  confirmDialog,
  createMatch,
  createPairing,
  createShooter,
  entryCard,
  expect,
  openMatch,
  row,
  section,
  seedEntry,
  setCounts,
  setStatus,
  test,
  todayIso,
  uniqueName,
} from "./helpers";

test.describe("matches", () => {
  test("the spectator link in the admin nav opens in a new tab", async ({ adminPage: page }) => {
    await page.goto("/admin");
    const link = page.getByRole("navigation").getByRole("link", { name: /Spectator view/ });
    await expect(link).toHaveAttribute("href", "/");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
  });

  function segmentGroups(page: Page) {
    return section(page, "Entries and progress")
      .getByRole("list", { name: "Entries" })
      .getByRole("group", { name: /^Lane 1 / });
  }

  test("every course shows its label and one card per segment", async ({
    adminPage: page,
    admin,
    courses,
  }) => {
    expect(courses).toHaveLength(4);
    for (const course of courses) {
      await test.step(`${course.key}-shot course`, async () => {
        const name = uniqueName(`Course ${course.key}`);

        await page.goto("/admin");
        await page.getByLabel("Name").fill(name);
        await choose(page, "Course of fire", course.label);
        await page.getByRole("button", { name: "Create match" }).click();

        await expect(page.getByRole("heading", { name })).toBeVisible();
        await expect(page.getByText(course.label, { exact: false }).first()).toBeVisible();
        await expect(page.getByText("draft", { exact: true })).toBeVisible();

        const id = Number(page.url().split("/").pop());
        await seedEntry(admin, id, 1, course.categories[0]);
        await openMatch(page, id);
        const groups = segmentGroups(page);
        await expect(groups).toHaveCount(course.segments);
        const expected =
          course.segments === 6
            ? [
                "Lane 1 Match 1",
                "Lane 1 Match 2",
                "Lane 1 Match 3",
                "Lane 1 Match 4",
                "Lane 1 Match 5 · Stage 1+2",
                "Lane 1 Match 5 · Stage 3+4",
              ]
            : ["Lane 1 Stage 1+2", "Lane 1 Stage 3+4"];
        for (const [index, label] of expected.entries()) {
          await expect(groups.nth(index)).toHaveAttribute("aria-label", label);
        }

        await page.goto("/admin");
        await expect(row(page, name)).toContainText(course.label);
      });
    }
  });

  test("the date is prefilled in ISO 8601 and an invalid date is blocked", async ({
    adminPage: page,
  }) => {
    const name = uniqueName("Bad date");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Create match" }) });

    await expect(form.getByLabel("Date", { exact: true })).toHaveAttribute("type", "date");
    await expect(form.getByLabel("Date", { exact: true })).toHaveValue(todayIso());
    await form.getByLabel("Name", { exact: true }).fill(name);
    await form.getByLabel("Date", { exact: true }).fill("");
    await page.getByRole("button", { name: "Create match" }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(form.getByText("Enter a date as YYYY-MM-DD.")).toBeVisible();
    await expect(form.getByLabel("Date", { exact: true })).toBeFocused();
    await expect(row(page, name)).toHaveCount(0);

    await form.getByLabel("Date", { exact: true }).fill("2026-10-19");
    await page.getByRole("button", { name: "Create match" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByText("2026-10-19")).toBeVisible();
  });

  test("the list shows each match with its status", async ({ courses, adminPage: page, admin }) => {
    const [first, second, third] = courses;
    const draft = await createMatch(admin, {
      name: uniqueName("Listed draft"),
      date: "2026-03-01",
      course: first.key,
    });
    const active = await createMatch(admin, {
      name: uniqueName("Listed active"),
      date: "2026-03-02",
      course: second.key,
      status: "active",
    });
    const finished = await createMatch(admin, {
      name: uniqueName("Listed finished"),
      date: "2026-03-03",
      course: third.key,
      status: "finished",
    });

    await page.goto("/admin");
    const table = page.getByRole("table").first();
    const expectations = [
      { c: draft, status: "draft", course: first.label },
      { c: active, status: "active", course: second.label },
      { c: finished, status: "finished", course: third.label },
    ];
    for (const { c, status, course } of expectations) {
      const r = row(page, c.name);
      await expect(r).toHaveCount(1);
      await expect(r.getByRole("link", { name: c.name, exact: true })).toBeVisible();
      await expect(r).toContainText(c.date);
      await expect(r).toContainText(course);
      await expect(r.getByText(status, { exact: true })).toBeVisible();
      const downloads = r.getByRole("link", {
        name: /^(Results report \(\.xlsx\)|Detailed CSV|Results PDF) for /,
      });
      await expect(downloads).toHaveCount(status === "finished" ? 3 : 0);
    }
    await expect(table).toBeVisible();

    await row(page, active.name).getByRole("link", { name: active.name, exact: true }).click();
    await expect(page.getByRole("heading", { name: active.name })).toBeVisible();
  });

  test("start and finish ask for confirmation and declining changes nothing", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    await openMatch(page, match.id);
    await expect(page.getByRole("heading", { name: match.name })).toBeVisible();

    await page.getByRole("button", { name: "Start match" }).click();
    await decide(page, "Start match", false, "Start this match?");
    await expect(page.getByText("draft", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start match" })).toBeVisible();

    await page.getByRole("button", { name: "Start match" }).click();
    await decide(page, "Start match", true, "Entries are then frozen");
    await expect(page.getByText("active", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Finish match" }).click();
    await decide(page, "Finish match", false, "Finish this match?");
    await expect(page.getByText("active", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Finish match" }).click();
    await decide(page, "Finish match", true, "All pairings are revoked");
    await expect(page.getByText("finished", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Start match|Finish match/ })).toHaveCount(0);
  });

  test("an active match without hits returns to draft, takes a late entry and restarts", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    await seedEntry(admin, match.id, 1);
    await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    await openMatch(page, match.id);

    await page.getByRole("button", { name: "Back to draft" }).click();
    await expect(confirmDialog(page)).toContainText(
      "Return this match to draft? Devices will show “not started” and spectators won't see the match until you start it again. Only possible while no hits are entered.",
    );
    await confirmDialog(page).getByRole("button", { name: "Back to draft" }).click();
    await expect(page.getByText("draft", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to draft" })).toHaveCount(0);

    const late = await createShooter(admin);
    await addEntry(admin, match.id, late.id, 3);
    await page.reload();
    await expect(entryCard(page, late.last_name)).toBeVisible();

    await page.getByRole("button", { name: "Start match" }).click();
    await confirmDialog(page).getByRole("button", { name: "Start match" }).click();
    await expect(page.getByText("active", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to draft" })).toBeVisible();
  });

  test("back to draft is hidden once hits are entered", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const { entryId } = await seedEntry(admin, match.id, 1);
    await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, entryId, 1, { "10": course.segmentOneShots });
    await openMatch(page, match.id);
    await expect(page.getByRole("button", { name: "Finish match" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to draft" })).toHaveCount(0);
  });

  test("a finished match shows revoked pairings and refuses new entries", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    await seedEntry(admin, match.id, 1);
    await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    await createPairing(admin, match.id, 1);
    const extra = await createShooter(admin);

    await openMatch(page, match.id);
    const pairings = section(page, "Scorer pairing");
    await expect(pairings.getByRole("row", { name: /paired/ })).toHaveCount(1);

    await page.getByRole("button", { name: "Finish match" }).click();
    await confirmDialog(page).getByRole("button", { name: "Finish match", exact: true }).click();
    await expect(page.getByText("finished", { exact: true })).toBeVisible();

    await expect(pairings.getByText("Match finished. Pairings are revoked.")).toBeVisible();
    await page.reload();
    await expect(pairings.getByRole("row", { name: /revoked/ })).toHaveCount(1);
    await expect(pairings.getByRole("button", { name: "Revoke" })).toHaveCount(0);

    await expect(page.getByRole("form", { name: "Add entry" })).toHaveCount(0);
    const refused = await admin.post(`/api/matches/${match.id}/entries`, {
      data: { shooter_id: extra.id, category: "Revolver 1500", lane: 3 },
    });
    expect(refused.status()).toBe(409);
    await expect(entryCard(page, extra.last_name)).toHaveCount(0);
  });

  test("a draft match can be edited", async ({ courses, adminPage: page, admin }) => {
    const [original, target] = courses;
    const match = await createMatch(admin, { date: "2026-03-01", course: original.key });
    const name = uniqueName("Renamed");
    await openMatch(page, match.id);

    await page.getByRole("button", { name: "Edit match" }).click();
    const form = page.getByRole("form", { name: "Edit match" });
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Date").fill("2026-10-19");
    await choose(page, "Course of fire", target.label, form);
    await form.getByRole("button", { name: "Save" }).click();

    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByText("2026-10-19")).toBeVisible();
    await expect(page.getByText(target.label, { exact: false }).first()).toBeVisible();

    await seedEntry(admin, match.id, 1, target.categories[0]);
    await openMatch(page, match.id);
    await expect(segmentGroups(page)).toHaveCount(target.segments);

    await page.goto("/admin");
    const listed = row(page, name);
    await expect(listed).toContainText("2026-10-19");
    await expect(listed).toContainText(target.label);
  });

  test("an invalid date is blocked when editing", async ({ adminPage: page, admin }) => {
    const match = await createMatch(admin);
    await openMatch(page, match.id);

    await page.getByRole("button", { name: "Edit match" }).click();
    const form = page.getByRole("form", { name: "Edit match" });
    await expect(form.getByLabel("Date")).toHaveAttribute("type", "date");
    await form.getByLabel("Date").fill("");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByText("Enter a date as YYYY-MM-DD.")).toBeVisible();
    await expect(form.getByLabel("Date")).toBeFocused();
    await expect(page.getByRole("heading", { name: match.name })).toBeVisible();
  });

  test("the course is locked once an entry exists", async ({ courses, adminPage: page, admin }) => {
    const [locked] = courses;
    const match = await createMatch(admin, { course: locked.key });
    await seedEntry(admin, match.id, 1);
    const name = uniqueName("Entered");
    await openMatch(page, match.id);

    await page.getByRole("button", { name: "Edit match" }).click();
    const form = page.getByRole("form", { name: "Edit match" });
    await expect(form.getByLabel("Course of fire")).toBeDisabled();
    await expect(
      form.getByText("The course cannot change once the match has entries."),
    ).toBeVisible();
    await form.getByLabel("Name").fill(name);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByText(locked.label, { exact: false }).first()).toBeVisible();
  });

  test("an active or finished match can only be renamed", async ({ adminPage: page, admin }) => {
    for (const status of ["active", "finished"] as const) {
      const match = await createMatch(admin, { status });
      await openMatch(page, match.id);
      await page.getByRole("button", { name: "Edit match" }).click();
      const form = page.getByRole("form", { name: "Edit match" });
      await expect(form.getByLabel("Date")).toBeDisabled();
      await expect(form.getByLabel("Course of fire")).toBeDisabled();
      const name = `Renamed ${status} ${Date.now()}`;
      await form.getByLabel("Name").fill(name);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(page.getByRole("heading", { name })).toBeVisible();
    }
  });

  test("deleting a match requires confirmation", async ({ adminPage: page, admin }) => {
    const match = await createMatch(admin);
    await openMatch(page, match.id);

    await page.getByRole("button", { name: "Delete match" }).click();
    await confirmDialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: match.name })).toBeVisible();

    await page.getByRole("button", { name: "Delete match" }).click();
    await expect(confirmDialog(page)).toContainText(match.name);
    await confirmDialog(page).getByRole("button", { name: "Delete match" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Matches" })).toBeVisible();
    await expect(row(page, match.name)).toHaveCount(0);
  });

  test("visibility flags persist after saving and reloading", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin, { status: "active" });
    await openMatch(page, match.id);

    const visibility = section(page, "Spectator visibility");
    await expect(visibility.getByLabel("Clubs")).toBeChecked();
    await expect(visibility.getByLabel("X count")).not.toBeChecked();
    await visibility.getByLabel("Clubs").uncheck();
    await visibility.getByLabel("X count").check();
    await expect(visibility.getByLabel("Group standings by category")).toBeChecked();
    await visibility.getByLabel("Group standings by category").uncheck();
    await visibility.getByRole("button", { name: "Save" }).click();
    await expect(visibility.getByRole("status")).toHaveText("Saved");

    await page.reload();
    const reloaded = section(page, "Spectator visibility");
    await expect(reloaded.getByLabel("Names")).toBeChecked();
    await expect(reloaded.getByLabel("Clubs")).not.toBeChecked();
    await expect(reloaded.getByLabel("Countries")).toBeChecked();
    await expect(reloaded.getByLabel("Segment scores")).toBeChecked();
    await expect(reloaded.getByLabel("X count")).toBeChecked();
    await expect(reloaded.getByLabel("Group standings by category")).not.toBeChecked();
  });

  test("the create form sends several officials in order and shows a failed lookup", async ({
    adminPage: page,
  }) => {
    let body: Record<string, unknown> = {};
    await page.route("**/api/matches", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      body = route.request().postDataJSON();
      await route.fulfill({
        status: 422,
        json: { error: "WAID not found in the WA1500 register" },
      });
    });

    await page.goto("/admin");
    await page.getByLabel("Name", { exact: true }).fill(uniqueName("Officials"));
    await page.getByRole("button", { name: "Add referee" }).click();
    await page.getByLabel("Referee WAID 1").fill("2002");
    await page.getByRole("button", { name: "Add referee" }).click();
    await page.getByLabel("Referee WAID 2").fill("1001");
    await page.getByRole("button", { name: "Add referee" }).click();
    await page.getByLabel("Referee WAID 3").fill("9999");
    await page.getByRole("button", { name: "Remove referee 3" }).click();
    await page.getByRole("button", { name: "Add range officer" }).click();
    await page.getByLabel("Range officer WAID 1").fill("3003");
    await page.getByRole("button", { name: "Create match" }).click();

    await expect(page.getByRole("alert")).toHaveText("WAID not found in the WA1500 register");
    expect(body).toMatchObject({
      referee_waids: expect.arrayContaining(["2002", "1001"]),
      range_officer_waids: ["3003"],
    });
    expect((body.referee_waids as string[]).slice(-2)).toEqual(["2002", "1001"]);
    await expect(page).toHaveURL(/\/admin\/?$/);
  });

  test("create match submit button shows busy state while the request is in flight", async ({
    adminPage: page,
  }) => {
    const name = uniqueName("Pending match");
    let release!: () => void;
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/matches", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      started();
      await gate;
      await route.continue();
    });

    await page.getByLabel("Name", { exact: true }).fill(name);
    const submit = page.getByRole("button", { name: "Create match" });
    await submit.click();
    await requestStarted;

    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAttribute("aria-busy", "true");

    release();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  });
});

async function decide(page: Page, confirmLabel: string, accept: boolean, text: string) {
  const dialog = confirmDialog(page);
  await expect(dialog).toContainText(text);
  await dialog.getByRole("button", { name: accept ? confirmLabel : "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
