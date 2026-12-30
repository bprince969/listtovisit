import { describe, expect, it } from "vitest";
import { callChargePaise, callPulses, formatSpokenPriceRange, parseCallLengthSeconds } from "./money.ts";

describe("parseCallLengthSeconds", () => {
  it("parses a plain integer", () => {
    expect(parseCallLengthSeconds("125")).toBe(125);
    expect(parseCallLengthSeconds(125)).toBe(125);
  });

  it("parses mm:ss", () => {
    expect(parseCallLengthSeconds("2:05")).toBe(125);
  });

  it("parses h:mm:ss", () => {
    expect(parseCallLengthSeconds("1:02:05")).toBe(3725);
  });

  it("parses loose '2m 5s' form", () => {
    expect(parseCallLengthSeconds("2m 5s")).toBe(125);
    expect(parseCallLengthSeconds("45s")).toBe(45);
  });

  it("returns 0 for empty/garbage", () => {
    expect(parseCallLengthSeconds(null)).toBe(0);
    expect(parseCallLengthSeconds(undefined)).toBe(0);
    expect(parseCallLengthSeconds("")).toBe(0);
    expect(parseCallLengthSeconds("garbage")).toBe(0);
  });
});

describe("callPulses / callChargePaise", () => {
  it("is free for 0 seconds", () => {
    expect(callPulses(0)).toBe(0);
    expect(callChargePaise(0, 600)).toBe(0);
  });

  it("rounds up to the next whole minute", () => {
    expect(callPulses(1)).toBe(1);
    expect(callPulses(59)).toBe(1);
    expect(callPulses(60)).toBe(1);
    expect(callPulses(61)).toBe(2);
    expect(callPulses(125)).toBe(3);
  });

  it("charges pulses x price per minute", () => {
    expect(callChargePaise(125, 600)).toBe(3 * 600);
  });
});

describe("formatSpokenPriceRange", () => {
  it("formats lakhs and crores for the agent's spoken price range", () => {
    // 85 L rupees = 8,500,000 rupees = 850,000,000 paise. 1.2 Cr rupees = 12,000,000 rupees = 1,200,000,000 paise.
    expect(formatSpokenPriceRange(850_000_000, 1_200_000_000)).toBe("85 L to 1.2 Cr");
    // 45 L / 60 L rupees = 4,500,000 / 6,000,000 rupees = 450,000,000 / 600,000,000 paise.
    expect(formatSpokenPriceRange(450_000_000, 600_000_000)).toBe("45 L to 60 L");
    expect(formatSpokenPriceRange(450_000_000, 450_000_000)).toBe("45 L");
  });
});
