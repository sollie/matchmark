import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubFetch } from "../test/fetch";

const body = {
  courses: [
    { key: "60", label: "60 shots", discipline: "60", total_shots: 60, stages: [], segments: [] },
  ],
  rings: [],
};

beforeEach(() => vi.resetModules());
afterEach(() => vi.restoreAllMocks());

describe("rulebook store", () => {
  it("loads the courses once and resolves labels", async () => {
    const calls = stubFetch(() => ({ body }));
    const { loadRulebook, rulebook, courseLabel } = await import("./rulebook.svelte");
    await loadRulebook();
    await loadRulebook();
    expect(calls.map((c) => c.path)).toEqual(["/api/rulebook"]);
    expect(rulebook.courses).toHaveLength(1);
    expect(courseLabel("60")).toBe("60 shots");
  });

  it("keeps the key as the label and retries after a failure", async () => {
    let fail = true;
    const calls = stubFetch(() => (fail ? { status: 500, body: { error: "boom" } } : { body }));
    const { loadRulebook, rulebook, courseLabel } = await import("./rulebook.svelte");
    await loadRulebook();
    expect(rulebook.courses).toHaveLength(0);
    expect(courseLabel("60")).toBe("60");
    fail = false;
    await loadRulebook();
    expect(calls).toHaveLength(2);
    expect(courseLabel("60")).toBe("60 shots");
  });

  it("labels segments with their rulebook name, or the number when unknown", async () => {
    const segment = (number: number, name: string, short?: string) => ({
      number,
      name,
      short,
      stages: [number],
      shots: 24,
    });
    const grouped = {
      courses: [
        {
          key: "150",
          label: "150",
          discipline: "1500",
          total_shots: 150,
          categories: [],
          stages: [],
          segments: [
            segment(2, "Match 2", "2"),
            segment(5, "Match 5 · Stage 1+2", "5:1"),
            segment(6, "Match 5 · Stage 3+4", "5:2"),
            segment(7, "Match 7"),
          ],
        },
      ],
      rings: [],
    };
    stubFetch(() => ({ body: grouped }));
    const { loadRulebook, segmentLabel, segmentColumn, segmentShort } =
      await import("./rulebook.svelte");
    await loadRulebook();
    expect(segmentLabel("150", 5)).toBe("Match 5 · Stage 1+2");
    expect(segmentLabel("150", 9)).toBe("Segment 9");
    expect(segmentLabel("unknown", 4)).toBe("Segment 4");
    expect(segmentColumn("150", 2)).toBe("M2");
    expect(segmentColumn("150", 5)).toBe("Stage 1+2");
    expect(segmentColumn("150", 6)).toBe("Stage 3+4");
    expect(segmentColumn("unknown", 4)).toBe("Segment 4");
    expect(segmentShort("150", 2)).toBe("2");
    expect(segmentShort("150", 5)).toBe("5:1");
    expect(segmentShort("150", 6)).toBe("5:2");
    expect(segmentShort("150", 7)).toBe("M7");
    expect(segmentShort("unknown", 4)).toBe("Segment 4");
  });
});
