import { api, deviceHeaders } from "./api/client";
import { errorMessage } from "./api/util";
import { openStream, type StreamHandle, type StreamOptions, type StreamState } from "./sse";
import { navigate } from "./router.svelte";
import { forgetDeviceToken, loadDeviceToken } from "./pairing";
import type { components } from "./api/schema";

export type Session = components["schemas"]["ScorerSession"];
type Rings = components["schemas"]["RingCounts"];
type SessionSegment = Session["segments"][number];

export const rings = [
  { key: "x", label: "X" },
  { key: "10", label: "10" },
  { key: "9", label: "9" },
  { key: "8", label: "8" },
  { key: "7", label: "7" },
  { key: "0", label: "0" },
  { key: "miss", label: "Miss" },
] as const;

export type Outcome = { ok: boolean; status: number; error: string };
export type LoadOutcome = Outcome & { session?: Session };

export type ScorerApi = {
  load(token: string): Promise<LoadOutcome>;
  save(token: string, segment: number, counts: Record<string, number>): Promise<Outcome>;
  lock(token: string, segment: number): Promise<Outcome>;
  respond(token: string, segment: number, action: "accept" | "dispute"): Promise<Outcome>;
};

export type ScorerDeps = {
  api: ScorerApi;
  pairing: { load(): string | null; forget(): void };
  openStream(options: StreamOptions): StreamHandle;
  navigate(path: string): void;
};

const requestTimeoutMs = 10000;
const networkErrorMessage = "Could not reach the server. Check your connection and try again.";

const emptyCounts = (): Record<string, number> => Object.fromEntries(rings.map((r) => [r.key, 0]));

const savedCounts = (s: SessionSegment | undefined): Record<string, number> =>
  s ? Object.fromEntries(rings.map((r) => [r.key, s[r.key]])) : emptyCounts();

function outcome(result: { error?: unknown; response: Response }): Outcome {
  return {
    ok: result.response.ok,
    status: result.response.status,
    error: errorMessage(result.error, `Request failed (${result.response.status})`),
  };
}

export const httpScorerApi: ScorerApi = {
  async load(token) {
    const result = await api.GET("/api/scorer/session", {
      headers: deviceHeaders(token),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    return { ...outcome(result), session: result.data };
  },
  async save(token, segment, counts) {
    return outcome(
      await api.PUT("/api/scorer/segments/{segment}", {
        params: { path: { segment } },
        headers: deviceHeaders(token),
        signal: AbortSignal.timeout(requestTimeoutMs),
        body: {
          x: counts.x,
          10: counts["10"],
          9: counts["9"],
          8: counts["8"],
          7: counts["7"],
          0: counts["0"],
          miss: counts.miss,
        } as Rings,
      }),
    );
  },
  async lock(token, segment) {
    return outcome(
      await api.POST("/api/scorer/segments/{segment}/lock", {
        params: { path: { segment } },
        headers: deviceHeaders(token),
        signal: AbortSignal.timeout(requestTimeoutMs),
      }),
    );
  },
  async respond(token, segment, action) {
    return outcome(
      await api.POST(
        action === "accept"
          ? "/api/scorer/segments/{segment}/accept"
          : "/api/scorer/segments/{segment}/dispute",
        {
          params: { path: { segment } },
          headers: deviceHeaders(token),
          signal: AbortSignal.timeout(requestTimeoutMs),
        },
      ),
    );
  },
};

export const browserScorerDeps: ScorerDeps = {
  api: httpScorerApi,
  pairing: { load: loadDeviceToken, forget: forgetDeviceToken },
  openStream,
  navigate,
};

export class ScorerSession {
  token = $state<string | null>(null);
  revoked = $state(false);
  session = $state<Session | null>(null);
  loadError = $state("");
  counts = $state<Record<string, number>>(emptyCounts());
  saved = $state<Record<string, number>>(emptyCounts());
  message = $state("");
  error = $state("");
  busy = $state(false);
  notice = $state("");
  connection = $state<StreamState>("connecting");
  connectAttempt = $state(0);
  reviewing = $state(false);
  started = $state(false);
  confirmingDispute = $state(false);
  segmentFull = $state(false);

  segment = $derived(this.session?.current_segment ?? null);
  current = $derived(this.session?.segments.find((s) => s.segment_number === this.segment) ?? null);
  waitingSegment = $derived(
    this.session?.segments.find(
      (s) => s.segment_number === this.segment && s.status !== "accepted",
    ) ?? null,
  );
  acceptance = $derived(this.session?.acceptance ?? null);

  segmentLabel(segmentNumber: number): string {
    return (
      this.session?.segments.find((s) => s.segment_number === segmentNumber)?.name ??
      `Segment ${segmentNumber}`
    );
  }
  maxRing = $derived.by(() => {
    const acceptance = this.acceptance;
    return acceptance ? Math.max(1, ...rings.map((r) => acceptance[r.key])) : 1;
  });
  announcement = $derived.by(() => {
    const session = this.session;
    if (!session) return "";
    switch (session.phase) {
      case "not_started":
        return "Status: waiting for the match to start.";
      case "next_segment":
        return `Status: segment ${session.current_segment} started.`;
      case "needs_acceptance":
        return "Status: action needed, review your result.";
      case "waiting":
        return "Status: waiting.";
      default:
        return `Status: scoring lane ${session.score_lane}.`;
    }
  });
  sum = $derived(rings.reduce((n, r) => n + this.counts[r.key], 0));
  atCap = $derived(this.current !== null && this.sum >= this.current.expected_shots);
  unsaved = $derived(rings.some((r) => this.counts[r.key] !== this.saved[r.key]));
  savedValid = $derived(
    this.current !== null &&
      rings.reduce((n, r) => n + this.saved[r.key], 0) === this.current.expected_shots,
  );
  canLock = $derived(!this.unsaved && this.savedValid);
  saveStatus = $derived(
    this.unsaved
      ? "Unsaved changes: press Save, then Lock segment."
      : this.savedValid
        ? "Saved ✓"
        : `Enter ring counts that add up to ${this.current?.expected_shots} shots, then press Save.`,
  );

  #deps: ScorerDeps;
  #stream: StreamHandle | null = null;

  constructor(deps: ScorerDeps = browserScorerDeps) {
    this.#deps = deps;
    this.token = deps.pairing.load();
  }

  async load() {
    if (!this.token) return;
    try {
      const result = await this.#deps.api.load(this.token);
      if (result.session) {
        this.apply(result.session);
        this.loadError = "";
      } else if (this.#isRevokedStatus(result.status)) {
        this.revoke();
      } else {
        this.loadError = result.error;
      }
    } catch {
      this.loadError = networkErrorMessage;
    }
  }

  forget() {
    this.#deps.pairing.forget();
    this.token = null;
    this.revoked = false;
    this.session = null;
    this.counts = emptyCounts();
    this.saved = emptyCounts();
  }

  revoke() {
    this.forget();
    this.revoked = true;
  }

  unpair() {
    this.forget();
  }

  reconnect() {
    this.loadError = "";
    if (this.#stream && this.connection !== "ended") {
      this.#stream.reconnect();
      return;
    }
    this.connectAttempt++;
  }

  start(): (() => void) | undefined {
    if (!this.token) return;
    let disposed = false;
    const stream = this.#deps.openStream({
      url: "/api/scorer/stream",
      headers: deviceHeaders(this.token),
      onEvent: (event, data) => {
        if (event === "snapshot") {
          this.loadError = "";
          this.apply(JSON.parse(data));
        } else if (event === "revoked") {
          this.revoke();
        }
      },
      onState: (next) => {
        this.connection = next;
        if (next === "ended" && !disposed) void this.load();
      },
    });
    this.#stream = stream;
    return () => {
      disposed = true;
      if (this.#stream === stream) this.#stream = null;
      stream.close();
    };
  }

  apply(next: Session) {
    if (next.phase === "finished") {
      this.forget();
      this.#deps.navigate(`/scorecard/${next.match_id}/${next.lane}`);
      return;
    }
    const previous = this.session;
    this.session = next;
    if (previous && previous.score_lane !== next.score_lane) {
      this.counts = emptyCounts();
      this.message = "";
      this.error = "";
      this.notice = `Score lane changed to lane ${next.score_lane}. Your unsaved ring counts were reset.`;
    }
    const now = next.segments.find((s) => s.segment_number === next.current_segment);
    this.saved = savedCounts(now);
    if (!previous || previous.current_segment !== next.current_segment) {
      this.counts = savedCounts(now);
      this.message = "";
      this.error = "";
    } else {
      const was = previous.segments.find((s) => s.segment_number === next.current_segment);
      if (now?.disputed && !was?.disputed) this.counts = savedCounts(now);
    }
    if (next.phase !== "next_segment") this.started = false;
    if (next.phase !== "needs_acceptance") {
      this.reviewing = false;
      this.confirmingDispute = false;
    }
  }

  setCount(key: string, value: number): boolean {
    const wanted = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    const room = Math.max(0, (this.current?.expected_shots ?? Infinity) - this.sum);
    const next = wanted > this.counts[key] ? Math.min(wanted, this.counts[key] + room) : wanted;
    this.segmentFull = next < wanted;
    this.counts[key] = next;
    return next !== wanted;
  }

  bump(key: string, delta: number) {
    this.setCount(key, this.counts[key] + delta);
  }

  continueToScoring() {
    this.started = true;
  }

  startReview() {
    this.reviewing = true;
  }

  askDispute() {
    this.confirmingDispute = true;
  }

  cancelDispute() {
    this.confirmingDispute = false;
  }

  async save() {
    const segment = this.segment;
    if (segment === null || !this.token) return;
    this.notice = "";
    await this.#runWrite((token) => this.#deps.api.save(token, segment, this.counts), {
      onSuccess: () => {
        this.saved = { ...this.counts };
      },
      onError: (result) =>
        result.status === 422
          ? `Ring counts must add up to ${this.current?.expected_shots} shots (entered ${this.sum}).`
          : undefined,
    });
  }

  async lock() {
    const segment = this.segment;
    if (segment === null || !this.token) return;
    this.notice = "";
    await this.#runWrite((token) => this.#deps.api.lock(token, segment), {
      onSuccess: () => {
        this.message = "Segment locked";
      },
      onError: (result) =>
        result.status === 422 ? "Save valid ring counts before locking the segment." : undefined,
    });
  }

  async respond(action: "accept" | "dispute") {
    const acceptance = this.acceptance;
    if (!acceptance || !this.token) return;
    await this.#runWrite(
      (token) => this.#deps.api.respond(token, acceptance.segment_number, action),
      {
        onSuccess: () => {
          this.reviewing = false;
          this.message = action === "accept" ? "Result accepted" : "Result disputed";
        },
        onFinally: () => {
          this.confirmingDispute = false;
        },
      },
    );
  }

  #isRevokedStatus(status: number): boolean {
    return status === 401 || status === 410;
  }

  async #runWrite(
    request: (token: string) => Promise<Outcome>,
    handlers: {
      onSuccess: () => void;
      onError?: (result: Outcome) => string | undefined;
      onFinally?: () => void;
    },
  ) {
    const token = this.token;
    if (!token) return;
    this.busy = true;
    this.error = "";
    this.message = "";
    try {
      const result = await request(token);
      if (result.ok) {
        handlers.onSuccess();
        this.#syncAfterWrite();
      } else if (this.#isRevokedStatus(result.status)) {
        this.revoke();
      } else {
        this.error = handlers.onError?.(result) ?? result.error;
      }
    } catch {
      this.#handleNetworkError();
    } finally {
      this.busy = false;
      handlers.onFinally?.();
    }
  }

  #handleNetworkError() {
    this.error = networkErrorMessage;
    if (this.connection === "stale") this.#stream?.reconnect();
  }

  #syncAfterWrite() {
    if (this.connection !== "live") {
      void this.load();
      this.#stream?.reconnect();
    }
  }
}
