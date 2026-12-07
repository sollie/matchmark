import type { APIRequestContext } from "@playwright/test";
import {
  createMatch,
  createPairing,
  entryCard,
  expect,
  openMatch,
  section,
  seedEntry,
  setCounts,
  setStatus,
  test,
} from "./helpers";

const deviceTokenKey = "mm_device_token";

async function seedActive(api: APIRequestContext, lanes: number[]) {
  const match = await createMatch(api);
  const entries = [];
  for (const lane of lanes) entries.push(await seedEntry(api, match.id, lane));
  await setStatus(api, match.id, "active");
  return { match, entries };
}

test.describe("pairing and scorer device", () => {
  test("the admin creates a pairing link and the device shows its lane and score lane", async ({
    adminPage: page,
    admin,
    openDevice,
  }) => {
    const { match, entries } = await seedActive(admin, [1, 2, 3]);
    await openMatch(page, match.id);

    const pairing = section(page, "Scorer pairing");
    await page.getByLabel("Pairing lane").selectOption({ label: "Lane 1" });
    await pairing.getByRole("button", { name: "Create pairing link" }).click();
    await expect(pairing.getByRole("img", { name: "QR code pairing lane 1" })).toBeVisible();
    const link = await pairing.getByLabel("Pairing link").inputValue();
    expect(link).toContain("/score#token=");

    const scorer = await openDevice(decodeURIComponent(new URL(link).hash.slice("#token=".length)));
    await expect(
      scorer.getByRole("heading", {
        name: `Scoring lane 2: ${entries[1].shooter.first_name} ${entries[1].shooter.last_name}`,
      }),
    ).toBeVisible();
    await expect(scorer.getByText("This device is paired to lane 1.")).toBeVisible();
  });

  test("the admin can copy the pairing link and sees feedback on success and clipboard failure", async ({
    adminPage: page,
    admin,
  }) => {
    const errors: Error[] = [];
    page.on("pageerror", (err) => errors.push(err));

    const { match } = await seedActive(admin, [1, 2]);
    await openMatch(page, match.id);

    const pairing = section(page, "Scorer pairing");
    await page.getByLabel("Pairing lane").selectOption({ label: "Lane 1" });
    await pairing.getByRole("button", { name: "Create pairing link" }).click();
    const link = await pairing.getByLabel("Pairing link").inputValue();
    expect(link).toContain("/score#token=");

    await page.evaluate(() => {
      let mode: "ok" | "fail" = "ok";
      const written: string[] = [];
      Object.defineProperty(window, "__clipboardTest", {
        value: {
          written,
          setMode(next: "ok" | "fail") {
            mode = next;
          },
        },
        configurable: true,
      });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText(text: string) {
            if (mode === "fail") return Promise.reject(new Error("denied"));
            written.push(text);
            return Promise.resolve();
          },
        },
        configurable: true,
      });
    });

    const copyButton = pairing.getByRole("button", { name: "Copy link" });
    await copyButton.click();
    await expect(pairing.getByRole("status")).toHaveText("Pairing link copied.");
    const copied = await page.evaluate(
      () =>
        (window as unknown as { __clipboardTest: { written: string[] } }).__clipboardTest.written,
    );
    expect(copied).toEqual([link]);

    await page.evaluate(() => {
      (
        window as unknown as { __clipboardTest: { setMode: (m: "ok" | "fail") => void } }
      ).__clipboardTest.setMode("fail");
    });
    await copyButton.click();
    await expect(pairing.getByRole("status")).toHaveText(
      "Copy failed. Select the link and copy it manually.",
    );
    expect(errors).toEqual([]);
  });

  test("the scorer shows no site chrome", async ({ admin, openDevice }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await scorer.setViewportSize({ width: 390, height: 844 });
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();
    await expect(scorer.getByRole("link", { name: "Source code on GitHub" })).toHaveCount(0);
    await expect(scorer.locator(".site-header")).toHaveCount(0);
    await expect(scorer.getByText("Paired", { exact: true })).toBeVisible();
  });

  test("the total and Save stay visible on a small phone without scrolling", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await scorer.setViewportSize({ width: 393, height: 659 });
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();
    await expect(scorer.locator(".summary .total")).toBeInViewport();
    await expect(scorer.getByRole("button", { name: "Save" })).toBeInViewport();
  });

  test("the score lane wraps from the last manned lane to the first", async ({
    admin,
    openDevice,
  }) => {
    const { match, entries } = await seedActive(admin, [1, 4, 7]);
    const pairing = await createPairing(admin, match.id, 7);
    const scorer = await openDevice(pairing.token);
    await expect(
      scorer.getByRole("heading", {
        name: `Scoring lane 1: ${entries[0].shooter.first_name} ${entries[0].shooter.last_name}`,
      }),
    ).toBeVisible();
    await expect(scorer.getByText("This device is paired to lane 7.")).toBeVisible();
  });

  test(
    "the scorer sees a running total and a mismatch message, then saves and locks",
    { tag: "@smoke" },
    async ({ adminPage: page, admin, openDevice }) => {
      const { match, entries } = await seedActive(admin, [1, 2]);
      const pairing = await createPairing(admin, match.id, 1);
      const scorer = await openDevice(pairing.token);
      await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

      await scorer.getByRole("button", { name: "Increase 10", exact: true }).click();
      await scorer.getByRole("button", { name: "Increase 10", exact: true }).click();
      await expect(scorer.getByText("/ 24")).toBeVisible();
      await expect(scorer.locator(".total strong")).toHaveText("2");
      await expect(scorer.getByText("22 to go")).toBeVisible();
      await scorer.getByRole("button", { name: "Decrease 10", exact: true }).click();
      await expect(scorer.locator(".total strong")).toHaveText("1");

      await scorer.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        scorer.getByText("Ring counts must add up to 24 shots (entered 1).", { exact: true }),
      ).toBeVisible();

      await scorer.getByLabel("10 count", { exact: true }).fill("16");
      await scorer.getByLabel("9 count", { exact: true }).fill("8");
      await expect(scorer.locator(".total strong")).toHaveText("24");
      await expect(scorer.getByText("✓ Shots match")).toBeVisible();
      await expect(
        scorer.getByRole("button", { name: "Lock segment", exact: true }),
      ).toBeDisabled();
      await expect(scorer.locator("#save-status")).toHaveText(
        "Unsaved changes: press Save, then Lock segment.",
      );
      await scorer.getByRole("button", { name: "Save", exact: true }).click();
      await expect(scorer.locator("#save-status")).toHaveText("Saved ✓");
      await scorer.getByRole("button", { name: "Lock segment", exact: true }).click();
      await expect(scorer.getByText("Segment locked", { exact: true })).toBeVisible();

      await openMatch(page, match.id);
      const segment = entryCard(page, entries[1].shooter.last_name)
        .getByRole("group", { name: /^Lane \d+ / })
        .first();
      await expect(segment.getByText("Awaiting acceptance", { exact: true })).toBeVisible();
    },
  );

  test("a locked segment is read-only for the scorer and the admin sees who locked it", async ({
    adminPage: page,
    admin,
    openDevice,
  }) => {
    const { match, entries } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await scorer.getByLabel("10 count", { exact: true }).fill("24");
    await scorer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(scorer.locator("#save-status")).toHaveText("Saved ✓");
    await scorer.getByRole("button", { name: "Lock segment", exact: true }).click();

    await expect(scorer.getByText("🔒 Match 1 is locked.")).toBeVisible();
    await expect(scorer.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await expect(scorer.getByRole("button", { name: "Lock segment", exact: true })).toHaveCount(0);
    await expect(scorer.getByLabel("10 count", { exact: true })).toHaveCount(0);

    await openMatch(page, match.id);
    const badge = entryCard(section(page, "Entries and progress"), entries[1].shooter.last_name)
      .getByText("Awaiting acceptance", { exact: true })
      .first();
    await expect(badge).toBeVisible();
    await expect(
      entryCard(section(page, "Entries and progress"), entries[1].shooter.last_name).getByTitle(
        `Scored by lane 1 ${entries[0].shooter.first_name} ${entries[0].shooter.last_name}`,
      ),
    ).toBeVisible();

    await page.getByRole("button", { name: `Lane ${entries[1].lane} segment 1: Accept` }).click();
    await expect(
      entryCard(page, entries[1].shooter.last_name).getByText("Accepted", { exact: true }).first(),
    ).toBeVisible();
    await expect(badge).toHaveCount(0);
  });

  test("the admin entries refresh when a scorer locks a segment without reloading", async ({
    adminPage: page,
    admin,
    openDevice,
  }) => {
    const { match, entries } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    await openMatch(page, match.id);
    const lockedBadge = entryCard(page, entries[1].shooter.last_name).getByText(
      "Awaiting acceptance",
      {
        exact: true,
      },
    );
    await expect(lockedBadge).toHaveCount(0);

    const scorer = await openDevice(pairing.token);
    await scorer.getByLabel("10 count", { exact: true }).fill("24");
    await scorer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(scorer.locator("#save-status")).toHaveText("Saved ✓");
    await scorer.getByRole("button", { name: "Lock segment", exact: true }).click();

    await expect(lockedBadge.first()).toBeVisible();
  });

  test("revoking a pairing returns the device to the pairing screen without a reload", async ({
    adminPage: page,
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();
    expect(await scorer.evaluate((key) => localStorage.getItem(key), deviceTokenKey)).toBe(
      pairing.token,
    );

    await openMatch(page, match.id);
    const pairings = section(page, "Scorer pairing");
    await expect(pairings.getByRole("row").filter({ hasText: "paired" }).first()).toBeVisible();
    await pairings
      .getByRole("row")
      .filter({ hasText: "paired" })
      .getByRole("button", { name: "Revoke" })
      .click();
    const revokeDialog = page.getByRole("dialog");
    await expect(revokeDialog).toBeVisible();
    await revokeDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(revokeDialog).toHaveCount(0);
    await expect(pairings.getByText("paired", { exact: true })).toBeVisible();

    await pairings
      .getByRole("row")
      .filter({ hasText: "paired" })
      .getByRole("button", { name: "Revoke" })
      .click();
    await expect(revokeDialog).toBeVisible();
    await revokeDialog.getByRole("button", { name: "Revoke" }).click();
    await expect(pairings.getByText("revoked", { exact: true })).toBeVisible();

    await expect(
      scorer.getByText(
        "Pairing ended — this device was unpaired or replaced by the admin. Ask the admin for a new pairing link.",
      ),
    ).toBeVisible();
    await expect(scorer.getByRole("heading", { name: "Not paired" })).toHaveCount(0);
    expect(await scorer.evaluate((key) => localStorage.getItem(key), deviceTokenKey)).toBeNull();
  });

  test("an admin lock and unlock show on the scorer screen without a reload", async ({
    admin,
    openDevice,
  }) => {
    const { match, entries } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

    const base = `/api/matches/${match.id}/entries/${entries[1].entryId}/segments/1`;
    await setCounts(admin, match.id, entries[1].entryId, 1, { "10": 24 }, true);
    await expect(scorer.getByText("🔒 Match 1 is locked.")).toBeVisible();
    await expect(scorer.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);

    await admin.post(`${base}/unlock`);
    await expect(scorer.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  });

  test("unpairing a device forgets the pairing and a reload stays unpaired", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

    const footer = scorer.getByRole("contentinfo");
    await expect(
      scorer.getByRole("main").getByRole("button", { name: "Unpair device" }),
    ).toHaveCount(0);
    await footer.getByRole("button", { name: "Unpair device" }).click();
    const unpairDialog = scorer.getByRole("dialog");
    await expect(unpairDialog).toBeVisible();
    await expect(unpairDialog).not.toContainText(/unsaved/i);
    await unpairDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(unpairDialog).toHaveCount(0);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

    await footer.getByRole("button", { name: "Unpair device" }).click();
    await expect(unpairDialog).toBeVisible();
    await unpairDialog.getByRole("button", { name: "Unpair device" }).click();
    await expect(scorer.getByRole("heading", { name: "Not paired" })).toBeVisible();
    await expect(
      scorer.getByText("Open a pairing link from the admin to score a lane."),
    ).toBeVisible();
    await expect(scorer.getByRole("heading", { name: /Scoring lane/ })).toHaveCount(0);

    await scorer.reload();
    await expect(scorer.getByRole("heading", { name: "Not paired" })).toBeVisible();
    await expect(
      scorer.getByText("Open a pairing link from the admin to score a lane."),
    ).toBeVisible();
    await expect(scorer.getByRole("heading", { name: /Scoring lane/ })).toHaveCount(0);
  });

  test("unpairing with unsaved counts warns and beforeunload guards unsaved counts", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

    await scorer.getByRole("button", { name: "Increase 10", exact: true }).click();
    await expect(scorer.getByLabel("10 count", { exact: true })).toHaveValue("1");

    await scorer.getByRole("button", { name: "Unpair device" }).click();
    const unpairDialog = scorer.getByRole("dialog");
    await expect(unpairDialog).toBeVisible();
    await expect(unpairDialog).toContainText(/unsaved/i);
    await unpairDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(unpairDialog).toHaveCount(0);
    await expect(scorer.getByLabel("10 count", { exact: true })).toHaveValue("1");

    const beforeUnloadDialog = scorer.waitForEvent("dialog");
    const reloadTrigger = scorer.evaluate(() => window.location.reload());
    const dialog = await beforeUnloadDialog;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await reloadTrigger;
    await expect(scorer.getByLabel("10 count", { exact: true })).toHaveValue("1");

    let unexpectedBeforeUnload = false;
    const onDialog = async (d: { type(): string; dismiss(): Promise<void> }) => {
      if (d.type() === "beforeunload") {
        unexpectedBeforeUnload = true;
        await d.dismiss();
      }
    };
    scorer.on("dialog", onDialog);

    await scorer.getByRole("button", { name: "Decrease 10", exact: true }).click();
    await expect(scorer.getByLabel("10 count", { exact: true })).toHaveValue("0");
    await scorer.reload();
    expect(unexpectedBeforeUnload).toBe(false);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

    await scorer.getByLabel("10 count", { exact: true }).fill("24");
    await scorer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(scorer.locator("#save-status")).toHaveText("Saved ✓");
    await scorer.reload();
    expect(unexpectedBeforeUnload).toBe(false);
    await expect(scorer.getByLabel("10 count", { exact: true })).toHaveValue("24");
    scorer.off("dialog", onDialog);
  });

  test("with one manned lane the device needs admin scoring and the admin can score it", async ({
    adminPage: page,
    admin,
    openDevice,
  }) => {
    const { match, entries } = await seedActive(admin, [1]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(scorer.getByRole("alert")).toHaveText("admin scoring required");

    await openMatch(page, match.id);
    const entryRow = entryCard(page, entries[0].shooter.last_name);
    await page.getByRole("button", { name: `Lane ${entries[0].lane} segment 1: Edit` }).click();
    await page.getByLabel("10", { exact: true }).fill("24");
    await expect(page.getByText("✓ Shots match")).toBeVisible();
    await page.getByRole("button", { name: "Save and lock" }).click();
    await expect(
      entryRow
        .getByRole("group", { name: /^Lane \d+ / })
        .first()
        .getByText("Accepted", { exact: true }),
    ).toBeVisible();
  });

  test("a device paired to a draft match waits and cannot score", async ({ admin, openDevice }) => {
    const match = await createMatch(admin, { status: "draft" });
    await seedEntry(admin, match.id, 1);
    await seedEntry(admin, match.id, 2);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(
      scorer.getByRole("heading", { name: "Waiting for the match to start" }),
    ).toBeVisible();
    await expect(scorer.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  });

  test("the shooter reviews a locked result, disputes it, and the scorer re-scores with values prefilled", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const lane1 = await openDevice((await createPairing(admin, match.id, 1)).token);
    const lane2 = await openDevice((await createPairing(admin, match.id, 2)).token);
    await expect(lane1.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();
    await expect(lane2.getByRole("heading", { name: /Scoring lane 1/ })).toBeVisible();

    await lane1.getByLabel("10 count", { exact: true }).fill("16");
    await lane1.getByLabel("9 count", { exact: true }).fill("8");
    await lane1.getByRole("button", { name: "Save", exact: true }).click();
    await expect(lane1.locator("#save-status")).toHaveText("Saved ✓");
    await lane1.getByRole("button", { name: "Lock segment", exact: true }).click();
    await expect(lane1.getByText("Waiting for", { exact: false })).toBeVisible();

    await expect(lane2.getByLabel("10 count", { exact: true })).toBeVisible();
    await expect(lane2.getByRole("button", { name: "Review result" })).toHaveCount(0);

    await lane2.getByLabel("10 count", { exact: true }).fill("24");
    await lane2.getByRole("button", { name: "Save", exact: true }).click();
    await expect(lane2.locator("#save-status")).toHaveText("Saved ✓");
    await lane2.getByRole("button", { name: "Lock segment", exact: true }).click();
    await expect(lane2.getByText(/Your result for Match 1 awaits your acceptance/)).toBeVisible();
    await lane2.getByRole("button", { name: "Review result" }).click();
    await expect(lane2.getByText("24 hits, 0 X")).toBeVisible();

    await lane2.reload();
    await expect(lane2.getByText(/Your result for Match 1 awaits your acceptance/)).toBeVisible();
    await lane2.getByRole("button", { name: "Review result" }).click();
    await lane2.getByRole("button", { name: "Dispute" }).click();
    await lane2.getByRole("button", { name: "Cancel" }).click();
    await expect(lane2.getByRole("button", { name: "Accept" })).toBeVisible();
    await lane2.getByRole("button", { name: "Dispute" }).click();
    await lane2.getByRole("button", { name: "Confirm dispute" }).click();

    await expect(lane1.getByText(/Disputed: the shooter disputed Match 1/)).toBeVisible();
    await expect(lane1.getByLabel("10 count", { exact: true })).toHaveValue("16");
    await expect(lane1.getByLabel("9 count", { exact: true })).toHaveValue("8");
    await lane1.reload();
    await expect(lane1.getByText(/Disputed: the shooter disputed Match 1/)).toBeVisible();
    await expect(lane1.getByLabel("9 count", { exact: true })).toHaveValue("8");

    await lane1.getByRole("button", { name: "Lock segment", exact: true }).click();
    await expect(lane1.getByText(/Disputed: the shooter disputed/)).toHaveCount(0);
    await expect(lane1.getByText(/Your result for Match 1 awaits your acceptance/)).toBeVisible();
    await lane1.getByRole("button", { name: "Review result" }).click();
    await expect(lane1.getByText("24 hits, 0 X")).toBeVisible();
    await lane1.getByRole("button", { name: "Accept" }).click();
    await expect(lane1.getByText("Result accepted", { exact: true })).toBeVisible();
  });

  test("the scorer scroll container has bottom scroll padding matching the sticky bar", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await scorer.setViewportSize({ width: 393, height: 659 });
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();

    const { scrollPaddingBottom, summaryHeight } = await scorer.evaluate(() => ({
      scrollPaddingBottom: parseFloat(
        getComputedStyle(document.documentElement).scrollPaddingBottom,
      ),
      summaryHeight: document.querySelector(".summary")?.getBoundingClientRect().height ?? 0,
    }));
    expect(summaryHeight).toBeGreaterThan(0);
    expect(scrollPaddingBottom).toBeGreaterThanOrEqual(summaryHeight);
  });

  test("the scorer shows Reconnect now when the stream is stale and recovers on click", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const pairing = await createPairing(admin, match.id, 1);
    const scorer = await openDevice(pairing.token);
    await expect(scorer.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();
    await expect(scorer.getByText("Paired", { exact: true })).toBeVisible();

    await scorer.route("**/api/scorer/stream", (route) =>
      route.fulfill({ status: 503, headers: { "Retry-After": "60" } }),
    );
    await scorer.evaluate(() => window.dispatchEvent(new Event("online")));

    await expect(scorer.getByText("Reconnecting…", { exact: true })).toBeVisible();
    const reconnectButton = scorer.getByRole("button", { name: "Reconnect now" });
    await expect(reconnectButton).toBeVisible();

    await scorer.unroute("**/api/scorer/stream");
    await reconnectButton.click();

    await expect(scorer.getByText("Paired", { exact: true })).toBeVisible();
    await expect(reconnectButton).toHaveCount(0);
  });

  test("Save, Lock, and Accept recover cleanly after dropped network requests without freezing", async ({
    admin,
    openDevice,
  }) => {
    const { match } = await seedActive(admin, [1, 2]);
    const lane1 = await openDevice((await createPairing(admin, match.id, 1)).token);
    const lane2 = await openDevice((await createPairing(admin, match.id, 2)).token);
    await expect(lane1.getByRole("heading", { name: /Scoring lane 2/ })).toBeVisible();
    await expect(lane2.getByRole("heading", { name: /Scoring lane 1/ })).toBeVisible();

    const networkError = "Could not reach the server. Check your connection and try again.";

    await lane1.getByLabel("10 count", { exact: true }).fill("24");
    await lane1.route("**/api/scorer/segments/1", (route) => route.abort("failed"));
    await lane1.getByRole("button", { name: "Save", exact: true }).click();
    await expect(lane1.getByText(networkError).first()).toBeVisible();
    await expect(lane1.getByLabel("10 count", { exact: true })).toHaveValue("24");
    await expect(lane1.getByRole("button", { name: "Save", exact: true })).toBeEnabled();

    await lane1.unroute("**/api/scorer/segments/1");
    await lane1.getByRole("button", { name: "Save", exact: true }).click();
    await expect(lane1.locator("#save-status")).toHaveText("Saved ✓");

    await lane1.route("**/api/scorer/segments/1/lock", (route) => route.abort("failed"));
    await lane1.getByRole("button", { name: "Lock segment", exact: true }).click();
    await expect(lane1.getByText(networkError).first()).toBeVisible();
    await expect(lane1.getByRole("button", { name: "Lock segment", exact: true })).toBeEnabled();

    await lane1.unroute("**/api/scorer/segments/1/lock");
    await lane1.getByRole("button", { name: "Lock segment", exact: true }).click();
    await expect(lane1.getByText("🔒 Match 1 is locked.")).toBeVisible();

    await lane2.getByLabel("10 count", { exact: true }).fill("24");
    await lane2.getByRole("button", { name: "Save", exact: true }).click();
    await expect(lane2.locator("#save-status")).toHaveText("Saved ✓");
    await lane2.getByRole("button", { name: "Lock segment", exact: true }).click();

    await expect(lane1.getByText(/Your result for Match 1 awaits your acceptance/)).toBeVisible();
    await lane1.getByRole("button", { name: "Review result" }).click();

    await lane1.route("**/api/scorer/segments/1/accept", (route) => route.abort("failed"));
    await lane1.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(lane1.getByText(networkError).first()).toBeVisible();
    await expect(lane1.getByRole("button", { name: "Accept", exact: true })).toBeEnabled();

    await lane1.unroute("**/api/scorer/segments/1/accept");
    await lane1.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(lane1.getByText("Result accepted", { exact: true })).toBeVisible();
  });
});
