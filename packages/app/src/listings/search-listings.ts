import type { Listing } from "@pt/db";
import { normalizeListingText } from "./match-listing.ts";

export interface ListingSearchCriteria {
  propertyType?: string | null;
  budget?: string | null;
  location?: string | null;
}

export type ListingSearchMatch = "EXACT" | "OVER_BUDGET" | "SAME_LOCATION" | "OTHER_LOCATION" | "NONE";

export interface ListingSearchResult {
  match: ListingSearchMatch;
  listings: Listing[];
}

const MAX_RESULTS = 3;
const LAKH = 1_00_000;
const CRORE = 1_00_00_000;

/** Upper end of a spoken budget in paise: "80 lakh", "80-90 L", "1.2 crore", "9000000". Null when unclear. */
export function parseMaxBudgetPaise(raw: string): number | null {
  const amounts = [...raw.toLowerCase().matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:(crores?|cr|karod|lakhs?|lacs?|lac|l)(?![a-z]))?/g)].map((m) => ({
    value: Number(m[1]!.replace(/,/g, "")),
    unit: m[2] ? (m[2].startsWith("c") || m[2] === "karod" ? CRORE : LAKH) : null
  }));

  let followingUnit: number | null = null;
  let max: number | null = null;
  for (const { value, unit } of amounts.reverse()) {
    // "80-90 lakh": the first number borrows the unit that follows it.
    followingUnit = unit ?? followingUnit;
    const rupees = value >= LAKH ? value : followingUnit ? value * followingUnit : null;
    if (rupees !== null) max = Math.max(max ?? 0, rupees);
  }
  return max === null ? null : Math.round(max * 100);
}

const PROPERTY_KINDS: Array<{ kind: string; words: string[] }> = [
  { kind: "VILLA", words: ["villa", "villas", "kothi", "bungalow", "house"] },
  { kind: "PLOT", words: ["plot", "plots", "land", "zameen"] },
  { kind: "COMMERCIAL", words: ["shop", "shops", "office", "offices", "commercial", "showroom"] },
  { kind: "FLAT", words: ["flat", "flats", "apartment", "apartments"] }
];

function propertyKind(text: string): string | null {
  const words = new Set(normalizeListingText(text).split(" "));
  return PROPERTY_KINDS.find((k) => k.words.some((word) => words.has(word)))?.kind ?? null;
}

function matchesType(listing: Listing, propertyType: string): boolean {
  const listingText = [listing.projectName, ...listing.configurations].join(" ");
  const wantedKind = propertyKind(propertyType);
  // Listings have no property-type field; anything not named as a villa, plot or shop is a flat.
  if (wantedKind && wantedKind !== (propertyKind(listingText) ?? "FLAT")) return false;

  if (!/bhk|bed/i.test(propertyType)) return true;
  const wantedBhk = propertyType.match(/\d+/g) ?? [];
  const listingWords = new Set(normalizeListingText(listingText).split(" "));
  return wantedBhk.length === 0 || wantedBhk.some((n) => listingWords.has(`${n}bhk`));
}

function matchesLocation(listing: Listing, location: string): boolean {
  const wanted = normalizeListingText(location);
  return [listing.locality, listing.city]
    .map(normalizeListingText)
    .some((place) => place !== "" && (wanted.includes(place) || place.includes(wanted)));
}

/** Finds listings for what the buyer asked for, falling back to the closest alternatives. */
export function searchListings(listings: Listing[], criteria: ListingSearchCriteria): ListingSearchResult {
  const type = criteria.propertyType?.trim();
  const location = criteria.location?.trim();
  const maxBudget = criteria.budget ? parseMaxBudgetPaise(criteria.budget) : null;

  const scored = [...listings]
    .sort((a, b) => a.priceMinPaise - b.priceMinPaise)
    .map((listing) => ({
      listing,
      type: !type || matchesType(listing, type),
      location: !location || matchesLocation(listing, location),
      budget: maxBudget === null || listing.priceMinPaise <= maxBudget
    }));

  const tiers: Array<[ListingSearchMatch, (s: (typeof scored)[number]) => boolean]> = [
    ["EXACT", (s) => s.type && s.location && s.budget],
    ["OVER_BUDGET", (s) => s.type && s.location],
    ["SAME_LOCATION", (s) => s.location],
    ["OTHER_LOCATION", (s) => s.type && s.budget]
  ];
  for (const [match, accepts] of tiers) {
    const found = scored.filter(accepts);
    if (found.length > 0) return { match, listings: found.slice(0, MAX_RESULTS).map((s) => s.listing) };
  }
  return { match: "NONE", listings: [] };
}
