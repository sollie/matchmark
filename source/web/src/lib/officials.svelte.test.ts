import { afterEach, describe, expect, it, vi } from "vitest";
import { OfficialsForm, normalizeWaids } from "./officials.svelte";
import { stubFetch } from "../test/fetch";

afterEach(() => vi.restoreAllMocks());

describe("normalizeWaids", () => {
  it("trims whitespace and drops empty or whitespace-only entries", () => {
    expect(normalizeWaids([" 1001 ", "", "   ", "\t2002\n"])).toEqual(["1001", "2002"]);
  });

  it("preserves an empty array", () => {
    expect(normalizeWaids([])).toEqual([]);
  });
});

describe("OfficialsForm", () => {
  it("normalizes referee and range officer WAIDs into a clean payload", () => {
    const officials = new OfficialsForm({
      referees: [" 1001 ", "", "   "],
      rangeOfficers: ["  ", "2002 "],
    });
    expect(officials.payload()).toEqual({
      referee_waids: ["1001"],
      range_officer_waids: ["2002"],
    });
  });

  it("preserves empty lists so a match inherits officials from its competition", () => {
    const officials = new OfficialsForm();
    officials.refereeWaids.push("   ");
    expect(officials.payload()).toEqual({
      referee_waids: [],
      range_officer_waids: [],
    });
  });

  it("loads candidates once per form instance and fetches fresh data on a new instance", async () => {
    let reply = [{ username: "rita", waid: "1001" }];
    const calls = stubFetch((call) =>
      call.path === "/api/officials/candidates" ? { body: { candidates: reply } } : undefined,
    );

    const first = new OfficialsForm();
    await first.load();
    expect(first.candidates).toEqual([{ username: "rita", waid: "1001" }]);
    expect(calls.filter((c) => c.path === "/api/officials/candidates")).toHaveLength(1);

    reply = [
      { username: "rita", waid: "1001" },
      { username: "ola", waid: "2002" },
    ];
    const second = new OfficialsForm();
    await second.load();
    expect(second.candidates).toEqual([
      { username: "rita", waid: "1001" },
      { username: "ola", waid: "2002" },
    ]);
    expect(calls.filter((c) => c.path === "/api/officials/candidates")).toHaveLength(2);
  });

  it("keeps candidates empty when the candidates request fails", async () => {
    stubFetch(() => ({ status: 500, body: { error: "unavailable" } }));
    const officials = new OfficialsForm();
    await officials.load();
    expect(officials.candidates).toEqual([]);
  });
});
