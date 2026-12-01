import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import ChangePassword from "./ChangePassword.svelte";
import { stubFetch } from "../test/fetch";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ChangePassword", () => {
  it("does not render a main landmark of its own", () => {
    render(ChangePassword);
    expect(screen.queryByRole("main")).toBeNull();
  });

  it("renders Continue as a link to /admin after changing the password", async () => {
    stubFetch((c) => {
      if (c.path === "/api/admin/password") return { status: 204 };
      if (c.path === "/api/admin/session")
        return {
          body: {
            authenticated: true,
            username: "admin",
            is_admin: true,
            must_change_password: false,
            can_download_backup: false,
            waid: "",
          },
        };
      return { status: 200, body: {} };
    });
    const user = userEvent.setup();
    render(ChangePassword);
    await user.type(screen.getByLabelText("Current password"), "current-password-1234");
    await user.type(screen.getByLabelText("New password"), "new-valid-password-5678");
    await user.type(screen.getByLabelText("Confirm new password"), "new-valid-password-5678");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    const link = await screen.findByRole("link", { name: "Continue" });
    expect(link.getAttribute("href")).toBe("/admin");
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });

  it("hides decorative checkmark glyphs in password feedback from assistive technology", async () => {
    const user = userEvent.setup();
    render(ChangePassword);
    await user.type(screen.getByLabelText("New password"), "new-valid-password-5678");
    await user.type(screen.getByLabelText("Confirm new password"), "new-valid-password-5678");

    const lengthStatus = screen.getByText(/16 characters or more/);
    const matchStatus = screen.getByText(/Passwords match/);
    expect(lengthStatus.querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe("✓");
    expect(matchStatus.querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe("✓");
  });

  it("sets enterkeyhint on password inputs", () => {
    render(ChangePassword);
    expect(screen.getByLabelText("Current password").getAttribute("enterkeyhint")).toBe("next");
    expect(screen.getByLabelText("New password").getAttribute("enterkeyhint")).toBe("next");
    expect(screen.getByLabelText("Confirm new password").getAttribute("enterkeyhint")).toBe("done");
  });

  it("defers confirmation mismatch errors until blur and clears them immediately on input", async () => {
    const user = userEvent.setup();
    render(ChangePassword);
    const next = screen.getByLabelText("New password");
    const confirm = screen.getByLabelText("Confirm new password");

    await user.type(next, "new-valid-password-5678");
    await user.type(confirm, "new-valid");

    expect(confirm.getAttribute("aria-invalid")).toBeNull();
    expect(confirm.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByText("Passwords do not match")).toBeNull();

    await user.tab();

    const mismatch = screen.getByText("Passwords do not match");
    expect(mismatch.id).toBeTruthy();
    expect(confirm.getAttribute("aria-invalid")).toBe("true");
    expect(confirm.getAttribute("aria-describedby")).toBe(mismatch.id);

    await user.type(confirm, "-password-5678");

    expect(screen.queryByText("Passwords do not match")).toBeNull();
    expect(screen.getByText(/Passwords match/)).toBeTruthy();
    expect(confirm.getAttribute("aria-invalid")).toBeNull();
    expect(confirm.getAttribute("aria-describedby")).toBeNull();
  });

  it("shows confirmation mismatch on submit without prior blur and focuses the field", async () => {
    const user = userEvent.setup();
    render(ChangePassword);
    await user.type(screen.getByLabelText("Current password"), "current-password-1234");
    await user.type(screen.getByLabelText("New password"), "new-valid-password-5678");
    const confirm = screen.getByLabelText("Confirm new password");
    await user.type(confirm, "different-password-5678");

    expect(confirm.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("Passwords do not match")).toBeNull();

    await user.keyboard("{Enter}");

    const mismatch = await screen.findByText("Passwords do not match");
    expect(mismatch.id).toBeTruthy();
    expect(confirm.getAttribute("aria-invalid")).toBe("true");
    expect(confirm.getAttribute("aria-describedby")).toBe(mismatch.id);
    expect(document.activeElement).toBe(confirm);
  });
});
