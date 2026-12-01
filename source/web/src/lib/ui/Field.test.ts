import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/svelte";
import Field from "./Field.svelte";

const textInput = (attrs = "") =>
  createRawSnippet(() => ({
    render: () => `<input type="text" ${attrs} />`,
  }));

describe("Field", () => {
  it("omits aria-describedby when no error is shown", () => {
    render(Field, {
      label: "Club name",
      children: textInput(),
    });
    const input = screen.getByLabelText("Club name");
    expect(input.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("links the child input to the rendered error element via aria-describedby and clears it when valid", async () => {
    const children = textInput();
    const view = render(Field, {
      label: "Club name",
      error: "Enter a club name.",
      children,
    });
    const input = screen.getByLabelText("Club name");
    const alert = screen.getByRole("alert");
    expect(alert.id).toBeTruthy();
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);

    await view.rerender({
      label: "Club name",
      error: "",
      children,
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("preserves existing aria-describedby references alongside the error id", async () => {
    const children = textInput('aria-describedby="club-hint"');
    const view = render(Field, {
      label: "Club name",
      error: "Enter a club name.",
      children,
    });
    const input = screen.getByLabelText("Club name");
    const alert = screen.getByRole("alert");
    expect(input.getAttribute("aria-describedby")).toBe(`club-hint ${alert.id}`);

    await view.rerender({
      label: "Club name",
      error: "",
      children,
    });
    expect(input.getAttribute("aria-describedby")).toBe("club-hint");
  });
});
