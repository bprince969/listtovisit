import type { Listing, Organization } from "@pt/db";
import { formatSpokenPriceRange } from "@pt/core";

type Portal = "ACRES99" | "MAGICBRICKS" | "HOUSING";

function reraLine(listing: Listing): string {
  // India's RERA rules require the registration number on advertisements where one exists.
  // Full disclosure requirements (project website link, etc.) still need legal review — see
  // docs/compliance.md.
  return listing.reraNumber ? `RERA No: ${listing.reraNumber}` : "RERA details available on request.";
}

function hashtagsFor(listing: Listing): string {
  const city = listing.city.replace(/\s+/g, "");
  const locality = listing.locality.replace(/\s+/g, "");
  return ["#RealEstate", `#${city}RealEstate`, `#${locality}`, "#PropertyForSale", "#DreamHome"].join(" ");
}

/** The social caption (post body text) — distinct from the on-image text layers. */
export function buildPostCaption(listing: Listing, org: Organization): string {
  const priceRange = formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise);
  const configs = listing.configurations.length ? listing.configurations.join(", ") : "Multiple configurations";
  const highlights = listing.highlights.slice(0, 4).map((h) => `✔ ${h}`).join("\n");

  return [
    `✨ ${listing.projectName} — ${listing.locality}, ${listing.city}`,
    `${configs} | Starting ${priceRange}`,
    highlights,
    org.tagline ?? "",
    `📞 ${org.agentDisplayName ?? org.name}${org.agentPhone ? ` · ${org.agentPhone}` : ""}`,
    reraLine(listing),
    hashtagsFor(listing)
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface PortalExportText {
  title: string;
  description: string;
}

// VERIFY: these are reasonable title-length conventions, not confirmed against each portal's
// current posting form — see docs/verify.md.
const TITLE_MAX_LENGTH: Record<Portal, number> = { ACRES99: 70, MAGICBRICKS: 90, HOUSING: 80 };

/** Copy-paste-ready text for portals with no public self-serve posting API for ordinary brokers
 * (99acres/MagicBricks/Housing.com) — see docs/decisions.md. Not published automatically. */
export function buildPortalExport(portal: Portal, listing: Listing, org: Organization): PortalExportText {
  const priceRange = formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise);
  const configs = listing.configurations.join(", ") || "Multiple configurations";
  const area =
    listing.carpetAreaMinSqft && listing.carpetAreaMaxSqft ? `${listing.carpetAreaMinSqft}-${listing.carpetAreaMaxSqft} sqft` : "On request";

  const title = `${configs} Flat for Sale in ${listing.locality}, ${listing.city} — ${listing.projectName}`.slice(0, TITLE_MAX_LENGTH[portal]);

  const description = [
    `${listing.projectName} in ${listing.locality}, ${listing.city} — ${configs} homes starting ${priceRange}.`,
    `Carpet area: ${area}.`,
    listing.highlights.length ? `Amenities: ${listing.highlights.join(", ")}.` : "",
    reraLine(listing),
    `Contact ${org.agentDisplayName ?? org.name}${org.agentPhone ? ` at ${org.agentPhone}` : ""} for a site visit.`
  ]
    .filter(Boolean)
    .join("\n\n");

  return { title, description };
}
