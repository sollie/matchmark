import { createRawSnippet, mount, unmount } from "svelte";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import DatePicker from "./DatePicker.svelte";
import Field from "./Field.svelte";
import { calendarTrigger, dateGroup, dateSegment, setDate } from "../../test/datePicker";

describe("DatePicker", () => {
  it("renders ISO YYYY-MM-DD segment order for a bound value", () => {
    render(DatePicker, {
      label: "Match date",
      name: "date",
      value: "2026-12-01",
    });

    const group = dateGroup("Match date");
    const segments = Array.from(group.querySelectorAll<HTMLElement>("[data-date-field-segment]"));
    expect(segments.map((s) => s.dataset.segment)).toEqual([
      "year",
      "literal",
      "month",
      "literal",
      "day",
    ]);
    expect(segments.map((s) => s.textContent?.trim())).toEqual(["2026", "-", "12", "-", "01"]);

    const hidden = document.querySelector<HTMLInputElement>('input[name="date"]');
    expect(hidden?.value).toBe("2026-12-01");
  });

  it("opens an English Monday-first calendar and updates the bound ISO value when picking a day", async () => {
    const user = userEvent.setup();
    render(DatePicker, {
      label: "Start date",
      name: "start_date",
      value: "2026-12-01",
    });

    const group = dateGroup("Start date");
    await user.click(calendarTrigger(group));

    expect(await screen.findByText("December 2026")).toBeTruthy();

    const grid = screen.getByRole("grid");
    const headers = within(grid)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent?.trim());
    expect(headers).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);

    await user.click(within(grid).getByText("15"));

    const hidden = document.querySelector<HTMLInputElement>('input[name="start_date"]');
    expect(hidden?.value).toBe("2026-12-15");
    expect(dateSegment(group, "day").textContent?.trim()).toBe("15");
  });

  it("clears and edits segments and integrates with Field error aria-describedby and aria-invalid", async () => {
    const user = userEvent.setup();
    const children = createRawSnippet(() => ({
      render: () => `<div data-host></div>`,
      setup(target) {
        const instance = mount(DatePicker, {
          target,
          props: {
            label: "Event date",
            name: "event_date",
            value: "2026-03-01",
            invalid: true,
          },
        });
        return () => unmount(instance);
      },
    }));

    const view = render(Field, {
      label: "Event date",
      error: "Enter a date as YYYY-MM-DD.",
      group: true,
      children,
    });

    const group = dateGroup("Event date");
    const alert = screen.getByRole("alert");
    expect(group.getAttribute("aria-invalid")).toBe("true");
    expect(group.getAttribute("aria-describedby")).toBe(alert.id);

    await setDate(user, "Event date", "");
    const hidden = document.querySelector<HTMLInputElement>('input[name="event_date"]');
    expect(hidden?.value).toBe("");

    await setDate(user, "Event date", "2026-10-19");
    expect(hidden?.value).toBe("2026-10-19");

    await view.rerender({
      label: "Event date",
      error: "",
      group: true,
      children,
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(group.getAttribute("aria-describedby")).toBeNull();
  });
});
