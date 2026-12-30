import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, randomToken, signPayload, verifySignature } from "./crypto.ts";

const KEY = randomBytes(32).toString("base64");

describe("encryptSecret / decryptSecret", () => {
  it("round-trips a secret", () => {
    const encrypted = encryptSecret("super-secret-token", KEY);
    expect(encrypted).not.toContain("super-secret-token");
    expect(decryptSecret(encrypted, KEY)).toBe("super-secret-token");
  });

  it("produces different ciphertext each time (random IV)", () => {
    const a = encryptSecret("same-plaintext", KEY);
    const b = encryptSecret("same-plaintext", KEY);
    expect(a).not.toBe(b);
  });

  it("fails to decrypt with the wrong key", () => {
    const encrypted = encryptSecret("secret", KEY);
    const wrongKey = randomBytes(32).toString("base64");
    expect(() => decryptSecret(encrypted, wrongKey)).toThrow();
  });
});

describe("signPayload / verifySignature", () => {
  it("verifies a correctly signed payload", () => {
    const sig = signPayload("hello world", "my-secret");
    expect(verifySignature("hello world", sig, "my-secret")).toBe(true);
  });

  it("rejects a tampered payload", () => {
    const sig = signPayload("hello world", "my-secret");
    expect(verifySignature("hello world!", sig, "my-secret")).toBe(false);
  });
});

describe("randomToken", () => {
  it("generates unique tokens", () => {
    expect(randomToken()).not.toBe(randomToken());
  });
});
