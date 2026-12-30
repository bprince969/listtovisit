const FILLER_WORDS = new Set(["in", "at", "the", "of", "near", "on", "a", "an"]);

/** Lowercases, drops punctuation and joins "3 BHK" into "3bhk" so spoken and typed forms compare equal. */
export function normalizeListingText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/(\d+)\s*-?\s*bhk/g, "$1bhk ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

function significantWords(raw: string): string[] {
  return normalizeListingText(raw)
    .split(" ")
    .filter((word) => word && !FILLER_WORDS.has(word));
}

/** Finds the listing whose full project name appears in a buyer's free-text message. */
export function matchListingInText<T extends { projectName: string }>(text: string, listings: T[]): T | null {
  const messageWords = new Set(significantWords(text));
  const matches = listings
    .map((listing) => ({ listing, words: significantWords(listing.projectName) }))
    .filter(({ words }) => words.length > 0 && words.every((word) => messageWords.has(word)))
    .sort((a, b) => b.words.length - a.words.length);
  return matches[0]?.listing ?? null;
}

/** Resolves a project name spoken on a call, which may be partial ("Lakeview"). */
export function findListingByName<T extends { projectName: string }>(nameRaw: string, listings: T[]): T | null {
  const guess = normalizeListingText(nameRaw);
  if (!guess) return null;
  const guessWords = significantWords(nameRaw);
  return (
    matchListingInText(nameRaw, listings) ??
    listings.find((l) => normalizeListingText(l.projectName).includes(guess)) ??
    listings.find((l) => {
      const nameWords = new Set(significantWords(l.projectName));
      return guessWords.length > 0 && guessWords.every((word) => nameWords.has(word));
    }) ??
    null
  );
}
