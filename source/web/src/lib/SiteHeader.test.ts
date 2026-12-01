import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import SiteHeader from "./SiteHeader.svelte";
import { club } from "./club.svelte";
import { router } from "./router.svelte";
import { admin } from "./session.svelte";

afterEach(() => {
  router.path = "/";
  admin.authed = false;
  admin.isAdmin = false;
  admin.canDownloadBackup = false;
  club.name = "";
  club.hasLogo = false;
  club.logoWidth = 0;
  club.logoHeight = 0;
  club.version = 0;
});

describe("SiteHeader", () => {
  it("opens a menu with the theme group and an admin link on public routes", async () => {
    const user = userEvent.setup();
    render(SiteHeader);
    await user.click(screen.getByRole("button", { name: "Menu" }));
    expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Admin" }).getAttribute("href")).toBe("/admin");
  });

  it("offers only the theme group on the scorer route", async () => {
    router.path = "/score";
    const user = userEvent.setup();
    render(SiteHeader);
    await user.click(screen.getByRole("button", { name: "Menu" }));
    expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("sets explicit dimensions and high fetchpriority on the club logo", () => {
    club.name = "Oslo PPC";
    club.hasLogo = true;
    club.logoWidth = 160;
    club.logoHeight = 80;
    club.version = 3;
    const { container } = render(SiteHeader);
    const logo = container.querySelector(".club-badge img");
    expect(logo?.getAttribute("width")).toBe("160");
    expect(logo?.getAttribute("height")).toBe("80");
    expect(logo?.getAttribute("fetchpriority")).toBe("high");
  });

  describe("on admin routes", () => {
    function signIn(isAdmin: boolean, canDownloadBackup = false) {
      router.path = "/admin";
      Object.assign(admin, { authed: true, username: "pat", isAdmin, canDownloadBackup });
    }

    it("shows the account menu instead of the sign-in link, closed on Escape", async () => {
      signIn(true, true);
      const user = userEvent.setup();
      render(SiteHeader);
      expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
      const trigger = screen.getByRole("button", { name: "Account menu" });
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      await user.click(trigger);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
      await user.keyboard("{Escape}");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });

    it("truncates a long username cleanly inside the account menu", async () => {
      const longName = "administrator_with_an_unusually_long_username_for_truncation";
      router.path = "/admin";
      Object.assign(admin, { authed: true, username: longName, isAdmin: true });
      const user = userEvent.setup();
      render(SiteHeader);
      await user.click(screen.getByRole("button", { name: "Account menu" }));
      const nameEl = screen.getByText(longName);
      expect(nameEl.classList.contains("truncate")).toBe(true);
      expect(nameEl.parentElement?.classList.contains("min-w-0")).toBe(true);
      const group = screen.getByRole("group", { name: "Account menu" });
      expect(group.classList.contains("min-w-0")).toBe(true);
      expect(group.parentElement?.className).toContain("max-w-");
    });
  });
});
