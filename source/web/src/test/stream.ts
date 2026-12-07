import { vi } from "vitest";
import type { StreamHandle, StreamOptions } from "../lib/sse";

export type MockStream = {
  options: StreamOptions;
  close: ReturnType<typeof vi.fn<() => void>>;
  reconnect: ReturnType<typeof vi.fn<() => void>>;
};

export function createMockStreams() {
  const streams: MockStream[] = [];
  const openStream = (options: StreamOptions): StreamHandle => {
    const close = vi.fn<() => void>();
    const reconnect = vi.fn<() => void>();
    streams.push({ options, close, reconnect });
    return { close, reconnect };
  };
  return { streams, openStream };
}
