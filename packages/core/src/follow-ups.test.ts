import { describe, expect, it } from "vitest";
import { followUpStepAt, parseOptOut } from "./follow-ups.ts";

describe("follow-up plans", () => {
  it("ends after the last step", () => {
    const from = new Date("2026-01-01T05:00:00Z");
    expect(followUpStepAt("INTERESTED", 0, from)).toEqual(new Date("2026-01-02T05:00:00Z"));
    expect(followUpStepAt("INTERESTED", 3, from)).toBeNull();
    expect(followUpStepAt("CALLBACK", 2, from)).toBeNull();
  });
});

describe("parseOptOut", () => {
  it.each(["STOP", "stop.", "Unsubscribe", "Don't call me again", "please do not message", "dont call"])("stops all contact for %s", (t) => expect(parseOptOut(t)).toBe("STOP"));
  it.each(["Not interested", "no, I'm not interested", "I am not interested anymore, thanks"])("ends follow-ups for %s", (t) => expect(parseOptOut(t)).toBe("NOT_INTERESTED"));
  it.each(["don't call now, call at 5", "which bus stop is near?", "not interested in 2 BHK, show 3 BHK", "ok", "", undefined])("ignores %s", (t) => expect(parseOptOut(t)).toBeNull());
});
