export type PhoneNormalizeResult =
  | { ok: true; e164: string }
  | { ok: false; reason: "EMPTY" | "BAD_LENGTH" | "BAD_PREFIX" | "REPEATED_DIGITS" };

/**
 * Normalises a loosely-formatted Indian mobile number to strict E.164 (+91XXXXXXXXXX).
 * Accepts +91 / 91 / 0 country or trunk prefixes, and spaces/dashes/parens as separators.
 */
export function normalizeIndianMobile(raw: string | null | undefined): PhoneNormalizeResult {
  if (!raw || !raw.trim()) return { ok: false, reason: "EMPTY" };

  const cleaned = raw.replace(/[\s\-().]/g, "");
  let digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;

  if (!/^\d+$/.test(digits)) return { ok: false, reason: "BAD_PREFIX" };

  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith("091")) {
    digits = digits.slice(3);
  }

  if (digits.length !== 10) return { ok: false, reason: "BAD_LENGTH" };
  if (!/^[6-9]/.test(digits)) return { ok: false, reason: "BAD_PREFIX" };
  if (/^(\d)\1{9}$/.test(digits)) return { ok: false, reason: "REPEATED_DIGITS" };

  return { ok: true, e164: `+91${digits}` };
}

export function isValidIndianMobile(raw: string | null | undefined): boolean {
  return normalizeIndianMobile(raw).ok;
}
