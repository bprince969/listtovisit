import { describe, expect, it } from "vitest";
import { formatHHMMSpoken, formatIstSpoken, formatSpokenTimeRange, isWithinIstWindow, istDateTime, nextWindowOpen } from "./ist-time.ts";

describe("IST time helpers", () => {
  it("builds a UTC instant from IST wall-clock parts", () => {
    // 2026-12-26 11:00 IST == 2026-12-26 05:30 UTC
    const d = istDateTime(2026, 11, 26, 11, 0);
    expect(d.toISOString()).toBe("2026-12-26T05:30:00.000Z");
  });

  it("checks whether a UTC instant falls within a daily IST window", () => {
    const insideWindow = istDateTime(2026, 11, 26, 10, 0); // 10:00 IST
    const outsideWindow = istDateTime(2026, 11, 26, 22, 0); // 22:00 IST
    expect(isWithinIstWindow(insideWindow, "09:00", "21:00")).toBe(true);
    expect(isWithinIstWindow(outsideWindow, "09:00", "21:00")).toBe(false);
  });

  it("returns `now` unchanged if already inside the window", () => {
    const now = istDateTime(2026, 11, 26, 10, 0);
    const result = nextWindowOpen(now, "09:00", "21:00");
    expect(result.getTime()).toBe(now.getTime());
  });

  it("rolls forward to the next day's window open when called after hours", () => {
    const lateNight = istDateTime(2026, 11, 26, 23, 30); // 23:30 IST
    const result = nextWindowOpen(lateNight, "09:00", "21:00");
    expect(result.getTime()).toBe(istDateTime(2026, 11, 27, 9, 0).getTime());
  });

  it("rolls forward to today's window open when called before hours", () => {
    const earlyMorning = istDateTime(2026, 11, 26, 6, 0); // 06:00 IST
    const result = nextWindowOpen(earlyMorning, "09:00", "21:00");
    expect(result.getTime()).toBe(istDateTime(2026, 11, 26, 9, 0).getTime());
  });

  it("formats a spoken IST date/time", () => {
    const d = istDateTime(2026, 11, 26, 11, 0); // Saturday
    expect(formatIstSpoken(d)).toBe("Saturday, 26 Dec, 11:00 AM");
  });

  it("formats HH:MM as a spoken hour for the agent's visit-hours variable", () => {
    expect(formatHHMMSpoken("09:00")).toBe("9 AM");
    expect(formatHHMMSpoken("19:00")).toBe("7 PM");
    expect(formatHHMMSpoken("13:30")).toBe("1:30 PM");
    expect(formatHHMMSpoken("00:00")).toBe("12 AM");
    expect(formatSpokenTimeRange("09:00", "19:00")).toBe("9 AM to 7 PM");
  });
});
