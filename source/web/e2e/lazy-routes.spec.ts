import { expect, test } from "./helpers";

test.describe("lazy route chunks", () => {
  test("visiting Spectator or Scorer does not download the Admin chunk", async ({ page }) => {
    const requested: string[] = [];
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (path.startsWith("/assets/") && path.endsWith(".js")) {
        requested.push(path);
      }
    });

    await page.goto("/");
    await expect(page.locator("main").first()).toBeVisible();
    expect(requested.some((p) => /\/assets\/Spectator-.*\.js$/.test(p))).toBe(true);
    expect(requested.some((p) => /\/assets\/Admin-.*\.js$/.test(p))).toBe(false);

    requested.length = 0;
    await page.goto("/score");
    await expect(page.locator("main").first()).toBeVisible();
    expect(requested.some((p) => /\/assets\/Scorer-.*\.js$/.test(p))).toBe(true);
    expect(requested.some((p) => /\/assets\/Admin-.*\.js$/.test(p))).toBe(false);
  });

  test("navigating between Admin sub-routes downloads the Admin chunk once", async ({
    adminPage: page,
  }) => {
    const adminChunks: string[] = [];
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (/\/assets\/Admin-.*\.js$/.test(path)) {
        adminChunks.push(path);
      }
    });

    await page.goto("/admin/matches");
    await expect(page.getByRole("heading", { name: "Matches" })).toBeVisible();
    expect(adminChunks).toHaveLength(1);

    await page
      .getByRole("navigation", { name: "Admin sections" })
      .getByRole("link", { name: "Shooters" })
      .click();
    await expect(page.getByRole("heading", { name: "Shooters" })).toBeVisible();
    expect(adminChunks).toHaveLength(1);
  });
});
