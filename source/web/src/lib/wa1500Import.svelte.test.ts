import { describe, expect, it, vi } from "vitest";
import { apiWa1500Client, Wa1500ImportWorkflow, type Wa1500Client } from "./wa1500Import.svelte";
import type { components } from "./api/schema";
import { stubFetch } from "../test/fetch";

type Wa1500Shooter = components["schemas"]["Wa1500Shooter"];
type Shooter = components["schemas"]["Shooter"];

const hit: Wa1500Shooter = {
  waid: "W100",
  first_name: "Mike",
  last_name: "Anderson",
  country: "SWE",
  club: "Alpha",
  exists: false,
};

const saved: Shooter = {
  id: 5,
  last_name: "Anderson",
  first_name: "Mike",
  country: "SWE",
  club: "Alpha",
  waid: "W100",
  archived: false,
  classifications: {},
  wa1500_synced_at: null,
};

function createFakeClient(overrides: Partial<Wa1500Client> = {}) {
  const client: Wa1500Client = {
    search: vi.fn(async () => ({ kind: "ok" as const, results: [hit] })),
    importShooter: vi.fn(async () => ({
      kind: "saved" as const,
      shooter: saved,
      action: "created" as const,
    })),
    unarchive: vi.fn(async () => ({ kind: "ok" as const })),
    createShooter: vi.fn(async () => ({ kind: "ok" as const, shooter: saved })),
    ...overrides,
  };
  return client;
}

describe("search", () => {
  it("does not search when the query is blank", async () => {
    const client = createFakeClient();
    const workflow = new Wa1500ImportWorkflow({ client });
    workflow.query = "   ";
    await workflow.search();
    expect(client.search).not.toHaveBeenCalled();
    expect(workflow.searched).toBe(false);
    expect(workflow.hits).toEqual([]);
  });

  it("auto-searches on init when opened with a non-empty query in wa1500 mode", async () => {
    const client = createFakeClient();
    const workflow = new Wa1500ImportWorkflow({ client, query: "  anderson  " });
    await workflow.init();
    expect(client.search).toHaveBeenCalledWith("anderson");
    expect(workflow.searched).toBe(true);
    expect(workflow.hits).toEqual([hit]);
  });

  it("does not auto-search on init in manual mode", async () => {
    const client = createFakeClient();
    const workflow = new Wa1500ImportWorkflow({
      client,
      query: "anderson",
      initialMode: "manual",
    });
    await workflow.init();
    expect(client.search).not.toHaveBeenCalled();
    expect(workflow.title).toBe("Add shooter manually");
  });

  it("records empty results after a successful search with no matches", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [] })),
    });
    const workflow = new Wa1500ImportWorkflow({ client });
    workflow.query = "nobody";
    await workflow.search();
    expect(workflow.searched).toBe(true);
    expect(workflow.hits).toEqual([]);
    expect(workflow.error).toBe("");
    expect(workflow.mode).toBe("wa1500");
  });

  it("surfaces rate-limit and upstream errors while staying in wa1500 mode", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "error" as const, error: "Too many requests" })),
    });
    const workflow = new Wa1500ImportWorkflow({ client });
    workflow.query = "anderson";
    await workflow.search();
    expect(workflow.searched).toBe(true);
    expect(workflow.hits).toEqual([]);
    expect(workflow.error).toBe("Too many requests");
    expect(workflow.mode).toBe("wa1500");
  });

  it("switches to manual mode with the error message when WA1500 is unavailable", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({
        kind: "unavailable" as const,
        error: "wa1500 unavailable",
      })),
    });
    const workflow = new Wa1500ImportWorkflow({ client });
    workflow.query = "anderson";
    await workflow.search();
    expect(workflow.mode).toBe("manual");
    expect(workflow.error).toBe("wa1500 unavailable");
    expect(workflow.hits).toEqual([]);
  });
});

describe("single import", () => {
  it("imports a shooter, reports the saved shooter, and closes in single mode", async () => {
    const client = createFakeClient();
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({ client, onSaved, onClose });
    workflow.query = "anderson";
    await workflow.search();
    await workflow.importHit(hit);
    expect(client.importShooter).toHaveBeenCalledWith({
      waid: "W100",
      first_name: "Mike",
      last_name: "Anderson",
      country: "SWE",
      club: "Alpha",
    });
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onClose).toHaveBeenCalled();
    expect(workflow.busy).toBe(false);
    expect(workflow.error).toBe("");
  });

  it("stays open and records created or updated actions in multi mode", async () => {
    const existingHit: Wa1500Shooter = {
      ...hit,
      waid: "W200",
      first_name: "Sara",
      last_name: "Lind",
      exists: true,
    };
    const updatedShooter: Shooter = { ...saved, id: 6, waid: "W200" };
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [hit, existingHit] })),
      importShooter: vi.fn(async (body) =>
        body.waid === "W100"
          ? { kind: "saved" as const, shooter: saved, action: "created" as const }
          : { kind: "saved" as const, shooter: updatedShooter, action: "updated" as const },
      ),
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({ client, multi: true, onSaved, onClose });
    workflow.query = "club";
    await workflow.search();
    expect(workflow.pendingHits).toEqual([hit, existingHit]);
    expect(workflow.pendingHasExisting).toBe(true);

    await workflow.importHit(hit);
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onClose).not.toHaveBeenCalled();
    expect(workflow.importedWaids).toEqual({ W100: "created" });
    expect(workflow.pendingHits).toEqual([existingHit]);

    await workflow.importHit(existingHit);
    expect(onSaved).toHaveBeenCalledWith(updatedShooter);
    expect(workflow.importedWaids).toEqual({ W100: "created", W200: "updated" });
    expect(workflow.pendingHits).toEqual([]);
    expect(workflow.pendingHasExisting).toBe(false);
  });

  it("surfaces import errors without calling onSaved or onClose", async () => {
    const client = createFakeClient({
      importShooter: vi.fn(async () => ({ kind: "error" as const, error: "Invalid club" })),
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({ client, onSaved, onClose });
    await workflow.importHit(hit);
    expect(workflow.error).toBe("Invalid club");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("name conflict resolution", () => {
  const candidate: Shooter = { ...saved, id: 9, waid: "", club: "Beta" };

  it("opens conflict resolution and updates a chosen candidate", async () => {
    const importShooter = vi
      .fn()
      .mockResolvedValueOnce({ kind: "conflict" as const, candidates: [candidate] })
      .mockResolvedValueOnce({
        kind: "saved" as const,
        shooter: { ...candidate, waid: "W100" },
        action: "updated" as const,
      });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({
      client: createFakeClient({ importShooter }),
      onSaved,
      onClose,
    });

    await workflow.importHit(hit);
    expect(workflow.pendingConflict).toEqual({ hit, candidates: [candidate] });
    expect(workflow.title).toBe("Name already exists");
    expect(onSaved).not.toHaveBeenCalled();

    await workflow.resolveConflictWithUpdate(9);
    expect(importShooter).toHaveBeenNthCalledWith(2, {
      waid: "W100",
      first_name: "Mike",
      last_name: "Anderson",
      country: "SWE",
      club: "Alpha",
      update_shooter_id: 9,
    });
    expect(workflow.pendingConflict).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
    expect(onClose).toHaveBeenCalled();
  });

  it("resolves a conflict by creating a new shooter", async () => {
    const importShooter = vi
      .fn()
      .mockResolvedValueOnce({ kind: "conflict" as const, candidates: [candidate] })
      .mockResolvedValueOnce({
        kind: "saved" as const,
        shooter: saved,
        action: "created" as const,
      });
    const onSaved = vi.fn();
    const workflow = new Wa1500ImportWorkflow({
      client: createFakeClient({ importShooter }),
      onSaved,
    });

    await workflow.importHit(hit);
    await workflow.resolveConflictWithCreate();
    expect(importShooter).toHaveBeenNthCalledWith(2, {
      waid: "W100",
      first_name: "Mike",
      last_name: "Anderson",
      country: "SWE",
      club: "Alpha",
      create_new: true,
    });
    expect(workflow.pendingConflict).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it("cancels conflict resolution and returns to results", async () => {
    const client = createFakeClient({
      importShooter: vi.fn(async () => ({ kind: "conflict" as const, candidates: [candidate] })),
    });
    const workflow = new Wa1500ImportWorkflow({ client });
    await workflow.importHit(hit);
    workflow.cancelConflict();
    expect(workflow.pendingConflict).toBeNull();
    expect(workflow.title).toBe("Import from WA1500");
  });
});

describe("archived shooter recovery", () => {
  const archivedShooter: Shooter = { ...saved, archived: true };

  it("prompts to unarchive a matched archived shooter and then imports", async () => {
    const importShooter = vi
      .fn()
      .mockResolvedValueOnce({ kind: "archived" as const, shooter: archivedShooter })
      .mockResolvedValueOnce({
        kind: "saved" as const,
        shooter: saved,
        action: "updated" as const,
      });
    const unarchive = vi.fn(async () => ({ kind: "ok" as const }));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({
      client: createFakeClient({ importShooter, unarchive }),
      onSaved,
      onClose,
    });

    await workflow.importHit(hit);
    expect(workflow.archivedMatch).toEqual({ hit, shooter: archivedShooter, extra: {} });
    expect(workflow.title).toBe("Archived shooter");

    await workflow.unarchiveAndImport();
    expect(unarchive).toHaveBeenCalledWith(5);
    expect(importShooter).toHaveBeenCalledTimes(2);
    expect(workflow.archivedMatch).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onClose).toHaveBeenCalled();
  });

  it("preserves update_shooter_id when a chosen conflict candidate is archived", async () => {
    const archivedCandidate: Shooter = { ...saved, id: 9, waid: "", archived: true };
    const importShooter = vi
      .fn()
      .mockResolvedValueOnce({ kind: "conflict" as const, candidates: [archivedCandidate] })
      .mockResolvedValueOnce({ kind: "archived" as const, shooter: archivedCandidate })
      .mockResolvedValueOnce({
        kind: "saved" as const,
        shooter: { ...archivedCandidate, archived: false, waid: "W100" },
        action: "updated" as const,
      });
    const unarchive = vi.fn(async () => ({ kind: "ok" as const }));
    const workflow = new Wa1500ImportWorkflow({
      client: createFakeClient({ importShooter, unarchive }),
    });

    await workflow.importHit(hit);
    await workflow.resolveConflictWithUpdate(9);
    expect(workflow.pendingConflict).toBeNull();
    expect(workflow.archivedMatch).toEqual({
      hit,
      shooter: archivedCandidate,
      extra: { update_shooter_id: 9 },
    });

    await workflow.unarchiveAndImport();
    expect(unarchive).toHaveBeenCalledWith(9);
    expect(importShooter).toHaveBeenNthCalledWith(3, {
      waid: "W100",
      first_name: "Mike",
      last_name: "Anderson",
      country: "SWE",
      club: "Alpha",
      update_shooter_id: 9,
    });
  });

  it("keeps the archived prompt and shows an error when unarchive fails", async () => {
    const client = createFakeClient({
      importShooter: vi.fn(async () => ({ kind: "archived" as const, shooter: archivedShooter })),
      unarchive: vi.fn(async () => ({ kind: "error" as const, error: "Forbidden" })),
    });
    const workflow = new Wa1500ImportWorkflow({ client });

    await workflow.importHit(hit);
    await workflow.unarchiveAndImport();
    expect(workflow.error).toBe("Forbidden");
    expect(workflow.archivedMatch).not.toBeNull();
    expect(client.importShooter).toHaveBeenCalledTimes(1);
  });

  it("cancels archived recovery and returns to results", async () => {
    const client = createFakeClient({
      importShooter: vi.fn(async () => ({ kind: "archived" as const, shooter: archivedShooter })),
    });
    const workflow = new Wa1500ImportWorkflow({ client });
    await workflow.importHit(hit);
    workflow.cancelArchived();
    expect(workflow.archivedMatch).toBeNull();
    expect(workflow.title).toBe("Import from WA1500");
  });
});

describe("bulk import", () => {
  const second: Wa1500Shooter = {
    waid: "4001",
    first_name: "Ada",
    last_name: "Lovelace",
    country: "GBR",
    club: "London",
    exists: true,
  };
  const third: Wa1500Shooter = {
    waid: "4002",
    first_name: "Grace",
    last_name: "Hopper",
    country: "USA",
    club: "Navy",
    exists: false,
  };
  const fourth: Wa1500Shooter = {
    waid: "4003",
    first_name: "Alan",
    last_name: "Turing",
    country: "GBR",
    club: "Bletchley",
    exists: false,
  };

  it("tracks progress and reports imported, conflicted, and failed counts without aborting", async () => {
    const progressSnapshots: Array<{ done: number; total: number } | null> = [];
    const onSaved = vi.fn();
    let workflow!: Wa1500ImportWorkflow;
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [hit, second, third, fourth] })),
      importShooter: vi.fn(async (body) => {
        progressSnapshots.push(workflow.bulkProgress ? { ...workflow.bulkProgress } : null);
        if (body.waid === "W100") {
          return { kind: "saved" as const, shooter: saved, action: "created" as const };
        }
        if (body.waid === "4001") {
          return {
            kind: "saved" as const,
            shooter: { ...saved, id: 6, waid: "4001" },
            action: "updated" as const,
          };
        }
        if (body.waid === "4002") {
          return { kind: "conflict" as const, candidates: [saved] };
        }
        return { kind: "error" as const, error: "Server error" };
      }),
    });
    workflow = new Wa1500ImportWorkflow({ client, multi: true, onSaved });
    workflow.query = "club";
    await workflow.search();

    workflow.requestBulkImport();
    expect(workflow.confirmingBulk).toBe(true);
    workflow.cancelBulkImport();
    expect(workflow.confirmingBulk).toBe(false);

    workflow.requestBulkImport();
    await workflow.confirmBulkImport();

    expect(progressSnapshots).toEqual([
      { done: 0, total: 4 },
      { done: 1, total: 4 },
      { done: 2, total: 4 },
      { done: 3, total: 4 },
    ]);
    expect(workflow.busy).toBe(false);
    expect(workflow.bulkProgress).toBeNull();
    expect(workflow.confirmingBulk).toBe(false);
    expect(workflow.bulkResult).toEqual({ total: 4, imported: 2, conflicted: 1, failed: 1 });
    expect(workflow.bulkSummary).toBe("Imported 2 of 4. 2 need individual review.");
    expect(workflow.importedWaids).toEqual({ W100: "created", "4001": "updated" });
    expect(workflow.pendingHits).toEqual([third, fourth]);
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it("reports a clean summary when all pending hits succeed", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [hit, second] })),
      importShooter: vi.fn(async (body) => ({
        kind: "saved" as const,
        shooter: { ...saved, waid: body.waid },
        action: "created" as const,
      })),
    });
    const workflow = new Wa1500ImportWorkflow({ client, multi: true });
    workflow.query = "club";
    await workflow.search();

    await workflow.confirmBulkImport();
    expect(workflow.bulkResult).toEqual({ total: 2, imported: 2, conflicted: 0, failed: 0 });
    expect(workflow.bulkSummary).toBe("Imported 2 shooters.");
  });

  it("uses singular grammar when one hit needs individual review", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [hit, third] })),
      importShooter: vi.fn(async (body) =>
        body.waid === "W100"
          ? { kind: "saved" as const, shooter: saved, action: "created" as const }
          : { kind: "archived" as const, shooter: { ...saved, archived: true } },
      ),
    });
    const workflow = new Wa1500ImportWorkflow({ client, multi: true });
    workflow.query = "club";
    await workflow.search();

    await workflow.confirmBulkImport();
    expect(workflow.bulkResult).toEqual({ total: 2, imported: 1, conflicted: 1, failed: 0 });
    expect(workflow.bulkSummary).toBe("Imported 1 of 2. 1 needs individual review.");
  });
});

describe("manual entry and reset", () => {
  const input = {
    last_name: "ANDERSON",
    first_name: "Mike",
    country: "SWE",
    club: "Alpha",
    waid: "",
  };

  it("creates a shooter manually, notifies onSaved, and closes", async () => {
    const client = createFakeClient();
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({
      client,
      initialMode: "manual",
      multi: true,
      onSaved,
      onClose,
    });

    await workflow.saveManual(input);
    expect(client.createShooter).toHaveBeenCalledWith(input);
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onClose).toHaveBeenCalled();
    expect(workflow.error).toBe("");
    expect(workflow.busy).toBe(false);
  });

  it("displays validation errors from manual creation without closing", async () => {
    const client = createFakeClient({
      createShooter: vi.fn(async () => ({
        kind: "error" as const,
        error: "Last name is required",
      })),
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const workflow = new Wa1500ImportWorkflow({ client, initialMode: "manual", onSaved, onClose });

    await workflow.saveManual(input);
    expect(workflow.error).toBe("Last name is required");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clears errors and bulk state when switching modes", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "error" as const, error: "Rate limited" })),
    });
    const workflow = new Wa1500ImportWorkflow({ client, multi: true });
    workflow.query = "anderson";
    await workflow.search();
    expect(workflow.error).toBe("Rate limited");

    workflow.switchMode("manual");
    expect(workflow.mode).toBe("manual");
    expect(workflow.error).toBe("");
    expect(workflow.confirmingBulk).toBe(false);
    expect(workflow.bulkSummary).toBe("");
  });

  it("resets search results, conflicts, archived state, errors, and bulk state cleanly", async () => {
    const client = createFakeClient({
      search: vi.fn(async () => ({ kind: "ok" as const, results: [hit] })),
      importShooter: vi.fn(async () => ({ kind: "conflict" as const, candidates: [saved] })),
    });
    const workflow = new Wa1500ImportWorkflow({ client, query: "anderson", multi: true });
    await workflow.init();
    await workflow.importHit(hit);
    workflow.error = "stale error";
    workflow.confirmingBulk = true;
    workflow.importedWaids = { W999: "created" };

    workflow.reset();
    expect(workflow.mode).toBe("wa1500");
    expect(workflow.query).toBe("");
    expect(workflow.hits).toEqual([]);
    expect(workflow.searched).toBe(false);
    expect(workflow.error).toBe("");
    expect(workflow.pendingConflict).toBeNull();
    expect(workflow.archivedMatch).toBeNull();
    expect(workflow.importedWaids).toEqual({});
    expect(workflow.confirmingBulk).toBe(false);
    expect(workflow.bulkProgress).toBeNull();
    expect(workflow.bulkResult).toBeNull();
    expect(workflow.bulkSummary).toBe("");
  });
});

describe("apiWa1500Client", () => {
  it("translates WA1500 search success, 503 unavailable, and 429 rate-limit responses", async () => {
    const calls = stubFetch((c) => {
      if (c.search.includes("q=ok")) return { body: { results: [hit] } };
      if (c.search.includes("q=down"))
        return { status: 503, body: { error: "wa1500 unavailable" } };
      return { status: 429, body: { error: "Too many searches" } };
    });

    expect(await apiWa1500Client.search("ok")).toEqual({ kind: "ok", results: [hit] });
    expect(await apiWa1500Client.search("down")).toEqual({
      kind: "unavailable",
      error: "wa1500 unavailable",
    });
    expect(await apiWa1500Client.search("fast")).toEqual({
      kind: "error",
      error: "Too many searches",
    });
    expect(calls.map((c) => c.path)).toEqual([
      "/api/wa1500/search",
      "/api/wa1500/search",
      "/api/wa1500/search",
    ]);
  });

  it("translates import saved, name conflict, and archived responses", async () => {
    const candidate: Shooter = { ...saved, id: 9, waid: "" };
    const archived: Shooter = { ...saved, archived: true };
    const calls = stubFetch((c) => {
      if (c.path === "/api/shooters/5") return { body: saved };
      if (c.path === "/api/shooters/import") {
        const body = c.body as { waid: string };
        if (body.waid === "W100") return { status: 201, body: { id: 5, action: "created" } };
        if (body.waid === "W200") {
          return { status: 409, body: { error: "name_conflict", candidates: [candidate] } };
        }
        return { status: 409, body: { error: "shooter_archived", shooter: archived } };
      }
      return undefined;
    });

    expect(
      await apiWa1500Client.importShooter({
        waid: "W100",
        first_name: "Mike",
        last_name: "Anderson",
        country: "SWE",
        club: "Alpha",
      }),
    ).toEqual({ kind: "saved", shooter: saved, action: "created" });

    expect(
      await apiWa1500Client.importShooter({
        waid: "W200",
        first_name: "Mike",
        last_name: "Anderson",
        country: "SWE",
        club: "Alpha",
      }),
    ).toEqual({ kind: "conflict", candidates: [candidate] });

    expect(
      await apiWa1500Client.importShooter({
        waid: "W300",
        first_name: "Mike",
        last_name: "Anderson",
        country: "SWE",
        club: "Alpha",
      }),
    ).toEqual({ kind: "archived", shooter: archived });

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/shooters/import",
      "GET /api/shooters/5",
      "POST /api/shooters/import",
      "POST /api/shooters/import",
    ]);
  });

  it("unarchives and creates shooters via the API endpoints", async () => {
    const calls = stubFetch((c) => {
      if (c.path === "/api/shooters/5/unarchive") return { body: saved };
      if (c.method === "POST" && c.path === "/api/shooters")
        return { status: 201, body: { id: 5 } };
      if (c.method === "GET" && c.path === "/api/shooters/5") return { body: saved };
      return undefined;
    });

    expect(await apiWa1500Client.unarchive(5)).toEqual({ kind: "ok" });
    expect(
      await apiWa1500Client.createShooter({
        last_name: "ANDERSON",
        first_name: "Mike",
        country: "SWE",
        club: "Alpha",
        waid: "",
      }),
    ).toEqual({ kind: "ok", shooter: saved });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/shooters/5/unarchive",
      "POST /api/shooters",
      "GET /api/shooters/5",
    ]);
  });
});
