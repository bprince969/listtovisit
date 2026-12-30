/** All money in this system is integer paise (1 rupee = 100 paise). */
export type Paise = number;

export function rupeesToPaise(rupees: number): Paise {
  return Math.round(rupees * 100);
}

export function formatPaiseAsRupees(paise: Paise): string {
  const rupees = paise / 100;
  return `\u20b9${rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 850000000 paise -> "85 L"; 120000000000 paise -> "1.2 Cr" — for the agent's spoken price range. */
export function formatPaiseAsSpokenPrice(paise: Paise): string {
  const rupees = paise / 100;
  const CRORE = 1_00_00_000;
  const LAKH = 1_00_000;
  if (rupees >= CRORE) return `${trimTrailingZeros(rupees / CRORE)} Cr`;
  return `${trimTrailingZeros(rupees / LAKH)} L`;
}

export function formatSpokenPriceRange(minPaise: Paise, maxPaise: Paise): string {
  const min = formatPaiseAsSpokenPrice(minPaise);
  const max = formatPaiseAsSpokenPrice(maxPaise);
  return min === max ? min : `${min} to ${max}`;
}

function trimTrailingZeros(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/**
 * Parses a call-length value coming from the voice provider, in seconds,
 * "mm:ss", "h:mm:ss" or loose forms like "2m 5s" / "45s".
 */
export function parseCallLengthSeconds(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  if (typeof raw === "number") return Math.max(0, Math.floor(raw));

  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);

  const colonParts = trimmed.split(":");
  if (colonParts.length === 2 || colonParts.length === 3) {
    const nums = colonParts.map((p) => Number(p));
    if (nums.every((n) => Number.isFinite(n))) {
      if (nums.length === 2) {
        const [mm, ss] = nums as [number, number];
        return mm * 60 + ss;
      }
      const [hh, mm, ss] = nums as [number, number, number];
      return hh * 3600 + mm * 60 + ss;
    }
  }

  const loose = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/i.exec(trimmed);
  if (loose && (loose[1] || loose[2] || loose[3])) {
    const h = Number(loose[1] ?? 0);
    const m = Number(loose[2] ?? 0);
    const s = Number(loose[3] ?? 0);
    return h * 3600 + m * 60 + s;
  }

  return 0;
}

/**
 * Billing pulses: whole 60-second chunks, rounded up, except a 0-second call
 * which is free. A 1-second call still bills one full minute (telecom-style
 * ceiling billing), matching "charge = whole 60-second pulses x org price per minute".
 */
export function callPulses(durationSeconds: number): number {
  if (durationSeconds <= 0) return 0;
  return Math.ceil(durationSeconds / 60);
}

export function callChargePaise(durationSeconds: number, pricePaisePerMinute: Paise): Paise {
  return callPulses(durationSeconds) * pricePaisePerMinute;
}
