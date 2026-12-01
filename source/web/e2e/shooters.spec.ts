import type { Page } from "@playwright/test";
import {
  addEntry,
  createMatch,
  createShooter,
  expect,
  row,
  setStatus,
  test,
  uniqueLastName,
} from "./helpers";

async function openShooters(page: Page) {
  await page.goto("/admin/shooters");
  await expect(page.getByRole("heading", { name: "Shooters" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Actions" })).toBeAttached();
}

test.describe("shooters", () => {
  test("adding a shooter manually lists it", async ({ adminPage: page }) => {
    const lastName = uniqueLastName("Added");
    await openShooters(page);

    await page.getByRole("button", { name: "Add shooter manually" }).click();
    const dialog = page.getByRole("dialog", { name: "Add shooter manually" });
    await dialog.getByLabel("Last name").fill(lastName);
    await dialog.getByLabel("First name").fill("Ada");
    await dialog.getByLabel("Country").fill("SWE");
    await dialog.getByLabel("Club").fill("Added Club");
    await dialog.getByRole("button", { name: "Save shooter" }).click();

    await expect(dialog).toHaveCount(0);
    const added = row(page, lastName);
    await expect(added).toBeVisible();
    await expect(added.getByRole("cell", { name: `Ada ${lastName}` })).toBeVisible();
    await expect(added.getByRole("cell", { name: "SWE" })).toBeVisible();
    await expect(added.getByRole("cell", { name: "Added Club" })).toBeVisible();
  });

  test("a shooter shows one chip per Category with a Classification", async ({
    adminPage: page,
    admin,
  }) => {
    const lastName = uniqueLastName("Classed");
    await page.route(/\/api\/shooters(\?.*)?$/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const s of body.shooters) {
        if (s.last_name === lastName) {
          s.classifications = {
            "Revolver 1500": { value: 3, name: "Expert" },
            "Pistol 1500": { value: 0, name: "Unclassified" },
          };
        }
      }
      await route.fulfill({ response, json: body });
    });
    await createShooter(admin, { last_name: lastName });
    await openShooters(page);
    await page.getByRole("searchbox", { name: "Filter shooters" }).fill(lastName);

    const chips = row(page, lastName).getByRole("list", { name: "Classifications" });
    await expect(chips.getByRole("listitem")).toHaveCount(1);
    await expect(chips).toContainText("Revolver 1500 Expert");
  });

  test("first name comes before last name and typing shows the normalized form", async ({
    adminPage: page,
  }) => {
    await openShooters(page);

    await page.getByRole("button", { name: "Add shooter manually" }).click();
    const form = page.getByRole("form", { name: "Manual shooter entry" });
    const labels = await form.locator("label").allTextContents();
    expect(labels.findIndex((l) => l.startsWith("First name"))).toBeLessThan(
      labels.findIndex((l) => l.startsWith("Last name")),
    );

    const first = form.getByLabel("First name");
    const last = form.getByLabel("Last name");
    await first.pressSequentially("anna-lise o'neil");
    await last.pressSequentially("van der berg");
    await expect(first).toHaveValue("Anna-Lise O'Neil");
    await expect(last).toHaveValue("VAN DER BERG");

    await first.fill("mARY   ann ");
    await first.blur();
    await expect(first).toHaveValue("Mary Ann");
  });

  test("a lowercase name typed in the manual entry form is saved normalized", async ({
    adminPage: page,
  }) => {
    const suffix = uniqueLastName("Typed").replace(" ", "").toLowerCase();
    await page.route("**/api/wa1500/search*", (route) =>
      route.fulfill({ status: 503, json: { error: "wa1500 unavailable" } }),
    );
    await openShooters(page);
    await page.getByRole("button", { name: "Import from WA1500" }).click();
    await page.getByRole("textbox", { name: "Search WA1500" }).fill("anything");
    await page.getByRole("button", { name: "Search", exact: true }).click();

    const manual = page.getByRole("form", { name: "Manual shooter entry" });
    await expect(manual).toBeVisible();
    const labels = await manual.locator("label").allTextContents();
    expect(labels.findIndex((l) => l.startsWith("First name"))).toBeLessThan(
      labels.findIndex((l) => l.startsWith("Last name")),
    );
    await manual.getByLabel("First name").pressSequentially("lars-erik");
    await manual.getByLabel("Last name").pressSequentially(suffix);
    await expect(manual.getByLabel("First name")).toHaveValue("Lars-Erik");
    await expect(manual.getByLabel("Last name")).toHaveValue(suffix.toUpperCase());
    await manual.getByLabel("Country").fill("NOR");
    await manual.getByLabel("Club").fill("Typed Club");
    await manual.getByRole("button", { name: "Save shooter" }).click();

    await expect(
      row(page, suffix.toUpperCase()).getByRole("cell", {
        name: `Lars-Erik ${suffix.toUpperCase()}`,
      }),
    ).toBeVisible();
  });

  test("editing a shooter in a dialog saves the change and cancelling leaves it untouched", async ({
    adminPage: page,
    admin,
  }) => {
    const shooter = await createShooter(admin, {
      last_name: uniqueLastName("Editable"),
      club: "Old Club",
    });
    const other = await createShooter(admin, { last_name: uniqueLastName("Untouched") });
    await openShooters(page);

    await row(page, shooter.last_name).getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog", {
      name: `Edit ${shooter.first_name} ${shooter.last_name}`,
    });
    await expect(dialog.getByLabel("Last name")).toHaveValue(shooter.last_name);
    await expect(dialog.getByLabel("Club")).toHaveValue("Old Club");

    await dialog.getByLabel("Club").fill("New Club");
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(
      row(page, shooter.last_name).getByRole("cell", { name: "New Club" }),
    ).toBeVisible();
    await expect(row(page, other.last_name).getByRole("cell", { name: "E2E Club" })).toBeVisible();

    await row(page, other.last_name).getByRole("button", { name: "Edit" }).click();
    const otherDialog = page.getByRole("dialog", {
      name: `Edit ${other.first_name} ${other.last_name}`,
    });
    await expect(otherDialog.getByLabel("Last name")).toHaveValue(other.last_name);
    await otherDialog.getByRole("button", { name: "Cancel" }).click();

    await expect(otherDialog).toHaveCount(0);
    await expect(row(page, other.last_name)).toBeVisible();
  });

  test("deleting asks for confirmation and keeps the shooter when declined", async ({
    adminPage: page,
    admin,
  }) => {
    const shooter = await createShooter(admin, { last_name: uniqueLastName("Doomed") });
    await openShooters(page);

    await row(page, shooter.last_name).getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("dialog", {
      name: `Delete ${shooter.first_name} ${shooter.last_name}?`,
    });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, shooter.last_name)).toBeVisible();

    await row(page, shooter.last_name).getByRole("button", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(row(page, shooter.last_name)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Shooters" })).toBeVisible();
    await expect(row(page, shooter.last_name)).toHaveCount(0);
  });

  test("a shooter with entries cannot be deleted and links to their matches", async ({
    adminPage: page,
    admin,
  }) => {
    const shooter = await createShooter(admin, { last_name: uniqueLastName("Entered") });
    const draft = await createMatch(admin);
    const active = await createMatch(admin);
    await addEntry(admin, draft.id, shooter.id, 1);
    await addEntry(admin, active.id, shooter.id, 1);
    await setStatus(admin, active.id, "active");
    await openShooters(page);

    const entered = row(page, shooter.last_name);
    await expect(entered.getByRole("button", { name: "Delete" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await entered.getByRole("button", { name: "Entered in 2 matches" }).click();
    await expect(entered.getByRole("link", { name: draft.name })).toHaveAttribute(
      "href",
      `/admin/matches/${draft.id}`,
    );
    await expect(entered.getByRole("link", { name: active.name })).toHaveAttribute(
      "href",
      `/admin/matches/${active.id}`,
    );
    await entered.getByRole("link", { name: draft.name }).click();
    await expect(page).toHaveURL(`/admin/matches/${draft.id}`);
  });

  test("a delete refused by the server shows the conflict", async ({ adminPage: page, admin }) => {
    const shooter = await createShooter(admin, { last_name: uniqueLastName("Raced") });
    await openShooters(page);
    await expect(
      row(page, shooter.last_name).getByRole("button", { name: "Delete" }),
    ).toBeEnabled();

    const match = await createMatch(admin);
    await addEntry(admin, match.id, shooter.id, 1);
    await row(page, shooter.last_name).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();

    await expect(page.getByRole("alert")).toContainText("cannot be deleted");
    await expect(
      row(page, shooter.last_name).getByRole("button", { name: "Entered in 1 match" }),
    ).toBeVisible();
    await expect(
      row(page, shooter.last_name).getByRole("button", { name: "Delete" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  test("an incomplete form is blocked", async ({ adminPage: page }) => {
    const lastName = uniqueLastName("Incomplete");
    await openShooters(page);

    await page.getByRole("button", { name: "Add shooter manually" }).click();
    const form = page.getByRole("form", { name: "Manual shooter entry" });
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/shooters"))
        requests.push(request.url());
    });

    await form.getByLabel("Last name").fill(lastName);
    await form.getByLabel("First name").fill("Partial");
    await form.getByLabel("Country").fill("NOR");
    await form.getByRole("button", { name: "Save shooter" }).click();

    expect(
      await form.getByLabel("Club").evaluate((el: HTMLInputElement) => el.validity.valueMissing),
    ).toBe(true);
    expect(requests).toHaveLength(0);
    await expect(form.getByLabel("Last name")).toHaveValue(lastName);
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(row(page, lastName)).toHaveCount(0);
  });

  test("local search narrows the list by name or WAID and escalates empty results to WA1500", async ({
    adminPage: page,
    admin,
  }) => {
    const found = await createShooter(admin, {
      last_name: uniqueLastName("Findable"),
      waid: `E${Date.now()}`,
    });
    const hidden = await createShooter(admin, { last_name: uniqueLastName("Hidden") });
    const remoteName = uniqueLastName("Escalated").replace(" ", "");
    const remoteWaid = `W${Date.now()}`;
    await page.route("**/api/wa1500/search*", (route) =>
      route.fulfill({
        json: {
          results: [
            {
              waid: remoteWaid,
              first_name: "Eva",
              last_name: remoteName,
              country: "SWE",
              club: "Escalated Club",
            },
          ],
        },
      }),
    );
    await openShooters(page);

    await page.getByLabel("Filter shooters").fill(found.waid);
    await expect(row(page, found.last_name)).toBeVisible();
    await expect(row(page, hidden.last_name)).toHaveCount(0);

    await page.getByLabel("Filter shooters").fill(remoteName);
    await expect(page.getByText("No matching shooters.")).toBeVisible();
    await page.getByRole("button", { name: `Search wa1500.org for “${remoteName}”` }).click();

    const dialog = page.getByRole("dialog", { name: "Import from WA1500" });
    await expect(dialog.getByRole("textbox", { name: "Search WA1500" })).toHaveValue(remoteName);
    await dialog.getByRole("button", { name: `Import Eva ${remoteName}` }).click();
    await expect(dialog.getByText("Imported")).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(row(page, remoteName)).toBeVisible();
  });

  test("importing a WA1500 hit lists the shooter and stays open for multi-import", async ({
    adminPage: page,
  }) => {
    const lastName = uniqueLastName("Imported").replace(" ", "");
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
    await openShooters(page);
    await page.getByRole("button", { name: "Import from WA1500" }).click();
    const dialog = page.getByRole("dialog", { name: "Import from WA1500" });
    await dialog.getByRole("textbox", { name: "Search WA1500" }).fill(lastName);
    await dialog.getByRole("button", { name: "Search", exact: true }).click();

    await dialog.getByRole("button", { name: `Import Ida ${lastName}` }).click();
    await expect(dialog.getByText("Imported", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();

    await expect(page.getByRole("status")).toContainText(`Saved Ida ${lastName}`);
    const added = row(page, lastName);
    await expect(added.getByRole("cell", { name: "Remote Club" })).toBeVisible();
  });

  test("a name conflict asks whether to update or create new", async ({
    adminPage: page,
    admin,
  }) => {
    const existing = await createShooter(admin, {
      last_name: uniqueLastName("Twin").replace(" ", ""),
      first_name: "Tim",
      club: "Local Club",
    });
    const waid = `W${Date.now()}`;
    await page.route("**/api/wa1500/search*", (route) =>
      route.fulfill({
        json: {
          results: [
            {
              waid,
              first_name: "Tim",
              last_name: existing.last_name,
              country: "DEN",
              club: "Remote Club",
            },
          ],
        },
      }),
    );
    await openShooters(page);
    await page.getByRole("button", { name: "Import from WA1500" }).click();
    await page.getByRole("textbox", { name: "Search WA1500" }).fill(existing.last_name);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("button", { name: `Import Tim ${existing.last_name}` }).click();

    const dialog = page.getByRole("dialog", { name: "Name already exists" });
    await dialog.getByRole("button", { name: /Update Tim .* Local Club/ }).click();
    await page
      .getByRole("dialog", { name: "Import from WA1500" })
      .getByRole("button", { name: "Done" })
      .click();

    const updated = row(page, existing.last_name);
    await expect(updated.getByRole("cell", { name: "Remote Club" })).toBeVisible();
    await expect(updated.getByRole("cell", { name: waid })).toBeVisible();
    await expect(updated).toHaveCount(1);
  });

  test("manual entry is offered when WA1500 is unavailable", async ({ adminPage: page }) => {
    const lastName = uniqueLastName("Manual").replace(" ", "");
    await page.route("**/api/wa1500/search*", (route) =>
      route.fulfill({ status: 503, json: { error: "wa1500 unavailable" } }),
    );
    await openShooters(page);
    await page.getByRole("button", { name: "Import from WA1500" }).click();
    await page.getByRole("textbox", { name: "Search WA1500" }).fill("anything");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("wa1500 unavailable");

    const manual = page.getByRole("form", { name: "Manual shooter entry" });
    await manual.getByLabel("Last name").fill(lastName);
    await manual.getByLabel("First name").fill("Max");
    await manual.getByLabel("Country").fill("NOR");
    await manual.getByLabel("Club").fill("Manual Club");
    await manual.getByRole("button", { name: "Save shooter" }).click();

    await expect(row(page, lastName).getByRole("cell", { name: "Manual Club" })).toBeVisible();
  });

  test("archiving hides a shooter until searched and unarchiving restores it", async ({
    adminPage: page,
    admin,
  }) => {
    const shooter = await createShooter(admin, { last_name: uniqueLastName("Retired") });
    await openShooters(page);
    await row(page, shooter.last_name)
      .getByRole("button", { name: "Archive", exact: true })
      .click();
    await expect(row(page, shooter.last_name)).toHaveCount(0);

    await page.getByLabel("Filter shooters").fill(shooter.last_name);
    const archived = row(page, shooter.last_name);
    await expect(archived.getByText("Archived")).toBeVisible();
    await archived.getByRole("button", { name: "Unarchive" }).click();
    await expect(archived.getByText("Archived")).toHaveCount(0);
  });

  test("pressing the greyed Delete explains why and offers archive", async ({
    adminPage: page,
    admin,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const draft = await createMatch(admin);
    const done = await createMatch(admin);
    const shooter = await createShooter(admin, { last_name: uniqueLastName("Entered") });
    await addEntry(admin, draft.id, shooter.id, 1);
    await addEntry(admin, done.id, shooter.id, 1);
    await setStatus(admin, done.id, "active");
    await setStatus(admin, done.id, "finished");
    await openShooters(page);

    const entered = row(page, shooter.last_name);
    await expect(entered.getByText("Archive or merge this shooter instead.")).toHaveCount(0);
    await entered.getByRole("button", { name: "Delete" }).click({ force: true });

    const dialog = page.getByRole("dialog", {
      name: `Can't delete ${shooter.first_name} ${shooter.last_name}`,
    });
    await expect(dialog.getByRole("link", { name: draft.name })).toBeVisible();
    await expect(dialog.getByRole("link", { name: done.name })).toBeVisible();
    await expect(dialog.getByText(/finished matches cannot be removed/)).toBeVisible();

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();

    await entered.getByRole("button", { name: "Delete" }).click({ force: true });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await entered.getByRole("button", { name: "Delete" }).click({ force: true });
    await dialog.getByRole("button", { name: "Archive" }).click();
    await expect(dialog).toBeHidden();
    await expect(row(page, shooter.last_name)).toHaveCount(0);
  });

  test("importing a hit that matches an archived shooter asks to unarchive", async ({
    adminPage: page,
    admin,
  }) => {
    const lastName = uniqueLastName("Archimport").replace(" ", "");
    const waid = `W${Date.now()}`;
    const shooter = await createShooter(admin, { last_name: lastName, first_name: "Ida", waid });
    await admin.post(`/api/shooters/${shooter.id}/archive`);
    await page.route("**/api/wa1500/search*", (route) =>
      route.fulfill({
        json: {
          results: [
            { waid, first_name: "Ida", last_name: lastName, country: "SWE", club: "Remote Club" },
          ],
        },
      }),
    );
    await openShooters(page);
    await page.getByRole("button", { name: "Import from WA1500" }).click();
    await page.getByRole("textbox", { name: "Search WA1500" }).fill(lastName);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("button", { name: `Import Ida ${lastName}` }).click();

    await expect(page.getByText("matched an archived shooter")).toBeVisible();
    await page.getByRole("button", { name: "Unarchive", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Import from WA1500" })
      .getByRole("button", { name: "Done" })
      .click();
    await expect(page.getByRole("status")).toContainText(`Saved Ida ${lastName}`);
    await expect(row(page, lastName).getByRole("cell", { name: "Remote Club" })).toBeVisible();
  });

  test("merging a duplicate moves its entries and removes it", async ({
    adminPage: page,
    admin,
  }) => {
    const dupe = await createShooter(admin, { last_name: uniqueLastName("Dupe") });
    const real = await createShooter(admin, { last_name: uniqueLastName("Real") });
    const match = await createMatch(admin);
    await addEntry(admin, match.id, dupe.id, 1);
    await openShooters(page);

    await row(page, dupe.last_name).getByRole("button", { name: "Merge into…" }).click();
    const dialog = page.getByRole("dialog", { name: /Merge/ });
    await dialog.getByRole("combobox", { name: "Merge into" }).fill(real.last_name);
    await page.getByRole("option", { name: new RegExp(real.last_name) }).click();
    await expect(dialog.getByText(match.name)).toBeVisible();

    const confirm = dialog.getByRole("button", { name: "Merge shooters" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("I understand this cannot be undone").check();
    await confirm.click();

    await expect(page.getByRole("status")).toContainText("Merged");
    await expect(row(page, dupe.last_name)).toHaveCount(0);
    await expect(
      row(page, real.last_name).getByRole("button", { name: "Entered in 1 match" }),
    ).toBeVisible();
  });

  test("the merge dialog closes on Escape and returns focus to its trigger", async ({
    adminPage: page,
    admin,
  }) => {
    const shooter = await createShooter(admin, { last_name: uniqueLastName("Escape") });
    await openShooters(page);

    const trigger = row(page, shooter.last_name).getByRole("button", { name: "Merge into…" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: /Merge/ });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("a merge is blocked when both shooters are entered in the same match", async ({
    adminPage: page,
    admin,
  }) => {
    const dupe = await createShooter(admin, { last_name: uniqueLastName("Both") });
    const real = await createShooter(admin, { last_name: uniqueLastName("Other") });
    const match = await createMatch(admin);
    await addEntry(admin, match.id, dupe.id, 1);
    await addEntry(admin, match.id, real.id, 2);
    await openShooters(page);

    await row(page, dupe.last_name).getByRole("button", { name: "Merge into…" }).click();
    const dialog = page.getByRole("dialog", { name: /Merge/ });
    await dialog.getByRole("combobox", { name: "Merge into" }).fill(real.last_name);
    await page.getByRole("option", { name: new RegExp(real.last_name) }).click();

    await expect(dialog.getByRole("link", { name: match.name })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Merge shooters" })).toBeDisabled();
    await expect(dialog.getByLabel("I understand this cannot be undone")).toHaveCount(0);
  });

  test("an archived shooter cannot be picked as the merge target", async ({
    adminPage: page,
    admin,
  }) => {
    const dupe = await createShooter(admin, { last_name: uniqueLastName("Src") });
    const retired = await createShooter(admin, { last_name: uniqueLastName("Gone") });
    await admin.post(`/api/shooters/${retired.id}/archive`);
    await openShooters(page);

    await row(page, dupe.last_name).getByRole("button", { name: "Merge into…" }).click();
    const dialog = page.getByRole("dialog", { name: /Merge/ });
    await dialog.getByRole("combobox", { name: "Merge into" }).fill(retired.last_name);
    await expect(dialog.getByText("Archived")).toBeVisible();
    await expect(page.getByRole("option", { name: new RegExp(retired.last_name) })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  test("syncs search query with ?q= across reload and Back/Forward", async ({
    adminPage: page,
    admin,
  }) => {
    const first = await createShooter(admin, { last_name: uniqueLastName("UrlAlpha") });
    const second = await createShooter(admin, { last_name: uniqueLastName("UrlBeta") });
    await openShooters(page);

    const search = page.getByLabel("Filter shooters");
    await search.fill(first.last_name);
    await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(first.last_name);
    await expect(row(page, first.last_name)).toBeVisible();
    await expect(row(page, second.last_name)).toHaveCount(0);

    await page.reload();
    await expect(search).toHaveValue(first.last_name);
    await expect(row(page, first.last_name)).toBeVisible();
    await expect(row(page, second.last_name)).toHaveCount(0);

    await search.fill(second.last_name);
    await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(second.last_name);
    await expect(row(page, second.last_name)).toBeVisible();
    await expect(row(page, first.last_name)).toHaveCount(0);

    await page.goBack();
    await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(first.last_name);
    await expect(search).toHaveValue(first.last_name);
    await expect(row(page, first.last_name)).toBeVisible();

    await page.goForward();
    await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(second.last_name);
    await expect(search).toHaveValue(second.last_name);
    await expect(row(page, second.last_name)).toBeVisible();
  });
});
