import { describe, expect, it, vi } from "vitest";
import {
  ScorerSession,
  httpScorerApi,
  type Outcome,
  type ScorerApi,
  type ScorerDeps,
  type Session,
} from "./scorer.svelte";
import { stubFetch } from "../test/fetch";
import type { StreamOptions } from "./sse";

const zero = { x: 0, 10: 0, 9: 0, 8: 0, 7: 0, 0: 0, miss: 0 };
const ok: Outcome = { ok: true, status: 200, error: "" };
const failed = (status: number, error = `Request failed (${status})`): Outcome => ({
  ok: false,
  status,
  error,
});

const snapshot = (
  overrides: Record<string, unknown> = {},
  segmentOverrides: Record<string, unknown> = {},
): Session =>
  ({
    lane: 1,
    score_lane: 2,
    current_segment: 1,
    match_id: 9,
    entry_id: 4,
    shooter_name: "Rick Roe",
    phase: "scoring",
    segments: [
      {
        ...zero,
        segment_number: 1,
        expected_shots: 30,
        status: "open",
        disputed: false,
        ...segmentOverrides,
      },
    ],
    ...overrides,
  }) as unknown as Session;

function setup(token: string | null = "tok") {
  const api: ScorerApi = {
    load: vi.fn(async () => ({ ...ok, session: snapshot() })),
    save: vi.fn(async () => ok),
    lock: vi.fn(async () => ok),
    respond: vi.fn(async () => ok),
  };
  const streams: {
    options: StreamOptions;
    close: ReturnType<typeof vi.fn>;
    reconnect: ReturnType<typeof vi.fn>;
  }[] = [];
  const deps: ScorerDeps = {
    api,
    pairing: { load: () => token, forget: vi.fn() },
    openStream: (options) => {
      const close = vi.fn();
      const reconnect = vi.fn();
      streams.push({ options, close, reconnect });
      return { close, reconnect };
    },
    navigate: vi.fn(),
  };
  return { scorer: new ScorerSession(deps), api, deps, streams };
}

describe("snapshot reconciliation", () => {
  it("resets counts and notifies when the score lane changes", () => {
    const { scorer } = setup();
    scorer.apply(snapshot());
    scorer.setCount("x", 5);
    scorer.apply(snapshot({ score_lane: 3 }));
    expect(scorer.counts.x).toBe(0);
    expect(scorer.notice).toBe(
      "Score lane changed to lane 3. Your unsaved ring counts were reset.",
    );
  });

  it("keeps unsaved counts across snapshots for the same segment", () => {
    const { scorer } = setup();
    scorer.apply(snapshot());
    scorer.setCount("x", 5);
    scorer.apply(snapshot());
    expect(scorer.counts.x).toBe(5);
    expect(scorer.unsaved).toBe(true);
  });

  it("replaces counts when the segment is newly disputed", () => {
    const { scorer } = setup();
    scorer.apply(snapshot());
    scorer.setCount("x", 5);
    scorer.apply(snapshot({}, { disputed: true, x: 30 }));
    expect(scorer.counts.x).toBe(30);
    expect(scorer.canLock).toBe(true);
  });

  it("forgets the device and navigates to the scorecard when finished", () => {
    const { scorer, deps } = setup();
    scorer.apply(snapshot({ phase: "finished" }));
    expect(deps.pairing.forget).toHaveBeenCalled();
    expect(deps.navigate).toHaveBeenCalledWith("/scorecard/9/1");
    expect(scorer.token).toBeNull();
    expect(scorer.session).toBeNull();
  });
});

describe("validation", () => {
  it("caps counts at the expected shots and reports a full segment", () => {
    const { scorer } = setup();
    scorer.apply(snapshot());
    expect(scorer.setCount("x", 20)).toBe(false);
    expect(scorer.setCount("10", 15)).toBe(true);
    expect(scorer.counts["10"]).toBe(10);
    expect(scorer.segmentFull).toBe(true);
    expect(scorer.atCap).toBe(true);
  });

  it("clamps negative and non-numeric input to zero", () => {
    const { scorer } = setup();
    scorer.apply(snapshot());
    scorer.setCount("x", -4);
    scorer.setCount("9", Number.NaN);
    expect(scorer.counts.x).toBe(0);
    expect(scorer.counts["9"]).toBe(0);
  });

  it("explains a 422 on save and lock", async () => {
    const { scorer, api } = setup();
    scorer.apply(snapshot());
    scorer.setCount("x", 10);
    vi.mocked(api.save).mockResolvedValueOnce(failed(422));
    await scorer.save();
    expect(scorer.error).toBe("Ring counts must add up to 30 shots (entered 10).");
    vi.mocked(api.lock).mockResolvedValueOnce(failed(422));
    await scorer.lock();
    expect(scorer.error).toBe("Save valid ring counts before locking the segment.");
  });
});

describe("save, lock and respond", () => {
  it("marks counts saved and locks the segment", async () => {
    const { scorer, api, streams } = setup();
    scorer.start();
    streams[0].options.onState?.("live");
    scorer.apply(snapshot());
    scorer.setCount("x", 30);
    await scorer.save();
    expect(api.save).toHaveBeenCalledWith("tok", 1, expect.objectContaining({ x: 30 }));
    expect(scorer.unsaved).toBe(false);
    await scorer.lock();
    expect(api.lock).toHaveBeenCalledWith("tok", 1);
    expect(scorer.message).toBe("Segment locked");
    expect(scorer.busy).toBe(false);
  });

  it("accepts a result", async () => {
    const { scorer, api } = setup();
    scorer.apply(
      snapshot({
        phase: "needs_acceptance",
        acceptance: { ...zero, segment_number: 1, total: 0, scorer_name: "A" },
      }),
    );
    scorer.startReview();
    await scorer.respond("accept");
    expect(api.respond).toHaveBeenCalledWith("tok", 1, "accept");
    expect(scorer.reviewing).toBe(false);
    expect(scorer.message).toBe("Result accepted");
  });

  it("keeps reviewing and shows the error when a dispute fails", async () => {
    const { scorer, api } = setup();
    scorer.apply(
      snapshot({
        phase: "needs_acceptance",
        acceptance: { ...zero, segment_number: 1, total: 0, scorer_name: "A" },
      }),
    );
    scorer.startReview();
    scorer.askDispute();
    vi.mocked(api.respond).mockResolvedValueOnce(failed(409, "Segment already accepted"));
    await scorer.respond("dispute");
    expect(scorer.error).toBe("Segment already accepted");
    expect(scorer.reviewing).toBe(true);
    expect(scorer.confirmingDispute).toBe(false);
  });
  it("revokes and clears the token when save, lock, accept, or dispute returns 401 or 410", async () => {
    for (const status of [401, 410]) {
      const saveCase = setup();
      saveCase.scorer.apply(snapshot());
      vi.mocked(saveCase.api.save).mockResolvedValueOnce(failed(status));
      await saveCase.scorer.save();
      expect(saveCase.deps.pairing.forget).toHaveBeenCalled();
      expect(saveCase.scorer.token).toBeNull();
      expect(saveCase.scorer.revoked).toBe(true);
      expect(saveCase.scorer.error).toBe("");

      const lockCase = setup();
      lockCase.scorer.apply(snapshot());
      vi.mocked(lockCase.api.lock).mockResolvedValueOnce(failed(status));
      await lockCase.scorer.lock();
      expect(lockCase.deps.pairing.forget).toHaveBeenCalled();
      expect(lockCase.scorer.token).toBeNull();
      expect(lockCase.scorer.revoked).toBe(true);
      expect(lockCase.scorer.error).toBe("");

      for (const action of ["accept", "dispute"] as const) {
        const respondCase = setup();
        respondCase.scorer.apply(
          snapshot({
            phase: "needs_acceptance",
            acceptance: { ...zero, segment_number: 1, total: 0, scorer_name: "A" },
          }),
        );
        respondCase.scorer.startReview();
        vi.mocked(respondCase.api.respond).mockResolvedValueOnce(failed(status));
        await respondCase.scorer.respond(action);
        expect(respondCase.deps.pairing.forget).toHaveBeenCalled();
        expect(respondCase.scorer.token).toBeNull();
        expect(respondCase.scorer.revoked).toBe(true);
        expect(respondCase.scorer.error).toBe("");
      }
    }
  });

  it("resets busy, keeps unsaved counts, shows a retryable error, and kicks stale SSE on network error or timeout", async () => {
    const failures = [
      new TypeError("Failed to fetch"),
      new DOMException("signal timed out", "TimeoutError"),
    ];
    for (const err of failures) {
      const saveCase = setup();
      saveCase.scorer.start();
      saveCase.scorer.apply(snapshot());
      saveCase.scorer.setCount("x", 12);
      saveCase.streams[0].options.onState?.("stale");
      vi.mocked(saveCase.api.save).mockRejectedValueOnce(err);
      await saveCase.scorer.save();
      expect(saveCase.scorer.busy).toBe(false);
      expect(saveCase.scorer.error).toBe(
        "Could not reach the server. Check your connection and try again.",
      );
      expect(saveCase.scorer.counts.x).toBe(12);
      expect(saveCase.scorer.unsaved).toBe(true);
      expect(saveCase.streams[0].reconnect).toHaveBeenCalledTimes(1);

      const lockCase = setup();
      lockCase.scorer.start();
      lockCase.scorer.apply(snapshot({}, { x: 30 }));
      lockCase.streams[0].options.onState?.("stale");
      vi.mocked(lockCase.api.lock).mockRejectedValueOnce(err);
      await lockCase.scorer.lock();
      expect(lockCase.scorer.busy).toBe(false);
      expect(lockCase.scorer.error).toBe(
        "Could not reach the server. Check your connection and try again.",
      );
      expect(lockCase.streams[0].reconnect).toHaveBeenCalledTimes(1);

      for (const action of ["accept", "dispute"] as const) {
        const respondCase = setup();
        respondCase.scorer.start();
        respondCase.scorer.apply(
          snapshot({
            phase: "needs_acceptance",
            acceptance: { ...zero, segment_number: 1, total: 0, scorer_name: "A" },
          }),
        );
        respondCase.scorer.startReview();
        if (action === "dispute") respondCase.scorer.askDispute();
        respondCase.streams[0].options.onState?.("stale");
        vi.mocked(respondCase.api.respond).mockRejectedValueOnce(err);
        await respondCase.scorer.respond(action);
        expect(respondCase.scorer.busy).toBe(false);
        expect(respondCase.scorer.confirmingDispute).toBe(false);
        expect(respondCase.scorer.reviewing).toBe(true);
        expect(respondCase.scorer.error).toBe(
          "Could not reach the server. Check your connection and try again.",
        );
        expect(respondCase.streams[0].reconnect).toHaveBeenCalledTimes(1);
      }
    }
  });

  it("does not kick SSE reconnect on write network error when the stream is live", async () => {
    const { scorer, api, streams } = setup();
    scorer.start();
    scorer.apply(snapshot());
    streams[0].options.onState?.("live");
    vi.mocked(api.save).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await scorer.save();
    expect(scorer.busy).toBe(false);
    expect(scorer.error).toBe("Could not reach the server. Check your connection and try again.");
    expect(streams[0].reconnect).not.toHaveBeenCalled();
  });

  it("refreshes via load and kicks SSE reconnect after a successful write when SSE is not live", async () => {
    for (const state of ["connecting", "stale", "paused"] as const) {
      const saveCase = setup();
      saveCase.scorer.start();
      saveCase.scorer.apply(snapshot());
      saveCase.scorer.setCount("x", 30);
      saveCase.streams[0].options.onState?.(state);
      await saveCase.scorer.save();
      expect(saveCase.api.load).toHaveBeenCalledWith("tok");
      expect(saveCase.streams[0].reconnect).toHaveBeenCalledTimes(1);

      const lockCase = setup();
      lockCase.scorer.start();
      lockCase.scorer.apply(snapshot({}, { x: 30 }));
      lockCase.streams[0].options.onState?.(state);
      vi.mocked(lockCase.api.load).mockResolvedValueOnce({
        ...ok,
        session: snapshot({ phase: "waiting" }, { x: 30, status: "locked" }),
      });
      await lockCase.scorer.lock();
      await vi.waitFor(() => expect(lockCase.scorer.session?.phase).toBe("waiting"));
      expect(lockCase.api.load).toHaveBeenCalledWith("tok");
      expect(lockCase.streams[0].reconnect).toHaveBeenCalledTimes(1);

      for (const action of ["accept", "dispute"] as const) {
        const respondCase = setup();
        respondCase.scorer.start();
        respondCase.scorer.apply(
          snapshot({
            phase: "needs_acceptance",
            acceptance: { ...zero, segment_number: 1, total: 0, scorer_name: "A" },
          }),
        );
        respondCase.scorer.startReview();
        respondCase.streams[0].options.onState?.(state);
        await respondCase.scorer.respond(action);
        expect(respondCase.api.load).toHaveBeenCalledWith("tok");
        expect(respondCase.streams[0].reconnect).toHaveBeenCalledTimes(1);
      }
    }
  });

  it("does not call load or kick SSE reconnect after a successful write when SSE is live", async () => {
    const { scorer, api, streams } = setup();
    scorer.start();
    scorer.apply(snapshot());
    streams[0].options.onState?.("live");
    scorer.setCount("x", 30);
    await scorer.save();
    await scorer.lock();
    scorer.apply(
      snapshot({
        phase: "needs_acceptance",
        acceptance: { ...zero, segment_number: 1, total: 0, scorer_name: "A" },
      }),
    );
    scorer.startReview();
    await scorer.respond("accept");
    expect(api.load).not.toHaveBeenCalled();
    expect(streams[0].reconnect).not.toHaveBeenCalled();
  });
});

describe("device token and live updates", () => {
  it("forgets the device and marks it revoked when load returns 401 or 410", async () => {
    for (const status of [401, 410]) {
      const { scorer, api, deps } = setup();
      vi.mocked(api.load).mockResolvedValueOnce(failed(status));
      await scorer.load();
      expect(deps.pairing.forget).toHaveBeenCalled();
      expect(scorer.token).toBeNull();
      expect(scorer.revoked).toBe(true);
    }
  });

  it("forgets the device without marking it revoked on local unpair or finished match", () => {
    const local = setup();
    local.scorer.apply(snapshot());
    local.scorer.unpair();
    expect(local.deps.pairing.forget).toHaveBeenCalled();
    expect(local.scorer.token).toBeNull();
    expect(local.scorer.revoked).toBe(false);

    const finished = setup();
    finished.scorer.apply(snapshot({ phase: "finished" }));
    expect(finished.scorer.token).toBeNull();
    expect(finished.scorer.revoked).toBe(false);

    const fresh = setup(null);
    expect(fresh.scorer.token).toBeNull();
    expect(fresh.scorer.revoked).toBe(false);
  });

  it("shows the load error for other failures", async () => {
    const { scorer, api } = setup();
    vi.mocked(api.load).mockResolvedValueOnce(failed(500));
    await scorer.load();
    expect(scorer.loadError).toBe("Request failed (500)");
    expect(scorer.token).toBe("tok");
    expect(scorer.revoked).toBe(false);
  });

  it("handles network errors and timeouts in load without rejecting", async () => {
    const { scorer, api } = setup();
    vi.mocked(api.load).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await scorer.load();
    expect(scorer.loadError).toBe(
      "Could not reach the server. Check your connection and try again.",
    );
    expect(scorer.token).toBe("tok");
    expect(scorer.revoked).toBe(false);
  });

  it("does not open a stream without a token", () => {
    const { scorer, streams } = setup(null);
    expect(scorer.start()).toBeUndefined();
    expect(streams).toHaveLength(0);
  });

  it("applies snapshots, handles revocation and reloads when the stream ends", async () => {
    const { scorer, api, streams } = setup();
    const stop = scorer.start()!;
    const { options } = streams[0];
    options.onEvent("snapshot", JSON.stringify(snapshot()));
    expect(scorer.session?.shooter_name).toBe("Rick Roe");
    options.onState?.("stale");
    expect(scorer.connection).toBe("stale");
    options.onState?.("ended");
    await vi.waitFor(() => expect(api.load).toHaveBeenCalledWith("tok"));
    options.onEvent("revoked", "");
    expect(scorer.token).toBeNull();
    expect(scorer.revoked).toBe(true);
    stop();
    expect(streams[0].close).toHaveBeenCalled();
  });

  it("does not reload on end after being disposed", () => {
    const { scorer, api, streams } = setup();
    const stop = scorer.start()!;
    stop();
    streams[0].options.onState?.("ended");
    expect(api.load).not.toHaveBeenCalled();
  });

  it("triggers stream.reconnect() when active and falls back to connectAttempt when ended", () => {
    const { scorer, streams } = setup();
    scorer.start();
    streams[0].options.onState?.("stale");
    const attemptsBefore = scorer.connectAttempt;
    scorer.reconnect();
    expect(streams[0].reconnect).toHaveBeenCalledTimes(1);
    expect(scorer.connectAttempt).toBe(attemptsBefore);

    streams[0].options.onState?.("ended");
    scorer.reconnect();
    expect(streams[0].reconnect).toHaveBeenCalledTimes(1);
    expect(scorer.connectAttempt).toBe(attemptsBefore + 1);
  });
});

describe("httpScorerApi timeouts", () => {
  it("applies a 10-second AbortSignal.timeout to every scorer API call", async () => {
    const calls = stubFetch(() => ({ status: 200, body: {} }));
    const controllers: AbortController[] = [];
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      const controller = new AbortController();
      controllers.push(controller);
      return controller.signal;
    });

    try {
      await httpScorerApi.load("tok");
      await httpScorerApi.save("tok", 1, zero);
      await httpScorerApi.lock("tok", 1);
      await httpScorerApi.respond("tok", 1, "accept");
      await httpScorerApi.respond("tok", 1, "dispute");

      expect(timeoutSpy).toHaveBeenCalledTimes(5);
      for (const call of timeoutSpy.mock.calls) {
        expect(call[0]).toBe(10000);
      }
      expect(calls).toHaveLength(5);
      for (let i = 0; i < calls.length; i++) {
        expect(calls[i].signal.aborted).toBe(false);
        controllers[i].abort(new DOMException("signal timed out", "TimeoutError"));
        expect(calls[i].signal.aborted).toBe(true);
      }
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
