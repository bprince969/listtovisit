import { describe, expect, it } from "vitest";
import { isValidSeatCount, planPricePaise, prorateUpgrade } from "./billing.ts";

describe("plan prices", () => {
  it("is 4,999 for one user plus 1,999 for each extra, and 14,999 for five plus 1,000 for each extra", () => {
    expect(planPricePaise("SOLO", 1)).toBe(4_999_00);
    expect(planPricePaise("SOLO", 4)).toBe(10_996_00);
    expect(planPricePaise("AGENCY", 5)).toBe(14_999_00);
    expect(planPricePaise("AGENCY", 6)).toBe(15_999_00);
  });
  it("limits users by plan", () => {
    expect(isValidSeatCount("SOLO", 4)).toBe(true);
    expect(isValidSeatCount("SOLO", 5)).toBe(false);
    expect(isValidSeatCount("AGENCY", 4)).toBe(false);
    expect(isValidSeatCount("AGENCY", 5.5)).toBe(false);
    expect(isValidSeatCount("AGENCY", 5)).toBe(true);
  });
  it("charges an upgrade only for the days left", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const solo = { amountPaise: 4_999_00, minutes: 225 };
    const agency = { amountPaise: 16_999_00, minutes: 675 };
    expect(prorateUpgrade(solo, agency, now, new Date("2026-01-16T00:00:00Z"))).toEqual({ upfrontPaise: 6_000_00, bonusMinutes: 225 });
    expect(prorateUpgrade(agency, solo, now, new Date("2026-01-16T00:00:00Z"))).toEqual({ upfrontPaise: 0, bonusMinutes: 0 });
  });
});
