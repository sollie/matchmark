import type { Locator } from "@playwright/test";
import {
  createMatch,
  createPairing,
  deviceLock,
  expect,
  openMatch,
  section,
  seedEntry,
  setCounts,
  setStatus,
  test,
} from "./helpers";

function laneRow(room: Locator, lane: number): Locator {
  return room
    .locator("tbody tr")
    .filter({ has: room.page().locator("td:first-child", { hasText: new RegExp(`^${lane}$`) }) });
}

test.describe("control room", () => {
  test("shows one row per manned lane with scorer, status, pairing and best-effort connection", async ({
    adminPage: page,
    admin,
    course,
    baseURL,
    openDevice,
  }) => {
    const match = await createMatch(admin);
    const first = await seedEntry(admin, match.id, 1);
    const second = await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    const token = (await createPairing(admin, match.id, 1)).token;
    await openMatch(page, match.id);

    const room = section(page, "Control room");
    await expect(room.getByText("Current segment:")).toContainText("1");
    const lane1 = laneRow(room, 1);
    const lane2 = laneRow(room, 2);
    await expect(lane1.getByText("Paired", { exact: true })).toBeVisible();
    await expect(lane1.getByText("Not connected")).toBeVisible();
    await expect(lane2.getByText("Not paired")).toBeVisible();
    await expect(lane2.getByText("Open", { exact: true })).toBeVisible();
    await expect(room.getByText(/best-effort/)).toBeVisible();

    await openDevice(token);
    await expect(lane1.getByText("Connected", { exact: true })).toBeVisible();

    await deviceLock(baseURL!, token, 1, { "10": course.segmentOneShots });
    await expect(lane2.getByText("Awaiting acceptance")).toBeVisible();
    await expect(lane2.getByText("Open", { exact: true })).toHaveCount(0);
  });

  test("accept all is enabled only when no lane is open and accepts every awaiting segment, then the next segment can start", async ({
    adminPage: page,
    admin,
    course,
    baseURL,
  }) => {
    const match = await createMatch(admin);
    await seedEntry(admin, match.id, 1);
    await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    const lane1 = (await createPairing(admin, match.id, 1)).token;
    const lane2 = (await createPairing(admin, match.id, 2)).token;
    await openMatch(page, match.id);
    const room = section(page, "Control room");
    const acceptAll = room.getByRole("button", { name: "Accept all" });
    const startNext = room.getByRole("button", { name: "Start next segment" });

    await expect(acceptAll).toBeDisabled();
    await expect(startNext).toBeDisabled();
    await deviceLock(baseURL!, lane1, 1, { "10": course.segmentOneShots });
    await expect(room.getByText("Awaiting acceptance")).toBeVisible();
    await expect(acceptAll).toBeDisabled();
    await deviceLock(baseURL!, lane2, 1, { "10": course.segmentOneShots });
    await expect(acceptAll).toBeEnabled();
    await expect(startNext).toBeDisabled();

    await acceptAll.click();
    await expect(room.getByText("Accepted", { exact: true })).toHaveCount(2);
    await expect(acceptAll).toBeDisabled();
    await expect(startNext).toBeEnabled();
    await startNext.click();
    await expect(room.getByText("Current segment:")).toContainText("2");
    await expect(startNext).toBeDisabled();
  });

  test("the admin accepts and unlocks single lanes without a device", async ({
    adminPage: page,
    admin,
    course,
    baseURL,
  }) => {
    const match = await createMatch(admin);
    const first = await seedEntry(admin, match.id, 1);
    const second = await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    const lane1 = (await createPairing(admin, match.id, 1)).token;
    await deviceLock(baseURL!, lane1, 1, { "10": course.segmentOneShots });
    await setCounts(admin, match.id, first.entryId, 1, { "10": course.segmentOneShots }, true);
    await openMatch(page, match.id);
    const room = section(page, "Control room");
    const awaiting = laneRow(room, 2);
    await expect(awaiting.getByText("Awaiting acceptance")).toBeVisible();

    await awaiting.getByRole("button", { name: "Control room lane 2: Accept" }).click();
    await expect(awaiting.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(room.getByRole("button", { name: "Start next segment" })).toBeEnabled();

    await laneRow(room, 1).getByRole("button", { name: "Control room lane 1: Unlock" }).click();
    await expect(laneRow(room, 1).getByText("Open", { exact: true })).toBeVisible();
    await expect(room.getByRole("button", { name: "Start next segment" })).toBeDisabled();
  });

  test("control room action buttons show busy state while a request is in flight", async ({
    adminPage: page,
    admin,
    course,
    baseURL,
  }) => {
    const match = await createMatch(admin);
    await seedEntry(admin, match.id, 1);
    await seedEntry(admin, match.id, 2);
    await setStatus(admin, match.id, "active");
    const lane1 = (await createPairing(admin, match.id, 1)).token;
    const lane2 = (await createPairing(admin, match.id, 2)).token;
    await deviceLock(baseURL!, lane1, 1, { "10": course.segmentOneShots });
    await deviceLock(baseURL!, lane2, 1, { "10": course.segmentOneShots });
    await openMatch(page, match.id);

    let release!: () => void;
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**/api/matches/${match.id}/accept-all`, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      started();
      await gate;
      await route.continue();
    });

    const room = section(page, "Control room");
    const acceptAll = room.getByRole("button", { name: "Accept all" });
    const startNext = room.getByRole("button", { name: "Start next segment" });
    await expect(acceptAll).toBeEnabled();
    await acceptAll.click();
    await requestStarted;

    await expect(acceptAll).toBeDisabled();
    await expect(acceptAll).toHaveAttribute("aria-busy", "true");
    await expect(startNext).toBeDisabled();

    release();
    await expect(room.getByText("Accepted", { exact: true })).toHaveCount(2);
    await expect(acceptAll).not.toHaveAttribute("aria-busy", "true");
    await expect(startNext).toBeEnabled();
  });
});
