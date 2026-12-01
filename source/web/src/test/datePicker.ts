import { screen, within } from "@testing-library/svelte";
import type { UserEvent } from "@testing-library/user-event";

export function dateGroup(label: string | RegExp): HTMLElement {
  return screen.getByRole("group", { name: label });
}

export function dateSegment(group: HTMLElement, part: "year" | "month" | "day"): HTMLElement {
  const segment = group.querySelector<HTMLElement>(`[data-segment="${part}"]`);
  if (!segment) throw new Error(`Missing ${part} segment`);
  return segment;
}

export async function setDate(user: UserEvent, label: string | RegExp, iso: string) {
  const group = dateGroup(label);
  if (!iso) {
    for (const part of ["year", "month", "day"] as const) {
      await user.click(dateSegment(group, part));
      await user.keyboard("{Backspace}");
    }
    return;
  }
  const [year, month, day] = iso.split("-");
  await user.click(dateSegment(group, "year"));
  await user.keyboard(year);
  await user.click(dateSegment(group, "month"));
  await user.keyboard(month);
  await user.click(dateSegment(group, "day"));
  await user.keyboard(day);
}

export function dateHiddenInput(group: HTMLElement): HTMLInputElement | null {
  return group.parentElement?.querySelector<HTMLInputElement>('input[type="hidden"]') ?? null;
}

export function calendarTrigger(group: HTMLElement): HTMLButtonElement {
  return within(group).getByRole("button");
}
