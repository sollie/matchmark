import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/svelte";
import Login from "./Login.svelte";

describe("Login", () => {
  it("sets enterkeyhint on username and password inputs", () => {
    render(Login);
    expect(screen.getByLabelText("Username").getAttribute("enterkeyhint")).toBe("next");
    expect(screen.getByLabelText("Password").getAttribute("enterkeyhint")).toBe("done");
  });
});
