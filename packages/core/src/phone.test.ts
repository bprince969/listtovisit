import { describe, expect, it } from "vitest";
import { normalizeIndianMobile } from "./phone.ts";

describe("normalizeIndianMobile", () => {
  it("accepts a bare 10-digit number", () => {
    expect(normalizeIndianMobile("9876543210")).toEqual({ ok: true, e164: "+919876543210" });
  });

  it("accepts +91 prefix with spaces and dashes", () => {
    expect(normalizeIndianMobile("+91 98765-43210")).toEqual({ ok: true, e164: "+919876543210" });
  });

  it("accepts bare 91 prefix", () => {
    expect(normalizeIndianMobile("919876543210")).toEqual({ ok: true, e164: "+919876543210" });
  });

  it("accepts leading 0 trunk prefix", () => {
    expect(normalizeIndianMobile("09876543210")).toEqual({ ok: true, e164: "+919876543210" });
  });

  it("rejects numbers not starting with 6-9", () => {
    expect(normalizeIndianMobile("5876543210")).toEqual({ ok: false, reason: "BAD_PREFIX" });
  });

  it("rejects repeated-digit numbers", () => {
    expect(normalizeIndianMobile("9999999999")).toEqual({ ok: false, reason: "REPEATED_DIGITS" });
  });

  it("rejects wrong length", () => {
    expect(normalizeIndianMobile("98765")).toEqual({ ok: false, reason: "BAD_LENGTH" });
  });

  it("rejects empty / null / undefined", () => {
    expect(normalizeIndianMobile("")).toEqual({ ok: false, reason: "EMPTY" });
    expect(normalizeIndianMobile(null)).toEqual({ ok: false, reason: "EMPTY" });
    expect(normalizeIndianMobile(undefined)).toEqual({ ok: false, reason: "EMPTY" });
  });

  it("rejects non-numeric garbage", () => {
    expect(normalizeIndianMobile("not-a-phone")).toEqual({ ok: false, reason: "BAD_PREFIX" });
  });
});
