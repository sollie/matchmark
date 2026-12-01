import { expect, openAccountLink, test } from "./helpers";

const pixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
);

test.describe("club settings", () => {
  test(
    "an admin sets the club name and logo, which then show on the public page",
    { tag: "@smoke" },
    async ({ adminPage: page }) => {
      await openAccountLink(page, "Club");
      await expect(page.getByRole("heading", { name: "Club settings" })).toBeVisible();

      await page.getByRole("textbox", { name: "Name" }).fill("E2E Pistol Club");
      await page.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByRole("status")).toHaveText("Club name saved.");

      await page
        .getByLabel("Logo file")
        .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: pixelPng });
      await page.getByRole("button", { name: "Upload logo" }).click();
      await expect(page.getByRole("status")).toHaveText("Logo saved.");
      const preview = page.getByRole("img", { name: "Current club logo" });
      await expect(preview).toBeVisible();
      await expect(preview).toHaveAttribute("width", "1");
      await expect(preview).toHaveAttribute("height", "1");

      await page.getByLabel("Logo file").setInputFiles({
        name: "logo.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
      });
      await page.getByRole("button", { name: "Upload logo" }).click();
      await expect(page.getByRole("alert")).toContainText("PNG or JPEG");

      await page.goto("/");
      await expect(page.locator(".club-badge")).toContainText("E2E Pistol Club");
      const headerLogo = page.locator(".club-badge img");
      await expect(headerLogo).toHaveAttribute("src", /\/api\/club\/logo\?v=\d+/);
      await expect(headerLogo).toHaveAttribute("width", "1");
      await expect(headerLogo).toHaveAttribute("height", "1");
      await expect(headerLogo).toHaveAttribute("fetchpriority", "high");

      await page.goto("/admin/club");
      await page.getByRole("button", { name: "Remove logo" }).click();
      const removeLogoDialog = page.getByRole("dialog");
      await expect(removeLogoDialog).toBeVisible();
      await removeLogoDialog.getByRole("button", { name: "Cancel" }).click();
      await expect(removeLogoDialog).toHaveCount(0);
      await expect(page.getByRole("img", { name: "Current club logo" })).toBeVisible();

      await page.getByRole("button", { name: "Remove logo" }).click();
      await expect(removeLogoDialog).toBeVisible();
      await removeLogoDialog.getByRole("button", { name: "Remove logo" }).click();
      await expect(page.getByText("No logo uploaded.")).toBeVisible();
      await page.getByRole("textbox", { name: "Name" }).fill("");
      await page.getByRole("button", { name: "Save name" }).click();
      await expect(page.getByRole("status")).toHaveText("Club name saved.");
    },
  );
});
