import { formatSpokenPriceRange, formatSpokenTimeRange } from "@pt/core";
import type { Lead, Listing, Organization } from "@pt/db";
import type { OutboundCallVariables } from "@pt/integrations";

export function buildOutboundCallVariables(
  org: Organization,
  listing: Listing | null,
  lead: Pick<Lead, "id" | "name"> & Partial<Pick<Lead, "followUpPlan" | "qualification">>
): OutboundCallVariables {
  const now = new Date();
  const today = `${now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long" })}, ${now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}`;
  const visitHours = formatSpokenTimeRange(org.visitWindowStart, org.visitWindowEnd);
  const firstName = (lead.name ?? "").trim().split(/\s+/)[0] || "there";

  const previousCall = lead.followUpPlan ? lead.qualification?.callSummary || "We have spoken to them before, but have no notes." : "";

  if (!listing) {
    return {
      lead_id: lead.id,
      call_ref: "",
      lead_name: firstName,
      org_name: org.name,
      agent_name: org.agentPersonaName,
      project_name: "",
      locality: "",
      city: "",
      configurations: "",
      price_range: "",
      price_min: "",
      carpet_area: "",
      rera_number: "",
      highlights: "",
      visit_hours: visitHours,
      has_listing: "false",
      property_details: "",
      today,
      previous_call: previousCall
    };
  }

  const carpetArea =
    listing.carpetAreaMinSqft && listing.carpetAreaMaxSqft
      ? `${listing.carpetAreaMinSqft}-${listing.carpetAreaMaxSqft} sqft`
      : "";
  const priceRange = formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise);
  const propertyDetails = [
    `Location: ${listing.locality}, ${listing.city}`,
    `Price: ${priceRange}`,
    listing.configurations.length > 0 && `Configurations: ${listing.configurations.join(", ")}`,
    carpetArea && `Carpet area: ${carpetArea}`,
    listing.highlights.length > 0 && `Highlights: ${listing.highlights.join(", ")}`,
    listing.reraNumber && `RERA number: ${listing.reraNumber}`,
    `Visit timings: ${visitHours}`
  ]
    .filter(Boolean)
    .join(". ");

  return {
    lead_id: lead.id,
    call_ref: "",
    lead_name: firstName,
    org_name: org.name,
    agent_name: org.agentPersonaName,
    project_name: listing.projectName,
    locality: listing.locality,
    city: listing.city,
    configurations: listing.configurations.join("/"),
    price_range: priceRange,
    price_min: formatSpokenPriceRange(listing.priceMinPaise, listing.priceMinPaise).split(" to ")[0] ?? "",
    carpet_area: carpetArea,
    rera_number: listing.reraNumber ?? "",
    highlights: listing.highlights.join(", "),
    visit_hours: visitHours,
    has_listing: "true",
    property_details: propertyDetails,
    today,
    previous_call: previousCall
  };
}
