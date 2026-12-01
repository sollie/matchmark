import { describe, expect, it } from "vitest";
import { routeKind } from "./routes";

describe("routeKind", () => {
  it("maps top-level routes and sub-routes to their route kind", () => {
    expect(routeKind("/")).toBe("spectator");
    expect(routeKind("/results")).toBe("results");
    expect(routeKind("/results/42")).toBe("results");
    expect(routeKind("/scorecard/123")).toBe("scorecard");
    expect(routeKind("/score")).toBe("scorer");
    expect(routeKind("/admin")).toBe("admin");
    expect(routeKind("/admin/matches")).toBe("admin");
    expect(routeKind("/admin/shooters")).toBe("admin");
  });

  it("maps unmatched paths to not-found", () => {
    expect(routeKind("/unknown")).toBe("not-found");
    expect(routeKind("/results-other")).toBe("not-found");
    expect(routeKind("/scorecard")).toBe("not-found");
    expect(routeKind("/score/1")).toBe("not-found");
    expect(routeKind("/admin-other")).toBe("not-found");
  });
});
