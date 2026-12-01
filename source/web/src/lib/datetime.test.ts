import { describe, expect, it } from "vitest";
import { clockTime, localDate } from "./datetime";

describe("localDate", () => {
  it("formats local calendar dates as ISO YYYY-MM-DD", () => {
    expect(localDate(new Date(2026, 0, 5, 14, 5, 9))).toBe("2026-01-05");
    expect(localDate(new Date(2026, 11, 31, 23, 59, 59))).toBe("2026-12-31");
  });
});

describe("clockTime", () => {
  it("formats clock times using Intl.DateTimeFormat for a 24-hour locale", () => {
    expect(clockTime(new Date(2026, 0, 5, 14, 5, 9), "en-GB")).toBe("14:05:09");
    expect(clockTime(new Date(2026, 0, 5, 0, 5, 9), "en-GB")).toBe("00:05:09");
  });

  it("respects locale hour cycle and day period via Intl.DateTimeFormat", () => {
    expect(clockTime(new Date(2026, 0, 5, 14, 5, 9), "en-US")).toBe("02:05:09 PM");
  });

  it("formats using the default runtime locale when none is specified", () => {
    const sample = new Date(2026, 0, 5, 14, 5, 9);
    const formatted = clockTime(sample);
    expect(formatted).toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});
