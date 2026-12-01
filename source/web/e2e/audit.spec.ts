import {
  createMatch,
  expect,
  openAccountLink,
  openAccountMenu,
  row,
  signInViaUi,
  signOutViaMenu,
  test,
  uniqueName,
} from "./helpers";

test.describe("audit log", () => {
  test("an admin finds who did what, filtered by user and action, and pages through it", async ({
    adminPage: page,
    admin,
  }) => {
    const { name } = await createMatch(admin, { name: uniqueName("Audited") });

    await openAccountLink(page, "Audit log");
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
    await expect(row(page, "match.create").filter({ hasText: name }).first()).toContainText(
      "e2e-admin",
    );

    await page.getByLabel("User").fill("unknown-audit-user");
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByText("No entries match.")).toBeVisible();

    await page.getByLabel("User").fill("E2E-Admin");
    await page.getByLabel("Action").fill("login");
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(row(page, "login").first()).toContainText("e2e-admin");
    await expect(page.getByRole("row").filter({ hasText: "match.create" })).toHaveCount(0);

    await page.getByLabel("Action").fill("");
    await page.getByLabel("User").fill("");
    await page.getByLabel("From").fill("2999-01-01");
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByText("No entries match.")).toBeVisible();
    await page.getByLabel("From").fill("");
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
    await expect(page.getByText(/^Page 1 of \d+/)).toBeVisible();
  });

  test("only admins see the audit log", async ({ adminPage: page, admin }) => {
    const username = uniqueName("u").replace(" ", "-");
    const temporary = "e2e-temporary-password-1";
    const chosen = "e2e-chosen-password-5678";
    await admin.post("/api/users", { data: { username, role: "user", password: temporary } });
    await signOutViaMenu(page);
    await signInViaUi(page, temporary, username);
    await page.getByLabel("Current password", { exact: true }).fill(temporary);
    await page.getByLabel("New password", { exact: true }).fill(chosen);
    await page.getByLabel("Confirm new password", { exact: true }).fill(chosen);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByRole("heading", { name: "Matches" })).toBeVisible();
    await openAccountMenu(page);
    await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);
    await page.goto("/admin/audit");
    await expect(page.getByText("Only admins can read the audit log.")).toBeVisible();
    expect((await page.request.get("/api/audit-log")).status()).toBe(403);
  });

  test("syncs filters and pagination with URL query parameters across reload and Back/Forward", async ({
    adminPage: page,
    admin,
  }) => {
    await Promise.all(
      Array.from({ length: 26 }, (_, i) =>
        createMatch(admin, { name: uniqueName(`AuditPage${i}`) }),
      ),
    );

    await openAccountLink(page, "Audit log");
    await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();

    await page.getByLabel("User").fill("e2e-admin");
    await page.getByLabel("Action").fill("match.create");
    await page.getByLabel("From").fill("2020-01-01");
    await page.getByLabel("To").fill("2099-12-31");
    await page.getByRole("button", { name: "Filter" }).click();

    await expect(page).toHaveURL(/user=e2e-admin/);
    await expect(page).toHaveURL(/action=match\.create/);
    await expect(page).toHaveURL(/from=2020-01-01/);
    await expect(page).toHaveURL(/to=2099-12-31/);
    await expect(page.getByText(/^Page 1 of \d+/)).toBeVisible();

    await page.getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByText(/^Page 2 of \d+/)).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByLabel("User")).toHaveValue("e2e-admin");
    await expect(page.getByLabel("Action")).toHaveValue("match.create");
    await expect(page.getByLabel("From")).toHaveValue("2020-01-01");
    await expect(page.getByLabel("To")).toHaveValue("2099-12-31");
    await expect(page.getByText(/^Page 2 of \d+/)).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/page=2/);
    await expect(page).toHaveURL(/action=match\.create/);
    await expect(page.getByText(/^Page 1 of \d+/)).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByText(/^Page 2 of \d+/)).toBeVisible();
  });
});
