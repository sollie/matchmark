import type { Page } from "@playwright/test";
import {
  adminUsername,
  choose,
  confirmDialog,
  type Category,
  createMatch,
  createShooter,
  entryCard,
  expect,
  openMatch,
  section,
  seedEntry,
  setCounts,
  setStatus,
  test,
} from "./helpers";

function addForm(page: Page) {
  return page.getByRole("form", { name: "Add entry" });
}

test.describe("entries", () => {
  test("adding an entry uses the chosen category and the default lane", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    await seedEntry(admin, match.id, 1);
    const shooter = await createShooter(admin);
    await openMatch(page, match.id);

    const form = addForm(page);
    await expect(page.getByLabel("Entry lane")).toHaveValue("2");
    await form.getByRole("combobox", { name: "Shooter" }).fill(shooter.last_name);
    await page
      .getByRole("option", { name: new RegExp(`^${shooter.first_name} ${shooter.last_name}`) })
      .click();
    await choose(page, "Entry category", "Pistol 1500", form);
    await form.getByRole("button", { name: "Add entry" }).click();

    const added = entryCard(page, shooter.last_name);
    await expect(added).toBeVisible();
    await expect(added).toContainText(/Lane\s*2/);
    await expect(added).toContainText("Pistol 1500");
    await expect(section(page, "Entries and progress").getByRole("table")).toHaveCount(0);
  });

  test("a taken lane is rejected and an entered shooter is not offered again", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const taken = await seedEntry(admin, match.id, 1);
    const other = await createShooter(admin);
    await openMatch(page, match.id);

    const form = addForm(page);
    const picker = form.getByRole("combobox", { name: "Shooter" });
    await picker.fill(taken.shooter.last_name);
    const enteredOption = page.getByRole("option", {
      name: new RegExp(`^${taken.shooter.first_name} ${taken.shooter.last_name}`),
    });
    await expect(enteredOption).toContainText("Entered");
    await expect(enteredOption).toHaveAttribute("aria-disabled", "true");

    await picker.fill(other.last_name);
    await page
      .getByRole("option", { name: new RegExp(`^${other.first_name} ${other.last_name}`) })
      .click();
    await page.getByLabel("Entry lane").fill("1");
    await form.getByRole("button", { name: "Add entry" }).click();

    await expect(section(page, "Entries and progress").getByRole("alert")).toHaveText("conflict");
    await expect(entryCard(page, other.last_name)).toHaveCount(0);
    await expect(picker).toHaveValue(`${other.first_name} ${other.last_name}`);
  });

  test("an entry can be moved, withdrawn and removed", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await openMatch(page, match.id);

    const entryRow = entryCard(page, entry.shooter.last_name);
    await entryRow.getByRole("button", { name: "Move", exact: true }).click();
    await entryRow.getByLabel("Move lane").fill("5");
    await choose(page, "Move category", "Pistol Optical Sight 1500", entryRow);
    await entryRow.getByRole("button", { name: "Save", exact: true }).click();
    await expect(entryRow).toContainText(/Lane\s*5/);
    await expect(entryRow).toContainText("Pistol Optical Sight 1500");

    await entryRow.getByRole("button", { name: "Withdraw" }).click();
    await confirmDialog(page).getByRole("button", { name: "Withdraw entry" }).click();
    await expect(entryRow.getByText("Withdrawn", { exact: true })).toBeVisible();
    await expect(entryRow.getByRole("button", { name: "Withdraw" })).toHaveCount(0);

    await entryRow.getByRole("button", { name: "Remove", exact: true }).click();
    await confirmDialog(page).getByRole("button", { name: "Remove entry" }).click();
    await expect(entryCard(page, entry.shooter.last_name)).toHaveCount(0);
  });

  test("an admin can set and clear remarks on an entry", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await openMatch(page, match.id);

    const entryRow = entryCard(page, entry.shooter.last_name);
    await entryRow.getByRole("button", { name: /Edit remarks for/ }).click();
    await entryRow.getByRole("textbox", { name: /Remarks for/ }).fill("Late arrival");
    await entryRow.getByRole("button", { name: "Save remarks" }).click();
    await expect(entryRow).toContainText("Late arrival");

    await entryRow.getByRole("button", { name: /Edit remarks for/ }).click();
    await entryRow.getByRole("textbox", { name: /Remarks for/ }).fill("");
    await entryRow.getByRole("button", { name: "Save remarks" }).click();
    await expect(entryRow).not.toContainText("Late arrival");
  });
});

test.describe("entries layout", () => {
  test("every segment is reachable without horizontal scrolling", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await page.setViewportSize({ width: 1024, height: 768 });
    await openMatch(page, match.id);

    const segments = entryCard(page, entry.shooter.last_name).getByRole("group", {
      name: /^Lane \d+ /,
    });
    await expect(segments).toHaveCount(course.segments);
    const scroll = page.locator("html");
    expect(await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(segments.last()).toBeInViewport();
  });
});

test.describe("admin ring counts", () => {
  test("Edit opens a modal dialog without scrolling, focuses the first input and restores focus on close", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    for (let lane = 2; lane <= 14; lane++) await seedEntry(admin, match.id, lane);
    await setStatus(admin, match.id, "active");
    await page.setViewportSize({ width: 1024, height: 600 });
    await openMatch(page, match.id);

    const edit = page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` });
    await edit.click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`${entry.shooter.last_name}, `) });
    await expect(dialog).toBeInViewport();
    await expect(dialog.getByLabel("X", { exact: true })).toBeFocused();

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(edit).toBeFocused();

    await edit.click();
    await dialog.getByLabel("X", { exact: true }).press("Enter");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("the dialog shows stored counts read-only and pre-fills the inputs", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, entry.entryId, 1, { "10": course.segmentOneShots }, true);
    await openMatch(page, match.id);

    await page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` }).click();
    const dialog = page.getByRole("dialog");
    const stored = dialog.getByRole("region", { name: "Stored counts" });
    await expect(stored).toContainText(`10 ${course.segmentOneShots}`);
    await expect(stored).toContainText("Accepted");
    await expect(dialog.getByLabel("10", { exact: true })).toHaveValue(
      String(course.segmentOneShots),
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: `Lane ${entry.lane} segment 2: Edit` }).click();
    await expect(dialog).toContainText("No counts entered yet");
    await expect(dialog.getByLabel("10", { exact: true })).toHaveValue("0");
  });

  test("closing a dirty dialog asks to discard, a clean one closes at once", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await setStatus(admin, match.id, "active");
    await openMatch(page, match.id);

    const edit = page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` });
    const dialog = page.getByRole("dialog");
    const x = dialog.getByLabel("X", { exact: true });

    await edit.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await edit.click();
    await x.fill("3");
    await x.fill("0");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    await edit.click();
    await x.fill("3");
    await page.keyboard.press("Escape");
    await expect(dialog.getByText("Discard changes?")).toBeVisible();
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(x).toHaveValue("3");
    await dialog.getByRole("button", { name: "Close" }).click();
    await dialog.getByRole("button", { name: "Discard" }).click();
    await expect(dialog).toHaveCount(0);

    await edit.click();
    await x.fill("3");
    await dialog.click({ position: { x: 20, y: 20 } });
    await expect(dialog.getByText("Discard changes?")).toHaveCount(0);
    await page.mouse.click(2, 2);
    await expect(dialog.getByText("Discard changes?")).toBeVisible();
  });

  test("the dialog notices stored counts changed by someone else and keeps the inputs", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await setStatus(admin, match.id, "active");
    await openMatch(page, match.id);

    await page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("10", { exact: true }).fill("3");
    await expect(dialog).not.toContainText("Stored counts changed since you opened this");

    await setCounts(admin, match.id, entry.entryId, 1, { "10": course.segmentOneShots });
    await expect(dialog).toContainText("Stored counts changed since you opened this");
    await expect(dialog.getByLabel("10", { exact: true })).toHaveValue("3");
  });

  test("a live shot total flags a wrong total and the save is rejected", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await setStatus(admin, match.id, "active");
    await openMatch(page, match.id);

    await page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` }).click();
    const counts = page.getByRole("dialog");
    await expect(counts).toContainText(`must sum to ${course.segmentOneShots} shots`);

    await counts.getByLabel("10", { exact: true }).fill("10");
    await counts.getByLabel("9", { exact: true }).fill("8");
    await expect(counts).toContainText("6 to go");

    await counts.getByLabel("8", { exact: true }).fill("10");
    await expect(counts).toContainText("4 too many");

    await counts.getByRole("button", { name: "Save counts" }).click();
    await expect(counts.getByRole("alert")).toContainText("invalid input");
    await expect(counts).toBeVisible();

    await counts.getByLabel("8", { exact: true }).fill("6");
    await expect(counts).toContainText("Shots match");
  });

  test("save and lock records the segment as locked by the signed-in user and unlock reopens it", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await setStatus(admin, match.id, "active");
    await openMatch(page, match.id);

    const entryRow = entryCard(page, entry.shooter.last_name);
    const segment = entryRow.getByRole("group", { name: /^Lane \d+ / }).first();
    await page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` }).click();
    const counts = page.getByRole("dialog");
    await counts.getByLabel("X", { exact: true }).fill("4");
    await counts.getByLabel("10", { exact: true }).fill("8");
    await counts.getByLabel("9", { exact: true }).fill("6");
    await counts.getByLabel("0", { exact: true }).fill("2");
    await counts.getByLabel("miss", { exact: true }).fill("4");
    await expect(counts).toContainText("Shots match");
    await counts.getByRole("button", { name: "Save and lock" }).click();

    await expect(counts).toHaveCount(0);
    const locked = segment.getByText("Accepted", { exact: true });
    await expect(locked).toBeVisible();
    await expect(locked.locator("..")).toHaveAttribute(
      "title",
      new RegExp(`Locked by ${adminUsername}`),
    );
    await expect(segment).toContainText("pts");

    await page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Unlock` }).click();
    await expect(segment.getByText("Scored, not locked")).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Lock` }),
    ).toBeVisible();
    await expect(segment.getByText("Accepted", { exact: true })).toHaveCount(0);
  });

  test("an admin overwrite replaces the counts of a segment that already has them", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const entry = await seedEntry(admin, match.id, 1);
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, entry.entryId, 1, { "10": course.segmentOneShots }, true);
    await openMatch(page, match.id);

    const segment = entryCard(page, entry.shooter.last_name)
      .getByRole("group", { name: /^Lane \d+ / })
      .first();
    await expect(segment.locator("strong")).toHaveText(String(course.segmentOneShots * 10));
    await page.getByRole("button", { name: `Lane ${entry.lane} segment 1: Edit` }).click();
    const counts = page.getByRole("dialog");
    await counts.getByLabel("10", { exact: true }).fill("0");
    await counts.getByLabel("9", { exact: true }).fill(String(course.segmentOneShots));
    await counts.getByRole("button", { name: "Save and lock" }).click();

    await expect(counts).toHaveCount(0);
    await expect(segment.locator("strong")).toHaveText(String(course.segmentOneShots * 9));
    await expect(segment.getByTitle(new RegExp(`Locked by ${adminUsername}`))).toBeVisible();
  });

  test("a shooter imported from WA1500 in the picker is selected for the entry", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const lastName = `IMPORTED${Date.now()}`;
    const waid = `W${Date.now()}`;
    await page.route("**/api/wa1500/search*", (route) =>
      route.fulfill({
        json: {
          results: [
            { waid, first_name: "Ida", last_name: lastName, country: "SWE", club: "Remote Club" },
          ],
        },
      }),
    );
    await openMatch(page, match.id);

    const form = addForm(page);
    await form.getByRole("combobox", { name: "Shooter" }).fill(lastName);
    await expect(page.getByText("No match")).toBeVisible();
    await page.getByRole("option", { name: `Search WA1500 for “${lastName}”…` }).click();
    const dialog = page.getByRole("dialog", { name: "Import from WA1500" });
    await expect(dialog.getByRole("textbox", { name: "Search WA1500" })).toHaveValue(lastName);
    await dialog.getByRole("button", { name: `Import Ida ${lastName}` }).click();
    await expect(dialog).toHaveCount(0);

    await expect(form.getByRole("combobox", { name: "Shooter" })).toHaveValue(`Ida ${lastName}`);
    await form.getByRole("button", { name: "Add entry" }).click();
    await expect(entryCard(page, lastName)).toBeVisible();
  });

  test("category dropdowns list only the categories the course allows", async ({
    courses,
    adminPage: page,
    admin,
  }) => {
    for (const key of ["40", "150"]) {
      const categories = courses.find((c) => c.key === key)?.categories;
      expect(categories).toBeDefined();
      const expected = categories!;
      const match = await createMatch(admin, { course: key });
      const entry = await seedEntry(admin, match.id, 1, expected[0] as Category);
      await openMatch(page, match.id);

      await addForm(page).getByRole("combobox", { name: "Entry category" }).click();
      await expect(page.getByRole("listbox").getByRole("option")).toHaveText(expected);
      await page.keyboard.press("Escape");
      const entryRow = entryCard(page, entry.shooter.last_name);
      await entryRow.getByRole("button", { name: "Move", exact: true }).click();
      await entryRow.getByRole("combobox", { name: "Move category" }).click();
      await expect(page.getByRole("listbox").getByRole("option")).toHaveText(expected);
      await page.keyboard.press("Escape");
    }
  });

  test("a Carbine entry can be added on the 150-shot course", async ({
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin, { course: "150" });
    const entry = await seedEntry(admin, match.id, 1, "Carbine 1500");
    await openMatch(page, match.id);
    await expect(entryCard(page, entry.shooter.last_name)).toContainText("Carbine 1500");
  });

  test("an archived shooter is refused with an inline unarchive", async ({
    course,
    adminPage: page,
    admin,
  }) => {
    const match = await createMatch(admin);
    const shooter = await createShooter(admin);
    await openMatch(page, match.id);

    const form = addForm(page);
    await form.getByRole("combobox", { name: "Shooter" }).fill(shooter.last_name);
    await page
      .getByRole("option", { name: new RegExp(`^${shooter.first_name} ${shooter.last_name}`) })
      .click();
    await admin.post(`/api/shooters/${shooter.id}/archive`);
    await form.getByRole("button", { name: "Add entry" }).click();

    await expect(page.getByText("This shooter is archived")).toBeVisible();
    await page.getByRole("button", { name: "Unarchive" }).click();
    await expect(page.getByText("This shooter is archived")).toHaveCount(0);
    await form.getByRole("button", { name: "Add entry" }).click();
    await expect(entryCard(page, shooter.last_name)).toBeVisible();
  });
});
