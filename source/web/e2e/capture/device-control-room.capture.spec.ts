import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, openMatch, section, test } from "../helpers";
import { attachErrorGuards, captureScreenshot, resolveOutputDir, setMode } from "./harness";
import { ringCountsForSegment, seedLiveMatch } from "./seed";

function laneRow(room: Locator, lane: number): Locator {
  return room
    .locator("tbody tr")
    .filter({ has: room.page().locator("td:first-child", { hasText: new RegExp(`^${lane}$`) }) });
}

async function openPairedDevice(
  context: BrowserContext,
  token: string,
): Promise<{ page: Page; guards: ReturnType<typeof attachErrorGuards> }> {
  const page = await context.newPage();
  const guards = attachErrorGuards(page);
  await page.goto(`/score#token=${encodeURIComponent(token)}`);
  await expect(page.getByText("Paired", { exact: true })).toBeVisible();
  return { page, guards };
}

test.describe("capture paired device and control room", () => {
  test("captures light and dark mode phone scorer device", async ({ browser, admin, baseURL }) => {
    const outDir = resolveOutputDir();
    const seeded = await seedLiveMatch(admin, baseURL!);

    const targetEntry = seeded.entries.find((e) => e.spec.segmentFourState === "in_progress");
    if (!targetEntry) {
      throw new Error("Expected at least one in-progress entry on the current segment");
    }

    const lanes = seeded.entries.map((e) => e.spec.lane);
    const targetIdx = lanes.indexOf(targetEntry.spec.lane);
    const scorerLane = lanes[(targetIdx - 1 + lanes.length) % lanes.length];
    const pairing = seeded.pairings.get(scorerLane);
    if (!pairing) {
      throw new Error(`Expected pairing for scorer lane ${scorerLane}`);
    }

    const phoneContext = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });

    try {
      const { page: device, guards } = await openPairedDevice(phoneContext, pairing.token);

      const continueButton = device.getByRole("button", { name: "Continue" });
      if (await continueButton.isVisible()) {
        await continueButton.click();
      }

      const expectedHeading = `Scoring lane ${targetEntry.spec.lane}: ${targetEntry.spec.first_name} ${targetEntry.spec.last_name}`;
      await expect(device.getByRole("heading", { name: expectedHeading })).toBeVisible();

      const shots = seeded.course.segmentShots[seeded.currentSegment - 1];
      const counts = ringCountsForSegment(shots, targetEntry.spec.profile, 0);

      await device.getByLabel("X count", { exact: true }).fill(String(counts.x));
      await device.getByLabel("10 count", { exact: true }).fill(String(counts["10"]));
      await device.getByLabel("9 count", { exact: true }).fill(String(counts["9"]));
      await device.getByLabel("8 count", { exact: true }).fill(String(counts["8"]));
      await device.getByLabel("7 count", { exact: true }).fill(String(counts["7"]));

      await expect(device.locator(".total strong")).toHaveText(String(shots));
      await expect(device.getByText("✓ Shots match")).toBeVisible();
      await device.getByRole("button", { name: "Save", exact: true }).click();
      await expect(device.locator("#save-status")).toHaveText("Saved ✓");

      const assertScorerReady = async () => {
        const cont = device.getByRole("button", { name: "Continue" });
        if (await cont.isVisible()) {
          await cont.click();
        }
        await expect(device.getByRole("heading", { name: expectedHeading })).toBeVisible();
        await expect(device.getByText("Paired", { exact: true })).toBeVisible();
        await expect(device.locator(".total strong")).toHaveText(String(shots));
        await expect(device.getByText("✓ Shots match")).toBeVisible();
      };

      await setMode(device, "light");
      await assertScorerReady();
      await captureScreenshot(device, outDir, "scorer-light.png");

      await setMode(device, "dark");
      await assertScorerReady();
      await captureScreenshot(device, outDir, "scorer-dark.png");

      guards.assertNoErrors();
    } finally {
      await phoneContext.close();
    }
  });

  test("captures light and dark mode desktop control room", async ({
    browser,
    adminPage: page,
    admin,
    baseURL,
  }) => {
    const outDir = resolveOutputDir();
    const pageGuards = attachErrorGuards(page);
    const seeded = await seedLiveMatch(admin, baseURL!);

    const connectedLanes = [1, 2, 3, 5, 6, 7];
    const deviceContexts: BrowserContext[] = [];
    const deviceGuards: ReturnType<typeof attachErrorGuards>[] = [];

    try {
      for (const lane of connectedLanes) {
        const pairing = seeded.pairings.get(lane);
        if (!pairing) {
          throw new Error(`Expected pairing for lane ${lane}`);
        }
        const ctx = await browser.newContext({ baseURL });
        deviceContexts.push(ctx);
        const { guards } = await openPairedDevice(ctx, pairing.token);
        deviceGuards.push(guards);
      }

      await openMatch(page, seeded.match.id);

      const assertControlRoomReady = async () => {
        const room = section(page, "Control room");
        await expect(room).toBeVisible();
        await expect(room.getByText("Current segment:")).toContainText(
          `Match ${seeded.currentSegment}`,
        );
        await expect(room.locator("tbody tr")).toHaveCount(seeded.entries.length);
        await expect(room.getByText("Accepted", { exact: true }).first()).toBeVisible();
        await expect(room.getByText("Awaiting acceptance", { exact: true }).first()).toBeVisible();
        await expect(room.getByText("Open", { exact: true }).first()).toBeVisible();
        for (const lane of connectedLanes) {
          const row = laneRow(room, lane);
          await expect(row.getByText("Paired", { exact: true })).toBeVisible();
          await expect(row.getByText("Connected", { exact: true })).toBeVisible();
        }
      };

      await assertControlRoomReady();

      await setMode(page, "light");
      await assertControlRoomReady();
      await captureScreenshot(page, outDir, "control-room-light.png");

      await setMode(page, "dark");
      await assertControlRoomReady();
      await captureScreenshot(page, outDir, "control-room-dark.png");

      pageGuards.assertNoErrors();
      for (const guards of deviceGuards) {
        guards.assertNoErrors();
      }
    } finally {
      for (const ctx of deviceContexts) {
        await ctx.close();
      }
    }
  });
});
