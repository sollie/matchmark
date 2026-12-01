import { tick, type Component } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import App from "./App.svelte";
import { CHUNK_RELOAD_KEY } from "./lib/chunkRecovery";
import type { LazyRouteKind, RouteLoaders } from "./lib/routes";
import { navigate } from "./lib/router.svelte";
import { club } from "./lib/club.svelte";
import { stubFetch } from "./test/fetch";
import AltStubRoute from "./test/AltStubRoute.svelte";
import StubRoute, { resetStubMountCount, stubMountCount } from "./test/StubRoute.svelte";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockLoaders(
  overrides: Partial<Record<LazyRouteKind, () => Promise<{ default: Component }>>> = {},
) {
  const make = (kind: LazyRouteKind) =>
    vi.fn(overrides[kind] ?? (() => Promise.resolve({ default: StubRoute })));
  return {
    spectator: make("spectator"),
    results: make("results"),
    scorecard: make("scorecard"),
    scorer: make("scorer"),
    admin: make("admin"),
  } satisfies RouteLoaders;
}

let originalFetch: typeof fetch;
let originalMatchMedia: typeof window.matchMedia;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  originalMatchMedia = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  stubFetch(() => ({ body: {} }));
  window.sessionStorage.clear();
  resetStubMountCount();
  navigate("/");
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
  window.matchMedia = originalMatchMedia;
  window.sessionStorage.clear();
  navigate("/");
  club.name = "";
  club.hasLogo = false;
  club.logoWidth = 0;
  club.logoHeight = 0;
  club.version = 0;
});

describe("App lazy route loading", () => {
  it("renders LoadingState inside main while a route chunk is pending and only loads the visited route", async () => {
    const pending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({ spectator: () => pending.promise });

    render(App, { loaders });

    const main = screen.getByRole("main");
    expect(main.getAttribute("id")).toBe("main-content");
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(within(main).getByRole("status").textContent).toContain("Loading…");
    expect(loaders.spectator).toHaveBeenCalledTimes(1);
    expect(loaders.admin).not.toHaveBeenCalled();
    expect(loaders.results).not.toHaveBeenCalled();
    expect(loaders.scorecard).not.toHaveBeenCalled();
    expect(loaders.scorer).not.toHaveBeenCalled();

    pending.resolve({ default: StubRoute });

    expect((await screen.findByTestId("stub-route")).textContent?.trim()).toBe("stub:/:1");
    expect(stubMountCount).toBe(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps the route mounted without refetching or flashing loading across sub-route navigation", async () => {
    navigate("/admin/matches");
    const loaders = createMockLoaders();

    render(App, { loaders });
    expect((await screen.findByTestId("stub-route")).textContent?.trim()).toBe(
      "stub:/admin/matches:1",
    );
    expect(loaders.admin).toHaveBeenCalledTimes(1);

    navigate("/admin/shooters");
    await tick();

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("stub-route").textContent?.trim()).toBe("stub:/admin/shooters:1");
    expect(stubMountCount).toBe(1);
    expect(loaders.admin).toHaveBeenCalledTimes(1);

    resetStubMountCount();
    navigate("/results");
    expect(await screen.findByText("stub:/results:1")).toBeTruthy();
    expect(loaders.results).toHaveBeenCalledTimes(1);

    navigate("/results/42");
    await tick();

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("stub-route").textContent?.trim()).toBe("stub:/results/42:1");
    expect(stubMountCount).toBe(1);
    expect(loaders.results).toHaveBeenCalledTimes(1);
  });

  it("renders NotFound eagerly without invoking lazy loaders", () => {
    navigate("/does-not-exist");
    const loaders = createMockLoaders();

    render(App, { loaders });

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    for (const loader of Object.values(loaders)) {
      expect(loader).not.toHaveBeenCalled();
    }
  });

  it("displays the latest navigated route even if an earlier chunk resolves afterward", async () => {
    const spectatorPending = deferred<{ default: Component }>();
    const resultsPending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({
      spectator: () => spectatorPending.promise,
      results: () => resultsPending.promise,
    });

    render(App, { loaders });
    expect(screen.getByRole("status")).toBeTruthy();

    navigate("/results");
    await tick();
    expect(screen.getByRole("status")).toBeTruthy();

    resultsPending.resolve({ default: AltStubRoute });
    expect((await screen.findByTestId("alt-stub-route")).textContent?.trim()).toBe("alt:/results");

    spectatorPending.resolve({ default: StubRoute });
    await tick();
    expect(screen.getByTestId("alt-stub-route").textContent?.trim()).toBe("alt:/results");
    expect(screen.queryByTestId("stub-route")).toBeNull();
  });

  it("reloads once and records a sessionStorage guard on first dynamic import failure", async () => {
    const pending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({ spectator: () => pending.promise });
    const reload = vi.fn();

    render(App, { loaders, reload });

    pending.reject(new TypeError("Failed to fetch dynamically imported module"));
    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });

    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe("1");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reloads once and records a sessionStorage guard on vite:preloadError", () => {
    const pending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({ spectator: () => pending.promise });
    const reload = vi.fn();

    render(App, { loaders, reload });

    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe("1");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders ErrorState with a Reload button instead of reloading when the guard is already set", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
    const pending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({ spectator: () => pending.promise });
    const reload = vi.fn();

    render(App, { loaders, reload });

    pending.reject(new TypeError("Failed to fetch dynamically imported module"));

    const alert = await screen.findByRole("alert");
    const main = screen.getByRole("main");
    expect(main.getAttribute("id")).toBe("main-content");
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(main.contains(alert)).toBe(true);
    expect(reload).not.toHaveBeenCalled();

    const reloadButton = within(alert).getByRole("button", { name: "Reload" });
    await fireEvent.click(reloadButton);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("renders ErrorState on vite:preloadError without reloading when the guard is already set", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
    const pending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({ spectator: () => pending.promise });
    const reload = vi.fn();

    render(App, { loaders, reload });

    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(reload).not.toHaveBeenCalled();

    const alert = await screen.findByRole("alert");
    const main = screen.getByRole("main");
    expect(main.getAttribute("id")).toBe("main-content");
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(main.contains(alert)).toBe(true);
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("clears the sessionStorage reload guard on successful lazy route load", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
    const resultsPending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({
      results: () => resultsPending.promise,
    });
    const reload = vi.fn();

    render(App, { loaders, reload });

    expect(await screen.findByTestId("stub-route")).toBeTruthy();
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();

    navigate("/results");
    await tick();

    resultsPending.reject(new TypeError("Failed to fetch dynamically imported module"));
    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe("1");
  });

  it("falls back to ErrorState when sessionStorage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });

    const pending = deferred<{ default: Component }>();
    const loaders = createMockLoaders({ spectator: () => pending.promise });
    const reload = vi.fn();

    render(App, { loaders, reload });

    pending.reject(new TypeError("Failed to fetch dynamically imported module"));

    const alert = await screen.findByRole("alert");
    expect(reload).not.toHaveBeenCalled();
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeTruthy();

    navigate("/results");
    expect(await screen.findByTestId("stub-route")).toBeTruthy();
  });
});
