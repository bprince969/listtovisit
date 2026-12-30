import { ApiError } from "./api.ts";

export interface Listing {
  id: string;
  slug: string;
  projectName: string;
  city: string;
  locality: string;
  address: string;
  configurations: string[];
  priceMinPaise: number;
  priceMaxPaise: number;
  carpetAreaMinSqft: number | null;
  carpetAreaMaxSqft: number | null;
  reraNumber: string | null;
  highlights: string[];
  brochureUrl: string | null;
  tourUrl: string | null;
  photoUrls: string[];
  photoKeys: string[];
  publicUrl: string;
  active: boolean;
  soldAt: string | null;
}

export interface ListingRow extends Listing {
  visitors: number;
  enquiries: number;
}

export const MIN_POST_PHOTOS = 4;
export const MAX_PHOTOS = 10;

function priceParts(paise: number): [number, string] {
  const rupees = paise / 100;
  return rupees >= 1_00_00_000 ? [Number((rupees / 1_00_00_000).toFixed(2)), "Cr"] : [Number((rupees / 1_00_000).toFixed(2)), "L"];
}

export function formatPriceRange(minPaise: number, maxPaise: number): string {
  const [min, minUnit] = priceParts(minPaise);
  const [max, maxUnit] = priceParts(maxPaise);
  if (min === max && minUnit === maxUnit) return `₹${min} ${minUnit}`;
  return minUnit === maxUnit ? `₹${min} – ${max} ${maxUnit}` : `₹${min} ${minUnit} – ₹${max} ${maxUnit}`;
}

/** The agent's own visits shouldn't be counted as a buyer's. */
export const previewUrl = (listing: Pick<Listing, "publicUrl">) => `${listing.publicUrl}?preview=1`;

export const whatsappShareUrl = (listing: Pick<Listing, "publicUrl" | "projectName">) =>
  `https://wa.me/?text=${encodeURIComponent(`${listing.projectName}: ${listing.publicUrl}?utm_source=whatsapp`)}`;

export async function uploadListingPhoto(orgId: string, listingId: string, file: File): Promise<Listing> {
  const form = new FormData();
  form.append("file", file);
  // Not apiFetch: the browser has to set the multipart content type itself.
  const response = await fetch(`/api/orgs/${orgId}/listings/${listingId}/photos`, { method: "POST", body: form, credentials: "include" });
  const body = (await response.json().catch(() => ({}))) as { listing?: Listing; error?: string };
  if (!response.ok || !body.listing) throw new ApiError(body.error ?? "Could not upload the photo", response.status);
  return body.listing;
}
