import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import ShooterPicker from "./ShooterPicker.svelte";
import { stubFetch } from "../test/fetch";

const doe = {
  id: 7,
  last_name: "Doe",
  first_name: "Jane",
  country: "SWE",
  club: "Alpha",
  waid: "W7",
  archived: false,
};
const roe = {
  id: 8,
  last_name: "Roe",
  first_name: "Rick",
  country: "NOR",
  club: "Beta",
  waid: "",
  archived: false,
};

function setup(props: Record<string, unknown> = {}) {
  const calls = stubFetch(() => ({ body: { shooters: [doe, roe] } }));
  const onselect = vi.fn();
  render(ShooterPicker, { onselect, ...props });
  return { calls, onselect, user: userEvent.setup() };
}

describe("ShooterPicker", () => {
  it("searches server-side after a debounce and lists name, WAID, club and country", async () => {
    const { user, calls } = setup();
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "do");
    const option = await screen.findByRole("option", { name: /Jane Doe/ });
    expect(option.textContent).toContain("W7");
    expect(option.textContent).toContain("Alpha");
    expect(option.textContent).toContain("SWE");
    await waitFor(() => expect(calls.some((c) => c.search.includes("q=do"))).toBe(true));
    const search = calls.filter((c) => c.search.includes("q=do"));
    expect(search).toHaveLength(1);
    expect(search[0].search).toContain("limit=20");
  });

  it("selects with the keyboard", async () => {
    const { user, onselect } = setup();
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "o");
    await screen.findByRole("option", { name: /Jane Doe/ });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onselect).toHaveBeenCalledWith(expect.objectContaining({ id: 8 }));
    expect((screen.getByRole("combobox", { name: "Shooter" }) as HTMLInputElement).value).toBe(
      "Rick Roe",
    );
  });

  it("ignores Enter during IME composition and activates on normal Enter", async () => {
    const { user, onselect } = setup();
    const input = screen.getByRole("combobox", { name: "Shooter" });
    await user.type(input, "o");
    const option = await screen.findByRole("option", { name: /Jane Doe/ });
    expect(option.getAttribute("aria-selected")).toBe("true");
    onselect.mockClear();

    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onselect).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-expanded")).toBe("true");

    await fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onselect).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-expanded")).toBe("true");

    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onselect).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("hides excluded shooters when excludeLabel is not set", async () => {
    const { user } = setup({ exclude: [7] });
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "o");
    await screen.findByRole("option", { name: /Rick Roe/ });
    expect(screen.queryByRole("option", { name: /Jane Doe/ })).toBeNull();
  });

  it("shows excluded shooters with the excludeLabel badge while typing and does not select them", async () => {
    const { user, onselect } = setup({ exclude: [7], excludeLabel: "Entered" });
    const input = screen.getByRole("combobox", { name: "Shooter" });
    await user.click(input);
    await screen.findByRole("option", { name: /Rick Roe/ });
    expect(screen.queryByRole("option", { name: /Jane Doe/ })).toBeNull();

    await user.type(input, "do");
    const option = await screen.findByRole("option", { name: /Jane Doe/ });
    expect(option.textContent).toContain("Entered");
    expect(option.getAttribute("aria-disabled")).toBe("true");
    await user.click(option);
    expect(onselect).not.toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
  });

  it("over-fetches by the number of excluded shooters", async () => {
    const { user, calls } = setup({ exclude: [7, 9, 10] });
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "o");
    await waitFor(() => expect(calls.some((c) => c.search.includes("limit=23"))).toBe(true));
  });

  it("shows a no-match state and offers the add action with the typed query", async () => {
    stubFetch(() => ({ body: { shooters: [] } }));
    const onadd = vi.fn();
    render(ShooterPicker, { onselect: vi.fn(), onadd });
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "zzz");
    await waitFor(() => expect(screen.getByText("No match")).toBeTruthy());
    await user.click(screen.getByRole("option", { name: "Search WA1500 for “zzz”…" }));
    expect(onadd).toHaveBeenCalledWith("zzz");
  });

  it("shows archived shooters with a badge and does not select them", async () => {
    const gone = { ...roe, id: 9, last_name: "Gone", archived: true };
    const calls = stubFetch(() => ({ body: { shooters: [doe, gone] } }));
    const onselect = vi.fn();
    render(ShooterPicker, { onselect });
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Shooter" }), "o");
    const option = await screen.findByRole("option", { name: /Rick Gone/ });
    expect(option.textContent).toContain("Archived");
    expect(option.getAttribute("aria-disabled")).toBe("true");
    await user.click(option);
    expect(onselect).not.toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
    await waitFor(() =>
      expect(calls.some((c) => c.search.includes("include_archived=true"))).toBe(true),
    );
  });

  it("discards a slow initial focus search when the user types before it resolves", async () => {
    let resolveInitial!: (value: { body: { shooters: (typeof doe)[] } }) => void;
    const initialPromise = new Promise<{ body: { shooters: (typeof doe)[] } }>((resolve) => {
      resolveInitial = resolve;
    });
    const calls = stubFetch((call) => {
      if (!call.search.includes("q=")) return initialPromise;
      return { body: { shooters: [roe] } };
    });
    const onselect = vi.fn();
    render(ShooterPicker, { onselect });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Shooter" });

    await user.click(input);
    await waitFor(() => expect(calls.some((c) => !c.search.includes("q="))).toBe(true));

    await user.type(input, "roe");
    const listbox = screen.getByRole("listbox", { name: "Shooter" });
    expect(listbox.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText("No match")).toBeNull();

    resolveInitial({ body: { shooters: [doe, roe] } });
    await Promise.resolve();

    expect(screen.queryByRole("option", { name: /Jane Doe/ })).toBeNull();
    expect(listbox.getAttribute("aria-busy")).toBe("true");

    const option = await screen.findByRole("option", { name: /Rick Roe/ });
    expect(screen.queryByRole("option", { name: /Jane Doe/ })).toBeNull();
    expect(listbox.getAttribute("aria-busy")).toBe("false");

    await user.click(option);
    expect(onselect).toHaveBeenCalledWith(expect.objectContaining({ id: 8 }));
  });

  it("clears previously resolved options immediately when the user edits the query", async () => {
    let resolveFiltered!: (value: { body: { shooters: (typeof doe)[] } }) => void;
    const filteredPromise = new Promise<{ body: { shooters: (typeof doe)[] } }>((resolve) => {
      resolveFiltered = resolve;
    });
    stubFetch((call) => {
      if (!call.search.includes("q=")) return { body: { shooters: [doe, roe] } };
      return filteredPromise;
    });
    render(ShooterPicker, { onselect: vi.fn() });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Shooter" });

    await user.click(input);
    await screen.findByRole("option", { name: /Jane Doe/ });
    const listbox = screen.getByRole("listbox", { name: "Shooter" });
    expect(listbox.getAttribute("aria-busy")).toBe("false");

    await user.type(input, "roe");
    expect(screen.queryByRole("option", { name: /Jane Doe/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Rick Roe/ })).toBeNull();
    expect(screen.queryByText("No match")).toBeNull();
    expect(listbox.getAttribute("aria-busy")).toBe("true");

    resolveFiltered({ body: { shooters: [roe] } });
    await screen.findByRole("option", { name: /Rick Roe/ });
    expect(screen.queryByRole("option", { name: /Jane Doe/ })).toBeNull();
    expect(listbox.getAttribute("aria-busy")).toBe("false");
  });

  it("keeps the listbox open when focus moves inside the picker container and closes it when focus leaves", async () => {
    const { user } = setup();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const input = screen.getByRole("combobox", { name: "Shooter" });
      await user.click(input);
      const option = await screen.findByRole("option", { name: /Jane Doe/ });
      const listbox = screen.getByRole("listbox", { name: "Shooter" });

      await fireEvent.blur(input, { relatedTarget: option });
      expect(input.getAttribute("aria-expanded")).toBe("true");
      expect(listbox.hidden).toBe(false);

      await fireEvent.blur(input, { relatedTarget: outside });
      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(listbox.hidden).toBe(true);
    } finally {
      outside.remove();
    }
  });
});
