import { beforeEach, describe, expect, it, vi } from "vitest";
import { navigate, queryParams, router, updateQuery } from "./router.svelte";

beforeEach(() => {
  history.replaceState(null, "", "/");
  window.dispatchEvent(new PopStateEvent("popstate"));
});

describe("router query state", () => {
  it("exposes reactive search and parses query parameters via URLSearchParams", () => {
    navigate("/admin/audit?user=alice&action=login&page=2");
    expect(router.path).toBe("/admin/audit");
    expect(router.search).toBe("?user=alice&action=login&page=2");
    expect(queryParams().get("user")).toBe("alice");
    expect(queryParams().get("action")).toBe("login");
    expect(queryParams().get("page")).toBe("2");
  });

  it("updates query parameters with replaceState by default and deletes empty or null values", () => {
    navigate("/admin/audit?user=alice&page=2");
    const replaceSpy = vi.spyOn(history, "replaceState");
    const pushSpy = vi.spyOn(history, "pushState");

    updateQuery({ action: "login", page: null });
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?user=alice&action=login");
    expect(router.search).toBe("?user=alice&action=login");
    expect(queryParams().get("page")).toBeNull();

    updateQuery({ user: "", action: undefined });
    expect(window.location.pathname).toBe("/admin/audit");
    expect(window.location.search).toBe("");
    expect(router.search).toBe("");

    replaceSpy.mockRestore();
    pushSpy.mockRestore();
  });

  it("supports push mode and avoids pushing duplicate history entries", () => {
    navigate("/admin/shooters");
    const pushSpy = vi.spyOn(history, "pushState");
    const replaceSpy = vi.spyOn(history, "replaceState");

    updateQuery({ q: "Berg" }, { push: true });
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?q=Berg");
    expect(router.search).toBe("?q=Berg");

    updateQuery({ q: "Berg" }, { push: true });
    expect(pushSpy).toHaveBeenCalledTimes(1);

    pushSpy.mockRestore();
    replaceSpy.mockRestore();
  });

  it("synchronizes path and search on popstate", () => {
    navigate("/?match=1");
    updateQuery({ match: 2 }, { push: true });
    expect(router.search).toBe("?match=2");

    history.replaceState(null, "", "/?match=1");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(router.path).toBe("/");
    expect(router.search).toBe("?match=1");
    expect(queryParams().get("match")).toBe("1");
  });

  it("preserves pathname and hash when updating query parameters", () => {
    navigate("/admin/matches/42#history");
    updateQuery({ scorer: "Jane Doe", segment: 1 });
    expect(window.location.pathname).toBe("/admin/matches/42");
    expect(window.location.search).toBe("?scorer=Jane+Doe&segment=1");
    expect(window.location.hash).toBe("#history");
    expect(queryParams().get("scorer")).toBe("Jane Doe");
    expect(queryParams().get("segment")).toBe("1");
  });
});
