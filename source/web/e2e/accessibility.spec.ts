import { createMatch, expect, openMatch, test } from "./helpers";

test.describe("skip to main content", () => {
  for (const path of ["/", "/admin", "/score"]) {
    test(`tabbing from top of ${path} focuses the skip link and jumps to main`, async ({
      page,
      adminPage,
    }) => {
      void adminPage;
      await page.goto(path);
      await expect(page.locator("main").first()).toBeVisible();
      await page.keyboard.press("Tab");
      const skip = page.getByRole("link", { name: "Skip to main content" });
      await expect(skip).toBeFocused();
      await expect(skip).toBeVisible();
      const box = await skip.boundingBox();
      expect(box && box.width > 10 && box.height > 10).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page.locator("main").first()).toBeFocused();
    });
  }
});

test.describe("overlay accessibility", () => {
  test.beforeEach(async ({ page, adminPage }) => {
    void adminPage;
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/admin");
  });

  test("the More drawer traps focus and returns it to the tab on Escape @smoke", async ({
    page,
  }) => {
    const more = page.getByRole("navigation", { name: "Admin tabs" }).getByRole("button", {
      name: "More",
    });
    await more.click();
    const drawer = page.getByRole("dialog", { name: "More" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Dismiss" })).toBeVisible();

    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const inside = await drawer.evaluate((el) => el.contains(document.activeElement));
      expect(inside).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test("overlay animations are disabled under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page
      .getByRole("navigation", { name: "Admin tabs" })
      .getByRole("button", { name: "More" })
      .click();
    const drawer = page.getByRole("dialog", { name: "More" });
    await expect(drawer).toBeVisible();
    const names = await drawer.evaluate((el) => [
      getComputedStyle(el).animationName,
      getComputedStyle(el.previousElementSibling!).animationName,
    ]);
    expect(names).toEqual(["none", "none"]);
  });
});

test.describe("global ergonomics and transitions", () => {
  test("interactive controls, headings, root overscroll, and button transitions are configured", async ({
    adminPage: page,
    browserName,
  }) => {
    await page.goto("/admin");
    const heading = page.getByRole("heading", { name: "Matches" });
    await expect(heading).toBeVisible();
    const button = page.getByRole("button", { name: "Create match" });
    await expect(button).toBeVisible();

    const rootOverscroll = await page.evaluate(
      () => getComputedStyle(document.documentElement).overscrollBehavior,
    );
    const headingScrollMarginTop = await heading.evaluate((el) =>
      parseFloat(getComputedStyle(el).scrollMarginTop),
    );
    const buttonStyles = await button.evaluate((el) => ({
      touchAction: getComputedStyle(el).touchAction,
      tapHighlight: getComputedStyle(el).getPropertyValue("-webkit-tap-highlight-color"),
      transitionProperty: getComputedStyle(el).transitionProperty,
    }));

    expect(rootOverscroll).toBe("none");
    expect(headingScrollMarginTop).toBeGreaterThanOrEqual(48);
    expect(buttonStyles.touchAction).toBe("manipulation");
    if (browserName !== "firefox") {
      expect(buttonStyles.tapHighlight).toBe("rgba(0, 0, 0, 0)");
    }
    expect(buttonStyles.transitionProperty).toContain("background-color");
    expect(buttonStyles.transitionProperty).toContain("scale");
  });

  test("dialogs, drawers, select popups, and the shooter picker contain scroll chaining", async ({
    adminPage: page,
    admin,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/admin");
    await page
      .getByRole("navigation", { name: "Admin tabs" })
      .getByRole("button", { name: "More" })
      .click();
    const drawer = page.getByRole("dialog", { name: "More" });
    await expect(drawer).toBeVisible();
    expect(await drawer.evaluate((el) => getComputedStyle(el).overscrollBehavior)).toBe("contain");
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 1440, height: 900 });
    const courseSelect = page.getByLabel("Course of fire");
    await courseSelect.click();
    const selectList = page.getByRole("listbox").first();
    await expect(selectList).toBeVisible();
    expect(await selectList.evaluate((el) => getComputedStyle(el).overscrollBehavior)).toBe(
      "contain",
    );
    await page.keyboard.press("Escape");

    const match = await createMatch(admin);
    await openMatch(page, match.id);
    const shooterInput = page.getByRole("combobox", { name: "Shooter" });
    await shooterInput.click();
    const pickerList = page.getByRole("listbox", { name: "Shooter" });
    await expect(pickerList).toBeVisible();
    expect(await pickerList.evaluate((el) => getComputedStyle(el).overscrollBehavior)).toBe(
      "contain",
    );
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Delete match" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete match" });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => getComputedStyle(el).overscrollBehavior)).toBe("contain");
  });

  test("dialogs, drawers, menus, and buttons work under reduced motion without errors", async ({
    adminPage: page,
    admin,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/admin");

    await page
      .getByRole("navigation", { name: "Admin tabs" })
      .getByRole("button", { name: "More" })
      .click();
    const drawer = page.getByRole("dialog", { name: "More" });
    await expect(drawer).toBeVisible();
    const drawerAnimations = await drawer.evaluate((el) => [
      getComputedStyle(el).animationName,
      getComputedStyle(el.previousElementSibling!).animationName,
    ]);
    expect(drawerAnimations).toEqual(["none", "none"]);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Account menu" }).click();
    const menuGroup = page.getByRole("group", { name: "Account menu" });
    await expect(menuGroup).toBeVisible();
    const menuAnimation = await menuGroup.evaluate(
      (el) => getComputedStyle(el.parentElement!).animationName,
    );
    expect(menuAnimation).toBe("none");
    await page.keyboard.press("Escape");
    await expect(menuGroup).toHaveCount(0);

    const createButton = page.getByRole("button", { name: "Create match" });
    await expect(createButton).toBeVisible();
    const buttonMotion = await createButton.evaluate((el) => ({
      transitionProperty: getComputedStyle(el).transitionProperty,
      transitionDuration: parseFloat(getComputedStyle(el).transitionDuration),
    }));
    expect(buttonMotion.transitionProperty).toContain("background-color");
    expect(buttonMotion.transitionProperty).not.toContain("scale");
    expect(buttonMotion.transitionDuration).toBeGreaterThan(0.01);

    const match = await createMatch(admin);
    await openMatch(page, match.id);
    await page.getByRole("button", { name: "Delete match" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete match" });
    await expect(dialog).toBeVisible();
    const dialogAnimations = await dialog.evaluate((el) => [
      getComputedStyle(el).animationName,
      getComputedStyle(el.previousElementSibling!).animationName,
    ]);
    expect(dialogAnimations).toEqual(["none", "none"]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
