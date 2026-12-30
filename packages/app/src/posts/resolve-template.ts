import type { Listing, Organization, PostCustomizationData } from "@pt/db";
import { formatSpokenPriceRange } from "@pt/core";
import type { ComposeTextLayer } from "@pt/integrations";
import type { PostTemplate, TemplateLayer } from "./templates.ts";

type DetailFieldKey = "price" | "configurations" | "carpetArea" | "rera" | "highlights";

const DETAIL_FIELD_LABELS: Record<DetailFieldKey, (listing: Listing) => string | null> = {
  price: (l) => formatSpokenPriceRange(l.priceMinPaise, l.priceMaxPaise),
  configurations: (l) => (l.configurations.length ? l.configurations.join(" / ") : null),
  carpetArea: (l) => (l.carpetAreaMinSqft && l.carpetAreaMaxSqft ? `${l.carpetAreaMinSqft}-${l.carpetAreaMaxSqft} sqft` : null),
  rera: (l) => (l.reraNumber ? `RERA: ${l.reraNumber}` : null),
  highlights: (l) => (l.highlights.length ? l.highlights.slice(0, 3).join(" • ") : null)
};

export const DETAIL_FIELD_OPTIONS = Object.keys(DETAIL_FIELD_LABELS) as DetailFieldKey[];

function fillPlaceholders(text: string, listing: Listing): string {
  return text
    .replace(/{{\s*projectName\s*}}/g, listing.projectName)
    .replace(/{{\s*city\s*}}/g, listing.city)
    .replace(/{{\s*locality\s*}}/g, listing.locality)
    .replace(/{{\s*priceRange\s*}}/g, formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise));
}

function resolveDetailsText(listing: Listing, customization: PostCustomizationData, override: string | undefined): string {
  if (override !== undefined) return override;
  // No fallback to a default set here: a new post is seeded with detailFields already populated
  // (see create-post.ts), so an empty array here means the user deliberately unchecked
  // everything — that should render nothing, not silently reappear.
  const fields = customization.detailFields as DetailFieldKey[];
  return fields
    .map((f) => DETAIL_FIELD_LABELS[f]?.(listing) ?? null)
    .filter((v): v is string => Boolean(v))
    .join("   |   ");
}

function resolveBrandingText(org: Organization, agentDisplayName: string, agentPhone: string, layer: TemplateLayer, override: string | undefined): string {
  if (override !== undefined) return override;
  return (layer.defaultText ?? "{{agentDisplayName}} · {{agentPhone}}")
    .replace(/{{\s*agentDisplayName\s*}}/g, agentDisplayName || org.name)
    .replace(/{{\s*agentPhone\s*}}/g, agentPhone)
    .replace(/^\s*·\s*|\s*·\s*$/g, "");
}

/**
 * Resolves a template + listing + org + the user's customization into concrete layers ready to
 * burn into a slide. Used by both the compose renderer and (mirrored in TS on the client) the
 * live browser preview, so edits are WYSIWYG.
 */
export function resolveTemplateLayers(
  template: PostTemplate,
  listing: Listing,
  org: Organization,
  customization: PostCustomizationData
): ComposeTextLayer[] {
  const branding = customization.brandingOverride ?? {};
  const logoUrl = branding.logoUrl ?? org.logoUrl ?? undefined;
  const agentDisplayName = branding.agentDisplayName ?? org.agentDisplayName ?? org.name;
  const agentPhone = branding.agentPhone ?? org.agentPhone ?? "";
  const brandColor = branding.brandColor ?? org.brandColor;
  const hiddenLayers = customization.hiddenLayers ?? [];

  return template.layers
    .filter((layer) => !hiddenLayers.includes(layer.role))
    .map((layer): ComposeTextLayer => {
      const override = customization.textOverrides[layer.role];

      let text: string;
      let background = layer.background;
      if (layer.kind === "details-block") {
        text = resolveDetailsText(listing, customization, override);
      } else if (layer.kind === "branding") {
        text = resolveBrandingText(org, agentDisplayName, agentPhone, layer, override);
      } else {
        text = fillPlaceholders(override ?? layer.defaultText ?? "", listing);
        // Branding tints the one element meant to carry it visually — the badge — rather than
        // every layer, so headline/subheadline keep each template's own legible palette.
        if (layer.kind === "badge" && brandColor) background = brandColor;
      }

      return {
        kind: layer.kind,
        text,
        x: layer.x,
        y: layer.y,
        w: layer.w,
        h: layer.h,
        fontSize: layer.fontSize,
        color: layer.color,
        background,
        align: layer.align,
        logoUrl: layer.kind === "branding" ? logoUrl : undefined
      };
    });
}
