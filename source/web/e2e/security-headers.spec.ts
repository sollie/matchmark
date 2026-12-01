import type { Page } from "@playwright/test";
import {
  addEntry,
  createMatch,
  createPairing,
  createShooter,
  defaultCourse,
  expect,
  openMatch,
  section,
  setCounts,
  setStatus,
  setVisibility,
  test,
  uniqueName,
} from "./helpers";

const pixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
);

async function attachErrorCollectors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const cspViolations: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  await page.exposeFunction("__recordCspViolation", (detail: string) => {
    cspViolations.push(detail);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const record = (window as unknown as { __recordCspViolation?: (detail: string) => void })
        .__recordCspViolation;
      record?.(`${event.effectiveDirective}: ${event.blockedURI || "inline"}`);
    });
  });

  return { consoleErrors, pageErrors, cspViolations };
}

test.describe("security headers and CSP", () => {
  test("SPA HTML, static assets, and API responses send security headers", async ({ request }) => {
    for (const path of ["/", "/theme-init.js", "/api/rulebook"]) {
      const response = await request.get(path);
      expect(response.ok()).toBe(true);
      const headers = response.headers();
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      const csp = headers["content-security-policy"] ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("base-uri 'self'");
    }
  });

  test("Spectator, Scorer, Admin, Results, and Scorecard load with zero console or CSP errors", async ({
    adminPage,
    admin,
    browser,
    baseURL,
  }) => {
    const course = await defaultCourse(admin);
    const shots = course.segmentOneShots;
    const match = await createMatch(admin, { name: uniqueName("CSP Check") });
    const shooter = await createShooter(admin);
    const otherShooter = await createShooter(admin);
    const entry = await addEntry(admin, match.id, shooter.id, 1);
    await addEntry(admin, match.id, otherShooter.id, 2);
    await setVisibility(admin, match.id, {});
    await setStatus(admin, match.id, "active");
    const pairing = await createPairing(admin, match.id, 1);

    const logoRes = await admin.put("/api/club/logo", {
      headers: { "Content-Type": "image/png" },
      data: pixelPng,
    });
    expect(logoRes.status()).toBe(204);

    const spectatorContext = await browser.newContext({ baseURL });
    const scorerContext = await browser.newContext({ baseURL });
    try {
      const adminErrors = await attachErrorCollectors(adminPage);
      const spectatorPage = await spectatorContext.newPage();
      const spectatorErrors = await attachErrorCollectors(spectatorPage);
      const scorerPage = await scorerContext.newPage();
      const scorerErrors = await attachErrorCollectors(scorerPage);

      await spectatorPage.goto("/");
      await spectatorPage.getByLabel("Match").selectOption(String(match.id));
      await expect(spectatorPage.getByRole("table")).toBeVisible();
      const clubLogo = spectatorPage.locator(".club-badge img");
      await expect(clubLogo).toBeVisible();
      await expect
        .poll(() => clubLogo.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);

      await setCounts(admin, match.id, entry, 1, { x: 2, "10": shots - 2 }, true);
      await expect(spectatorPage.getByRole("table")).toContainText(String(shots * 10));

      await scorerPage.goto(`/score#token=${encodeURIComponent(pairing.token)}`);
      await expect(scorerPage.getByText("This device is paired to lane 1.")).toBeVisible();

      await openMatch(adminPage, match.id);
      const pairings = section(adminPage, "Scorer pairing");
      await pairings.getByLabel("Pairing lane").selectOption({ label: "Lane 1" });
      await pairings.getByRole("button", { name: "Create pairing link" }).click();
      await expect(pairings.getByRole("img", { name: "QR code pairing lane 1" })).toBeVisible();

      await setStatus(admin, match.id, "finished");

      await spectatorPage.goto(`/results/${match.id}`);
      await expect(spectatorPage.getByRole("heading", { name: match.name })).toBeVisible();

      await spectatorPage.goto(`/scorecard/${match.id}/1`);
      const scorecardImg = spectatorPage.getByRole("img", { name: /^Scorecard for .+, lane 1$/ });
      await expect(scorecardImg).toBeVisible();
      await expect
        .poll(() => scorecardImg.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);

      expect(adminErrors.consoleErrors).toEqual([]);
      expect(adminErrors.pageErrors).toEqual([]);
      expect(adminErrors.cspViolations).toEqual([]);
      expect(spectatorErrors.consoleErrors).toEqual([]);
      expect(spectatorErrors.pageErrors).toEqual([]);
      expect(spectatorErrors.cspViolations).toEqual([]);
      expect(scorerErrors.consoleErrors).toEqual([]);
      expect(scorerErrors.pageErrors).toEqual([]);
      expect(scorerErrors.cspViolations).toEqual([]);
    } finally {
      await spectatorContext.close();
      await scorerContext.close();
      await admin.delete("/api/club/logo");
    }
  });
});
