import { expect, test } from "../helpers";
import { attachErrorGuards, captureScreenshot, resolveOutputDir, setMode } from "./harness";
import { CAPTURE_CLUB, seedLiveMatch } from "./seed";

test.describe("capture live standings", () => {
  test("captures light and dark mode desktop standings", async ({ page, admin, baseURL }) => {
    const outDir = resolveOutputDir();
    const guards = attachErrorGuards(page);
    const seeded = await seedLiveMatch(admin, baseURL!);

    await page.goto(`/?match=${seeded.match.id}`);

    const assertStandingsReady = async () => {
      await expect(page.locator(".club-badge")).toContainText(CAPTURE_CLUB.name);
      await expect(page.getByRole("heading", { name: /Revolver 1500/ }).first()).toBeVisible();
      await expect(page.getByRole("heading", { name: /Pistol 1500/ }).first()).toBeVisible();
      await expect(page.getByRole("cell", { name: /LINDHOLM/ })).toBeVisible();
      await expect(page.getByRole("status")).toContainText(
        `Segment ${seeded.currentSegment} of ${seeded.course.segments}`,
      );
    };

    await assertStandingsReady();

    await setMode(page, "light");
    await assertStandingsReady();
    await captureScreenshot(page, outDir, "standings-light.png");

    await setMode(page, "dark");
    await assertStandingsReady();
    await captureScreenshot(page, outDir, "standings-dark.png");

    guards.assertNoErrors();
  });
});
