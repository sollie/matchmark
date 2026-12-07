export type StreamState = "connecting" | "live" | "stale" | "paused" | "ended";

export type StreamOptions = {
  url: string;
  headers?: Record<string, string>;
  onEvent: (event: string, data: string) => void;
  onState?: (state: StreamState) => void;
  terminalEvents?: string[];
  backoff?: { initialMs: number; maxMs: number };
  staleAfterMs?: number;
  connectTimeoutMs?: number;
  fetch?: typeof fetch;
  random?: () => number;
};

export type StreamHandle = { close: () => void; reconnect: () => void };

const terminalStatuses = new Set([401, 403, 404, 409, 410]);
const stableAfterMs = 5000;
const focusStaleAfterMs = 15000;

export function createSseParser(emit: (event: string, data: string) => void) {
  let buffer = "";
  let event = "";
  let data: string[] = [];

  function line(text: string) {
    if (text === "") {
      if (data.length > 0) emit(event || "message", data.join("\n"));
      event = "";
      data = [];
      return;
    }
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":");
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }

  return {
    push(chunk: string) {
      buffer += chunk;
      let match: RegExpExecArray | null;
      while ((match = /\r\n|\n|\r/.exec(buffer))) {
        if (match[0] === "\r" && match.index === buffer.length - 1) return;
        const text = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        line(text);
      }
    },
  };
}

export function openStream(opts: StreamOptions): StreamHandle {
  const backoff = opts.backoff ?? { initialMs: 500, maxMs: 8000 };
  const staleAfterMs = opts.staleAfterMs ?? 35000;
  const connectTimeoutMs = opts.connectTimeoutMs ?? 10000;
  const random = opts.random ?? Math.random;
  const terminal = new Set(["revoked", ...(opts.terminalEvents ?? [])]);

  let state: StreamState | null = null;
  let closed = false;
  let failures = 0;
  let lastActivityAt = 0;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

  function setState(next: StreamState) {
    if (state === next) return;
    state = next;
    opts.onState?.(next);
  }

  function armTimeout(ms: number) {
    clearTimeout(deadlineTimer);
    deadlineTimer = setTimeout(() => controller?.abort(), ms);
  }

  function stop(next: StreamState) {
    clearTimeout(retryTimer);
    clearTimeout(deadlineTimer);
    controller?.abort();
    controller = null;
    setState(next);
  }

  function scheduleRetry(retryAfterMs = 0) {
    const ceiling = Math.min(backoff.maxMs, backoff.initialMs * 2 ** failures);
    failures++;
    clearTimeout(retryTimer);
    const delay = Math.max(retryAfterMs, Math.round(ceiling * (0.5 + 0.5 * random())));
    retryTimer = setTimeout(connect, delay);
  }

  function lost(retryAfterMs = 0) {
    if (closed || document.hidden) return;
    setState("stale");
    scheduleRetry(retryAfterMs);
  }

  function reconnectNow() {
    if (closed || state === "ended" || document.hidden) return;
    clearTimeout(retryTimer);
    clearTimeout(deadlineTimer);
    controller?.abort();
    controller = null;
    failures = 0;
    void connect();
  }

  async function connect() {
    if (closed || document.hidden) return;
    const own = new AbortController();
    controller = own;
    if (state !== "stale") setState("connecting");
    armTimeout(connectTimeoutMs);
    let ended = false;
    let retryAfterMs = 0;
    let liveSince = 0;
    try {
      const response = await (opts.fetch ?? globalThis.fetch)(opts.url, {
        headers: { Accept: "text/event-stream", ...opts.headers },
        signal: own.signal,
        credentials: "same-origin",
      });
      if (terminalStatuses.has(response.status)) {
        ended = true;
        stop("ended");
        return;
      }
      if (response.status === 503) {
        const seconds = Number(response.headers.get("Retry-After"));
        if (Number.isFinite(seconds) && seconds > 0) retryAfterMs = seconds * 1000;
      }
      if (!response.ok || !response.body) throw new Error(`stream status ${response.status}`);
      liveSince = Date.now();
      lastActivityAt = liveSince;
      armTimeout(staleAfterMs);
      setState("live");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser((event, data) => {
        if (terminal.has(event)) {
          ended = true;
          opts.onEvent(event, data);
          stop("ended");
          return;
        }
        opts.onEvent(event, data);
      });
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        lastActivityAt = Date.now();
        armTimeout(staleAfterMs);
        parser.push(decoder.decode(value, { stream: true }));
        if (ended) return;
      }
    } catch {
      if (own.signal.aborted && controller !== own) return;
    }
    if (ended || controller !== own) return;
    if (liveSince > 0 && Date.now() - liveSince >= stableAfterMs) failures = 0;
    clearTimeout(deadlineTimer);
    lost(retryAfterMs);
  }

  function onVisibility() {
    if (closed || state === "ended") return;
    if (document.hidden) {
      stop("paused");
    } else if (state === "paused") {
      failures = 0;
      void connect();
    }
  }

  function onOnline() {
    reconnectNow();
  }

  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) reconnectNow();
  }

  function onFocus() {
    if (closed || state === "ended" || document.hidden) return;
    if (
      state === "stale" ||
      state === "paused" ||
      (state === "live" && Date.now() - lastActivityAt > focusStaleAfterMs)
    ) {
      reconnectNow();
    }
  }

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("focus", onFocus);
  if (document.hidden) setState("paused");
  else void connect();

  return {
    close() {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
      stop("ended");
    },
    reconnect() {
      reconnectNow();
    },
  };
}
