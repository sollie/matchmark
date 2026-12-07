import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import Scorer from "./Scorer.svelte";
import { stubFetch } from "../test/fetch";
import { navigate } from "../lib/router.svelte";
import { toast } from "../lib/ui/toast";

vi.mock("../lib/ui/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

type SessionOverrides = {
  score_lane?: number;
  shooter_name?: string;
  phase?: "scoring" | "waiting" | "needs_acceptance" | "next_segment" | "finished" | "not_started";
  current_segment?: number;
  acceptance?: object;
  disputed?: number[];
  names?: Record<number, string>;
  counts?: Record<string, number>;
};

const zeroCounts = { x: 0, 10: 0, 9: 0, 8: 0, 7: 0, 0: 0, miss: 0 };

const session = (
  locked: boolean[],
  { disputed = [], counts = {}, names = {}, ...overrides }: SessionOverrides = {},
) => ({
  lane: 1,
  score_lane: 2,
  current_segment: locked.findIndex((l) => !l) + 1 || locked.length,
  entry_id: 4,
  shooter_name: "Rick Roe",
  phase: "scoring",
  segments: locked.map((l, i) => ({
    ...zeroCounts,
    ...(disputed.includes(i + 1) ? counts : {}),
    segment_number: i + 1,
    expected_shots: 30,
    status: l ? "awaiting_acceptance" : "open",
    disputed: disputed.includes(i + 1),
    ...(names[i + 1] ? { name: names[i + 1] } : {}),
  })),
  ...overrides,
});

type Server = {
  streams: { headers: Headers; send(event: string, data: unknown): void; end(): void }[];
  respondStatus?: number;
};

function fakeStream(): Server {
  const server: Server = { streams: [] };
  const previous = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).pathname !== "/api/scorer/stream") return previous(input, init);
    if (server.respondStatus)
      return Promise.resolve(new Response(null, { status: server.respondStatus }));
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
    const enc = new TextEncoder();
    server.streams.push({
      headers: request.headers,
      send: (event, data) =>
        controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
      end: () => controller.close(),
    });
    return Promise.resolve(
      new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
  }) as typeof fetch;
  return server;
}

async function open(server: Server, snapshot = session([true, false])) {
  render(Scorer);
  await waitFor(() => expect(server.streams.length).toBe(1));
  server.streams[0].send("snapshot", snapshot);
  await screen.findByText(`Scoring lane ${snapshot.score_lane}: ${snapshot.shooter_name}`);
}

let calls: ReturnType<typeof stubFetch>;
let originalFetch: typeof fetch;

beforeEach(() => {
  localStorage.setItem("mm_device_token", "device-token");
  originalFetch = globalThis.fetch;
  calls = stubFetch();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  localStorage.clear();
  navigate("/");
});

describe("Scorer", () => {
  it("opens the stream with the device token and saves counts for the first open segment", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);
    expect(server.streams[0].headers.get("Authorization")).toBe("Bearer device-token");
    expect(screen.getByText(/Segment 2\./)).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Increase X" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const save = calls.find((c) => c.method === "PUT");
    expect(save?.path).toBe("/api/scorer/segments/2");
    expect(save?.authorization).toBe("Bearer device-token");
    expect(save?.body).toMatchObject({ x: 1 });
  });

  it("labels the current segment with its rulebook name", async () => {
    const server = fakeStream();
    await open(
      server,
      session([true, true, false], { names: { 1: "Match 1", 2: "Match 1", 3: "Match 2" } }),
    );
    expect(screen.getByText(/Match 2\./)).toBeTruthy();
  });

  it("labels locked and acceptance messages with the segment name", async () => {
    const server = fakeStream();
    const acceptance = {
      ...zeroCounts,
      x: 12,
      segment_number: 1,
      total: 12,
      scorer_name: "Ann Lee",
    };
    await open(
      server,
      session([true, false], {
        phase: "needs_acceptance",
        acceptance,
        current_segment: 1,
        names: { 1: "Match 1", 2: "Match 1" },
      }),
    );
    expect(screen.getByText(/Match 1 is locked/)).toBeTruthy();
    expect(screen.getByText(/Your result for Match 1 awaits/)).toBeTruthy();
  });

  it("uses plain segment numbers when the segments have no name", async () => {
    const server = fakeStream();
    await open(server, session([true, false]));
    expect(screen.getByText(/Segment 2\./)).toBeTruthy();
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it("stops accepting shots once the segment is full", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);
    const tens = screen.getByLabelText("10 count");
    await user.clear(tens);
    await user.type(tens, "25");
    const nines = screen.getByLabelText("9 count");
    await user.type(nines, "9");
    expect(nines).toHaveProperty("value", "5");
    expect(screen.getByText(/Segment is full/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Increase X" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Decrease 10" }));
    expect(screen.getByRole("button", { name: "Increase X" })).toHaveProperty("disabled", false);
    expect(screen.queryByText(/Segment is full/)).toBeNull();
  });

  it("shows a locked banner for a locked segment and saves nothing", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server, session([true, false], { current_segment: 1 }));
    expect(screen.getByText(/Segment 1 is locked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("keeps unsaved ring counts when the session updates", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);
    await user.click(screen.getByRole("button", { name: "Increase X" }));
    server.streams[0].send("snapshot", session([true, false]));
    server.streams[0].send("snapshot", session([true, false]));
    await waitFor(() => expect(screen.getByLabelText("X count")).toHaveProperty("value", "1"));
    expect(screen.queryByText(/ring counts were reset/i)).toBeNull();
  });

  it("disables saving when the current segment becomes locked and restores it when unlocked", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);
    await user.click(screen.getByRole("button", { name: "Increase X" }));
    server.streams[0].send(
      "snapshot",
      session([true, true], { phase: "waiting", current_segment: 2 }),
    );
    await screen.findByText(/Segment 2 is locked/);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    server.streams[0].send("snapshot", session([true, false]));
    await screen.findByRole("button", { name: "Save" });
    expect(screen.getByLabelText("X count")).toHaveProperty("value", "1");
  });

  it("shows the waiting screen with a banner and a button when the own segment awaits acceptance", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    const acceptance = {
      ...zeroCounts,
      x: 10,
      10: 2,
      segment_number: 1,
      total: 12,
      scorer_name: "Ann Lee",
    };
    await open(
      server,
      session([true, false], { phase: "needs_acceptance", acceptance, current_segment: 1 }),
    );
    expect(screen.getByText(/Your result for Segment 1 awaits your acceptance/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Review result" }));
    expect(screen.getByText("Scored by Ann Lee")).toBeTruthy();
    expect(screen.getByText(/12 hits, 10 X/)).toBeTruthy();
    expect(screen.getByText("Segment 1 of 2")).toBeTruthy();
    expect(screen.queryByLabelText("X count")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Accept" }));
    const accept = calls.find((c) => c.method === "POST");
    expect(accept?.path).toBe("/api/scorer/segments/1/accept");
    expect(accept?.authorization).toBe("Bearer device-token");
  });

  it("disputes from the result view", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    const acceptance = {
      ...zeroCounts,
      x: 12,
      segment_number: 2,
      total: 12,
      scorer_name: "Ann Lee",
    };
    await open(server, session([false, true], { phase: "needs_acceptance", acceptance }));
    await user.click(screen.getByRole("button", { name: "Review result" }));
    await user.click(screen.getByRole("button", { name: "Dispute" }));
    expect(calls.find((c) => c.method === "POST")).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Confirm dispute" }));
    expect(calls.find((c) => c.method === "POST")?.path).toBe("/api/scorer/segments/2/dispute");
  });

  it("cancels a dispute without sending anything", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    const acceptance = {
      ...zeroCounts,
      x: 12,
      segment_number: 2,
      total: 12,
      scorer_name: "Ann Lee",
    };
    await open(server, session([false, true], { phase: "needs_acceptance", acceptance }));
    await user.click(screen.getByRole("button", { name: "Review result" }));
    await user.click(screen.getByRole("button", { name: "Dispute" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")).toBeUndefined();
  });

  it("shows a persistent disputed notice with the previous values prefilled", async () => {
    const server = fakeStream();
    await open(server, session([false, false], { disputed: [1], counts: { x: 7, 10: 5 } }));
    expect(screen.getByText(/Disputed: the shooter disputed Segment 1/)).toBeTruthy();
    expect(screen.getByLabelText("X count")).toHaveProperty("value", "7");
    expect(screen.getByLabelText("10 count")).toHaveProperty("value", "5");
  });

  it("keeps Lock segment disabled until the edited counts are saved", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server, session([false], { disputed: [1], counts: { 10: 30 } }));
    const lock = screen.getByRole("button", { name: "Lock segment" });
    expect(lock).toHaveProperty("disabled", false);
    expect(screen.getByText("Saved")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Decrease 10" }));
    await user.click(screen.getByRole("button", { name: "Increase 9" }));
    expect(lock).toHaveProperty("disabled", true);
    expect(lock.getAttribute("aria-describedby")).toBe("save-status");
    expect(screen.getByText("Unsaved changes: press Save, then Lock segment.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved");
    expect(lock).toHaveProperty("disabled", false);
  });

  it("shows a notice and resets the counts when the score lane changes", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);
    await user.click(screen.getByRole("button", { name: "Increase X" }));
    server.streams[0].send(
      "snapshot",
      session([true, false], { score_lane: 3, shooter_name: "Ann Lee" }),
    );
    await screen.findByText("Scoring lane 3: Ann Lee");
    expect(screen.getByRole("status").textContent).toContain("Score lane changed to lane 3");
    expect(screen.getByLabelText("X count")).toHaveProperty("value", "0");
  });

  it("announces a started segment and shows the scoring form after Continue", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server, session([true, false], { phase: "next_segment" }));
    expect(screen.getByText(/The next segment has started/)).toBeTruthy();
    expect(screen.queryByLabelText("X count")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByLabelText("X count")).toBeTruthy();
  });

  it("shows a waiting screen before the match starts", async () => {
    const server = fakeStream();
    render(Scorer);
    await waitFor(() => expect(server.streams.length).toBe(1));
    server.streams[0].send("snapshot", {
      lane: 2,
      score_lane: 0,
      current_segment: 0,
      entry_id: 0,
      shooter_name: "",
      segments: [],
      phase: "not_started",
    });
    await screen.findByText("Waiting for the match to start");
    expect(screen.getByText(/paired to lane 2/)).toBeTruthy();
  });

  it("drops the token and opens its own lane's scorecard when the match finishes", async () => {
    const server = fakeStream();
    render(Scorer);
    await waitFor(() => expect(server.streams.length).toBe(1));
    server.streams[0].send("snapshot", {
      match_id: 7,
      lane: 3,
      score_lane: 0,
      current_segment: 0,
      entry_id: 0,
      shooter_name: "",
      segments: [],
      phase: "finished",
    });
    await waitFor(() => expect(window.location.pathname).toBe("/scorecard/7/3"));
    expect(localStorage.getItem("mm_device_token")).toBeNull();
  });

  it("shows the standard Not paired state on a fresh unpaired browser", () => {
    localStorage.clear();
    fakeStream();
    render(Scorer);
    expect(screen.getByRole("heading", { name: "Not paired" })).toBeTruthy();
    expect(screen.getByText("Open a pairing link from the admin to score a lane.")).toBeTruthy();
  });

  it("forgets the token and shows the revoked explanation without reconnecting after a revoked event", async () => {
    const server = fakeStream();
    await open(server);
    server.streams[0].send("revoked", {});
    await screen.findByText(
      "Pairing ended — this device was unpaired or replaced by the admin. Ask the admin for a new pairing link.",
    );
    expect(screen.queryByRole("heading", { name: "Not paired" })).toBeNull();
    expect(localStorage.getItem("mm_device_token")).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.streams.length).toBe(1);
  });

  it("forgets the token and shows the revoked explanation when the stream is rejected as unauthorized", async () => {
    const server = fakeStream();
    server.respondStatus = 401;
    calls = stubFetch((c) => (c.path === "/api/scorer/session" ? { status: 401 } : undefined));
    render(Scorer);
    await screen.findByText(
      "Pairing ended — this device was unpaired or replaced by the admin. Ask the admin for a new pairing link.",
    );
    expect(localStorage.getItem("mm_device_token")).toBeNull();
  });

  it("transitions to the revoked explanation without an error toast when a score action returns 401", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    calls = stubFetch((c) => (c.method === "PUT" ? { status: 401 } : undefined));
    await open(server);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(
      "Pairing ended — this device was unpaired or replaced by the admin. Ask the admin for a new pairing link.",
    );
    expect(localStorage.getItem("mm_device_token")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("opens its lane's scorecard and drops the token when the device is opened after the match finished", async () => {
    const server = fakeStream();
    server.respondStatus = 410;
    calls = stubFetch((c) =>
      c.path === "/api/scorer/session"
        ? {
            body: {
              match_id: 7,
              lane: 3,
              score_lane: 0,
              current_segment: 0,
              entry_id: 0,
              shooter_name: "",
              segments: [],
              phase: "finished",
            },
          }
        : undefined,
    );
    render(Scorer);
    await waitFor(() => expect(window.location.pathname).toBe("/scorecard/7/3"));
    expect(localStorage.getItem("mm_device_token")).toBeNull();
  });

  it("shows the pairing state in its own header", async () => {
    const server = fakeStream();
    await open(server);
    expect(screen.getByText("Paired")).toBeTruthy();
    expect(screen.getByText("Lane 1")).toBeTruthy();
  });

  it("reports save failures through a toast", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    calls = stubFetch((c) =>
      c.method === "PUT" ? { status: 422, body: { error: "invalid" } } : undefined,
    );
    await open(server);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Ring counts must add up to"),
      expect.anything(),
    );
  });

  it("hides decorative status glyphs from assistive technology", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server, session([false]));

    const toGoGlyph = screen.getByText("⚠");
    expect(toGoGlyph.getAttribute("aria-hidden")).toBe("true");

    await user.clear(screen.getByLabelText("X count"));
    await user.type(screen.getByLabelText("X count"), "30");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const checks = await screen.findAllByText("✓");
    expect(checks.length).toBe(2);
    for (const check of checks) {
      expect(check.getAttribute("aria-hidden")).toBe("true");
    }

    server.streams[0].send("snapshot", session([true], { phase: "waiting" }));
    const lock = await screen.findByText("🔒");
    expect(lock.getAttribute("aria-hidden")).toBe("true");
  });

  it("places Unpair device in a separated bottom footer during active scoring", async () => {
    const server = fakeStream();
    await open(server);

    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("button", { name: "Unpair device" })).toBeTruthy();
    expect(
      within(screen.getByRole("main")).queryByRole("button", { name: "Unpair device" }),
    ).toBeNull();
  });

  it("requires confirmation before unpairing a device", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);

    await user.click(screen.getByRole("button", { name: "Unpair device" }));
    const dialog = await screen.findByRole("dialog");
    expect(localStorage.getItem("mm_device_token")).toBe("device-token");
    expect(within(dialog).queryByText(/unsaved/i)).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(localStorage.getItem("mm_device_token")).toBe("device-token");

    await user.click(screen.getByRole("button", { name: "Unpair device" }));
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(within(confirmDialog).getByRole("button", { name: "Unpair device" }));
    await screen.findByText("Open a pairing link from the admin to score a lane.");
    expect(localStorage.getItem("mm_device_token")).toBeNull();
  });

  it("warns about lost unsaved counts when confirming Unpair device", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);

    await user.click(screen.getByRole("button", { name: "Increase X" }));
    await user.click(screen.getByRole("button", { name: "Unpair device" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/unsaved/i)).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("X count")).toHaveProperty("value", "1");
  });

  it("warns before unload when unsaved counts exist and clears the guard after saving or clearing", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);

    const dispatchUnload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(dispatchUnload()).toBe(false);

    await user.click(screen.getByRole("button", { name: "Increase X" }));
    expect(dispatchUnload()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Decrease X" }));
    expect(dispatchUnload()).toBe(false);

    await user.click(screen.getByRole("button", { name: "Increase X" }));
    expect(dispatchUnload()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(dispatchUnload()).toBe(false));
  });

  it("removes the beforeunload guard after unpairing with unsaved counts", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);

    const dispatchUnload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    await user.click(screen.getByRole("button", { name: "Increase X" }));
    expect(dispatchUnload()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Unpair device" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Unpair device" }));
    await screen.findByText("Open a pairing link from the admin to score a lane.");
    expect(dispatchUnload()).toBe(false);
  });

  it("shows a Reconnect now button when stale and reconnects immediately when clicked", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    await open(server);

    expect(screen.queryByRole("button", { name: "Reconnect now" })).toBeNull();
    server.respondStatus = 502;
    server.streams[0].end();
    const reconnectButton = await screen.findByRole("button", { name: "Reconnect now" });
    server.respondStatus = undefined;
    await user.click(reconnectButton);

    await waitFor(() => expect(server.streams.length).toBe(2));
    server.streams[1].send("snapshot", session([false]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reconnect now" })).toBeNull());
  });

  it("recovers from a network failure on save, keeps unsaved counts, and allows retry", async () => {
    const server = fakeStream();
    const user = userEvent.setup();
    let failNext = true;
    calls = stubFetch((c) => {
      if (c.method === "PUT" && failNext) {
        failNext = false;
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return undefined;
    });
    await open(server);

    await user.clear(screen.getByLabelText("10 count"));
    await user.type(screen.getByLabelText("10 count"), "30");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not reach the server. Check your connection and try again.",
        { id: "scorer-error", duration: 8000 },
      ),
    );
    expect(screen.getByLabelText("10 count")).toHaveProperty("value", "30");
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false);

    vi.mocked(toast.dismiss).mockClear();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved");
    expect(toast.dismiss).toHaveBeenCalledWith("scorer-error");
  });
});
