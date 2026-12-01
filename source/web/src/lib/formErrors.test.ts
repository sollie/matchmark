import { describe, expect, it } from "vitest";
import { dateError, dateRangeError, focusFirstInvalid, requiredError } from "./formErrors";

describe("form errors", () => {
  it("requires a non-blank value", () => {
    expect(requiredError("  ", "a name")).toBe("Enter a name.");
    expect(requiredError("Spring", "a name")).toBe("");
  });

  it("accepts only real calendar dates", () => {
    expect(dateError("2026-03-01")).toBe("");
    expect(dateError("01/03/2026")).toBe("Enter a date as YYYY-MM-DD.");
    expect(dateError("2026-02-30")).toBe("Enter a real calendar date.");
  });

  it("rejects an end before the start", () => {
    expect(dateRangeError("2026-03-02", "2026-03-01")).toBe(
      "End date must not be before the start date.",
    );
    expect(dateRangeError("2026-03-01", "2026-03-01")).toBe("");
    expect(dateRangeError("nope", "2026-03-01")).toBe("");
  });

  it("focuses the first invalid field in a form", () => {
    const form = document.createElement("form");
    const first = document.createElement("input");
    const second = document.createElement("input");
    second.setAttribute("aria-invalid", "true");
    const third = document.createElement("input");
    third.setAttribute("aria-invalid", "true");
    form.append(first, second, third);
    document.body.append(form);

    focusFirstInvalid(form);
    expect(document.activeElement).toBe(second);

    form.remove();
  });

  it("focuses the first editable segment when a date picker group is invalid", () => {
    const form = document.createElement("form");
    const group = document.createElement("div");
    group.setAttribute("data-date-field-input", "");
    group.setAttribute("aria-invalid", "true");
    const year = document.createElement("span");
    year.setAttribute("role", "spinbutton");
    year.setAttribute("tabindex", "0");
    const month = document.createElement("span");
    month.setAttribute("role", "spinbutton");
    month.setAttribute("tabindex", "0");
    group.append(year, month);
    form.append(group);
    document.body.append(form);

    focusFirstInvalid(form);
    expect(document.activeElement).toBe(year);

    form.remove();
  });
});
