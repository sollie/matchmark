import {
  addEntry,
  createMatch,
  createShooter,
  defaultCourse,
  expect,
  row,
  setCounts,
  setStatus,
  setVisibility,
  test,
  uniqueName,
} from "./helpers";

test.describe("results", () => {
  test("a finished match shows ranked results per category and links from the spectator page", async ({
    page,
    admin,
  }) => {
    const course = await defaultCourse(admin);
    const shots = course.segmentOneShots;
    const match = await createMatch(admin, { name: uniqueName("Results") });
    const known = await createShooter(admin, {
      waid: String(Math.floor(Math.random() * 9e6) + 1e6),
    });
    const fresh = await createShooter(admin);
    const first = await addEntry(admin, match.id, known.id, 1);
    const second = await addEntry(admin, match.id, fresh.id, 2);
    await setVisibility(admin, match.id, {});
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, first, 1, { x: 2, "10": shots - 2 }, true);
    await setCounts(admin, match.id, second, 1, { x: shots }, true);
    await setStatus(admin, match.id, "finished");

    await page.goto("/");
    await page.getByLabel("Match").selectOption(String(match.id));
    await page.getByRole("link", { name: "View results" }).click();
    await expect(page).toHaveURL(`/results/${match.id}`);

    await expect(page.getByRole("heading", { name: match.name })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Revolver 1500" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "New shooters" })).toBeVisible();
    await expect(row(page, known.last_name).first().getByRole("cell").first()).toHaveText("2");
    await expect(row(page, fresh.last_name).first().getByRole("cell").first()).toHaveText("1");
    await expect(page.getByRole("cell", { name: known.waid })).toBeVisible();
    await expect(
      page.getByRole("table", { name: `Score card for ${fresh.first_name} ${fresh.last_name}` }),
    ).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download PDF" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/-results\.pdf$/);
  });

  test("the Classification column shows the Classification and hides Unclassified", async ({
    page,
    admin,
  }) => {
    const course = await defaultCourse(admin);
    const match = await createMatch(admin, { name: uniqueName("Class") });
    const unclassify = await admin.put(`/api/matches/${match.id}`, {
      data: { name: match.name, date: match.date, course: match.course, classified: false },
    });
    expect(unclassify.ok()).toBe(true);
    const classed = await createShooter(admin);
    const unclassed = await createShooter(admin);
    const first = await addEntry(admin, match.id, classed.id, 1);
    const second = await addEntry(admin, match.id, unclassed.id, 2);
    await setVisibility(admin, match.id, {});
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, first, 1, { x: course.segmentOneShots }, true);
    await setCounts(admin, match.id, second, 1, { "10": course.segmentOneShots }, true);
    await setStatus(admin, match.id, "finished");

    await page.route("**/api/spectator/matches/*/results", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const rows = body.categories[0].rows;
      rows[0].classification = { value: 4, name: "Master" };
      rows[1].classification = { value: 0, name: "Unclassified" };
      await route.fulfill({ response, json: body });
    });
    await page.goto(`/results/${match.id}`);

    await expect(page.getByRole("columnheader", { name: "Classification" })).toBeVisible();
    await expect(
      row(page, classed.last_name).first().getByRole("cell", { name: "Master" }),
    ).toBeVisible();
    await expect(row(page, unclassed.last_name).first()).not.toContainText("Unclassified");
  });

  test("a large viewport stacks categories in one column and fits a 150-shot table without overflow", async ({
    page,
    admin,
  }) => {
    const course = await defaultCourse(admin);
    const match = await createMatch(admin, { name: uniqueName("Wide") });
    const shooter = await createShooter(admin, {
      first_name: "Alexander",
      last_name: "GUSTAVSSON",
      club: "Oslo Pistolklubb Nord",
      country: "NOR",
      waid: String(Math.floor(Math.random() * 9e6) + 1e6),
    });
    const entry = await addEntry(admin, match.id, shooter.id, 1);
    await setVisibility(admin, match.id, {});
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, entry, 1, { x: course.segmentOneShots }, true);
    await setStatus(admin, match.id, "finished");

    await page.route("**/api/spectator/matches/*/results", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const fullRow = {
        ...body.categories[0].rows[0],
        classification: { value: 5, name: "High Master" },
        segments: [
          { segment: 1, score: 240 },
          { segment: 2, score: 180 },
          { segment: 3, score: 238 },
          { segment: 4, score: 239 },
          { segment: 5, score: 295 },
          { segment: 6, score: 294 },
        ],
        total: 1486,
        x_count: 92,
      };
      body.segments = [1, 2, 3, 4, 5, 6];
      body.categories = [
        { ...body.categories[0], category: "Alpha class", rows: [fullRow] },
        { ...body.categories[0], category: "Bravo class", rows: [fullRow] },
      ];
      await route.fulfill({ response, json: body });
    });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`/results/${match.id}`);

    const alpha = await page.getByRole("heading", { name: "Alpha class" }).boundingBox();
    const bravo = await page.getByRole("heading", { name: "Bravo class" }).boundingBox();
    expect(alpha).not.toBeNull();
    expect(bravo).not.toBeNull();
    expect(Math.abs(bravo!.x - alpha!.x)).toBeLessThan(4);
    expect(bravo!.y).toBeGreaterThan(alpha!.y + alpha!.height);

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    const region = page.getByRole("region", { name: "Standings, Alpha class" });
    const fits = await region.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits).toBe(true);

    const clubCell = region.getByRole("cell", { name: "Oslo Pistolklubb Nord" });
    const clubBox = await clubCell.boundingBox();
    expect(clubBox).not.toBeNull();
    expect(clubBox!.height).toBeLessThan(48);
  });

  test("a phone shows the categories stacked", async ({ page, admin }) => {
    const match = await createMatch(admin, { name: uniqueName("Narrow") });
    const shooter = await createShooter(admin);
    await addEntry(admin, match.id, shooter.id, 1);
    await setStatus(admin, match.id, "active");
    await setStatus(admin, match.id, "finished");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`/results/${match.id}`);
    await expect(page.getByRole("heading", { name: match.name })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });

  test("segment columns use short headings with full-name tooltips in standings and score cards", async ({
    page,
    admin,
  }) => {
    const course = await defaultCourse(admin);
    const match = await createMatch(admin, { name: uniqueName("ShortHeadings") });
    const shooter = await createShooter(admin);
    const entry = await addEntry(admin, match.id, shooter.id, 1);
    await setVisibility(admin, match.id, {});
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, entry, 1, { x: course.segmentOneShots }, true);
    await setStatus(admin, match.id, "finished");

    await page.goto(`/results/${match.id}`);

    const expected: [string, string][] = [
      ["M1", "Match 1"],
      ["M2", "Match 2"],
      ["M3", "Match 3"],
      ["M4", "Match 4"],
      ["Stage 1+2", "Match 5 · Stage 1+2"],
      ["Stage 3+4", "Match 5 · Stage 3+4"],
    ];

    const standings = page.getByRole("region", { name: "Standings, Revolver 1500" });
    const scoreCard = page.getByRole("table", {
      name: `Score card for ${shooter.first_name} ${shooter.last_name}`,
    });

    for (const [shortName, fullName] of expected) {
      await expect(
        standings.getByRole("columnheader", { name: shortName, exact: true }),
      ).toHaveAttribute("title", fullName);
      await expect(
        scoreCard.getByRole("columnheader", { name: shortName, exact: true }),
      ).toHaveAttribute("title", fullName);
    }
  });

  test("a phone scrolls horizontally while keeping rank and shooter sticky on the left", async ({
    page,
    admin,
  }) => {
    const course = await defaultCourse(admin);
    const match = await createMatch(admin, { name: uniqueName("MobileSticky") });
    const shooter = await createShooter(admin, {
      first_name: "Henrik",
      last_name: "SOLBERG",
      club: "Bergen Pistolklubb",
      country: "NOR",
      waid: String(Math.floor(Math.random() * 9e6) + 1e6),
    });
    const entry = await addEntry(admin, match.id, shooter.id, 1);
    await setVisibility(admin, match.id, {});
    await setStatus(admin, match.id, "active");
    await setCounts(admin, match.id, entry, 1, { x: course.segmentOneShots }, true);
    await setStatus(admin, match.id, "finished");

    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`/results/${match.id}`);

    const region = page.getByRole("region", { name: "Standings, Revolver 1500" });
    await expect(region).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    const overflow = await region.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth);

    await region.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });

    const regionBox = await region.boundingBox();
    const rankHeaderBox = await region.getByRole("columnheader", { name: "#" }).boundingBox();
    const shooterHeaderBox = await region
      .getByRole("columnheader", { name: "Shooter" })
      .boundingBox();
    const rankCellBox = await row(region, shooter.last_name)
      .getByRole("cell")
      .first()
      .boundingBox();
    const shooterCellBox = await region
      .getByRole("cell", { name: `${shooter.first_name} ${shooter.last_name}` })
      .boundingBox();
    const totalHeaderBox = await region.getByRole("columnheader", { name: "Total" }).boundingBox();

    expect(regionBox).not.toBeNull();
    expect(rankHeaderBox).not.toBeNull();
    expect(shooterHeaderBox).not.toBeNull();
    expect(rankCellBox).not.toBeNull();
    expect(shooterCellBox).not.toBeNull();
    expect(totalHeaderBox).not.toBeNull();

    expect(Math.abs(rankHeaderBox!.x - regionBox!.x)).toBeLessThan(4);
    expect(Math.abs(rankCellBox!.x - regionBox!.x)).toBeLessThan(4);
    expect(shooterHeaderBox!.x).toBeGreaterThanOrEqual(rankHeaderBox!.x + rankHeaderBox!.width - 1);
    expect(shooterCellBox!.x).toBeGreaterThanOrEqual(rankCellBox!.x + rankCellBox!.width - 1);
    expect(shooterCellBox!.x + shooterCellBox!.width).toBeLessThan(regionBox!.x + regionBox!.width);
    expect(totalHeaderBox!.x + totalHeaderBox!.width).toBeLessThanOrEqual(
      regionBox!.x + regionBox!.width + 2,
    );
  });

  test("an unfinished match has no results", async ({ page, admin }) => {
    const match = await createMatch(admin, { name: uniqueName("Unfinished"), status: "active" });
    await page.goto(`/results/${match.id}`);
    await expect(page.getByText("Results are not available for this match.")).toBeVisible();
  });
});
