/**
 * The 10 ready-made templates. Each is a layer spec in normalized (0..1, top-left anchored)
 * coordinates — the same spec drives the browser's live preview (apps/web), the sharp-based
 * still renderer, and the ffmpeg slideshow renderer (packages/integrations), so what the user
 * edits is what renders. See docs/decisions.md for why there's no DB table for templates: they
 * are a fixed, versioned catalog (10 of them), not user-authored content.
 */
export interface TemplateLayer {
  /** Matches a key in PostCustomizationData.textOverrides. */
  role: string;
  kind: "text" | "details-block" | "branding" | "badge";
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  color: string;
  background?: string;
  align: "left" | "center" | "right";
  /** May contain {{projectName}}, {{city}}, {{locality}}, {{priceRange}} placeholders. Omitted
   * for "details-block" — that content is computed from the customization's detailFields. */
  defaultText?: string;
}

export interface PostTemplate {
  id: string;
  name: string;
  description: string;
  /** Static per-template palette (distinct from org branding, which only tints the badge —
   * see resolve-template.ts). */
  accentColor: string;
  overlayColor: string;
  badgeColor: string;
  slideDurationSeconds: number;
  layers: TemplateLayer[];
}

function bottomOverlayLayers(opts: {
  badgeText: string;
  overlayColor: string;
  accentColor: string;
  badgeColor: string;
}): TemplateLayer[] {
  return [
    {
      role: "badge",
      kind: "badge",
      x: 0.05,
      y: 0.04,
      w: 0.4,
      h: 0.06,
      fontSize: 22,
      color: "#ffffff",
      background: opts.badgeColor,
      align: "center",
      defaultText: opts.badgeText
    },
    {
      role: "headline",
      kind: "text",
      x: 0.05,
      y: 0.58,
      w: 0.9,
      h: 0.11,
      fontSize: 42,
      color: "#ffffff",
      background: opts.overlayColor,
      align: "left",
      defaultText: "{{projectName}}"
    },
    {
      role: "subheadline",
      kind: "text",
      x: 0.05,
      y: 0.7,
      w: 0.9,
      h: 0.08,
      fontSize: 24,
      color: opts.accentColor,
      background: opts.overlayColor,
      align: "left",
      defaultText: "{{locality}}, {{city}}"
    },
    {
      role: "details",
      kind: "details-block",
      x: 0.05,
      y: 0.79,
      w: 0.9,
      h: 0.12,
      fontSize: 20,
      color: "#ffffff",
      background: opts.overlayColor,
      align: "left"
    },
    {
      role: "branding",
      kind: "branding",
      x: 0.05,
      y: 0.92,
      w: 0.9,
      h: 0.06,
      fontSize: 18,
      color: "#e5e7eb",
      align: "left",
      defaultText: "{{agentDisplayName}} · {{agentPhone}}"
    }
  ];
}

function topBannerLayers(opts: {
  badgeText: string;
  overlayColor: string;
  accentColor: string;
  badgeColor: string;
}): TemplateLayer[] {
  return [
    {
      role: "headline",
      kind: "text",
      x: 0,
      y: 0,
      w: 1,
      h: 0.14,
      fontSize: 42,
      color: "#ffffff",
      background: opts.overlayColor,
      align: "center",
      defaultText: "{{projectName}}"
    },
    {
      role: "subheadline",
      kind: "text",
      x: 0,
      y: 0.14,
      w: 1,
      h: 0.08,
      fontSize: 24,
      color: opts.accentColor,
      background: opts.overlayColor,
      align: "center",
      defaultText: "{{locality}}, {{city}}"
    },
    {
      role: "badge",
      kind: "badge",
      x: 0.62,
      y: 0.05,
      w: 0.33,
      h: 0.06,
      fontSize: 18,
      color: "#ffffff",
      background: opts.badgeColor,
      align: "center",
      defaultText: opts.badgeText
    },
    {
      role: "details",
      kind: "details-block",
      x: 0.05,
      y: 0.84,
      w: 0.9,
      h: 0.12,
      fontSize: 20,
      color: "#ffffff",
      background: opts.overlayColor,
      align: "center"
    },
    {
      role: "branding",
      kind: "branding",
      x: 0.05,
      y: 0.76,
      w: 0.9,
      h: 0.06,
      fontSize: 16,
      color: "#e5e7eb",
      background: opts.overlayColor,
      align: "left",
      defaultText: "{{agentDisplayName}} · {{agentPhone}}"
    }
  ];
}

function splitCardLayers(opts: {
  badgeText: string;
  overlayColor: string;
  accentColor: string;
  badgeColor: string;
}): TemplateLayer[] {
  return [
    {
      role: "badge",
      kind: "badge",
      x: 0.05,
      y: 0.05,
      w: 0.42,
      h: 0.07,
      fontSize: 20,
      color: "#ffffff",
      background: opts.badgeColor,
      align: "center",
      defaultText: opts.badgeText
    },
    {
      role: "headline",
      kind: "text",
      x: 0.05,
      y: 0.36,
      w: 0.9,
      h: 0.13,
      fontSize: 40,
      color: "#ffffff",
      background: opts.overlayColor,
      align: "center",
      defaultText: "{{projectName}}"
    },
    {
      role: "subheadline",
      kind: "text",
      x: 0.05,
      y: 0.51,
      w: 0.9,
      h: 0.08,
      fontSize: 22,
      color: opts.accentColor,
      background: opts.overlayColor,
      align: "center",
      defaultText: "{{locality}}, {{city}}"
    },
    {
      role: "details",
      kind: "details-block",
      x: 0.05,
      y: 0.81,
      w: 0.9,
      h: 0.13,
      fontSize: 20,
      color: "#ffffff",
      background: opts.overlayColor,
      align: "center"
    },
    {
      role: "branding",
      kind: "branding",
      x: 0.05,
      y: 0.95,
      w: 0.9,
      h: 0.04,
      fontSize: 16,
      color: "#e5e7eb",
      align: "center",
      defaultText: "{{agentDisplayName}} · {{agentPhone}}"
    }
  ];
}

export const POST_TEMPLATES: PostTemplate[] = [
  {
    id: "luxury-launch",
    name: "Luxury Launch",
    description: "Dark and gold, with a bold price. For premium launches.",
    accentColor: "#d4af37",
    overlayColor: "#111827",
    badgeColor: "#111827",
    slideDurationSeconds: 3,
    layers: bottomOverlayLayers({ badgeText: "NEW LAUNCH", overlayColor: "#111827", accentColor: "#d4af37", badgeColor: "#111827" })
  },
  {
    id: "modern-minimal",
    name: "Modern Minimal",
    description: "A clean white banner with thin, simple text.",
    accentColor: "#374151",
    overlayColor: "#ffffff",
    badgeColor: "#111827",
    slideDurationSeconds: 3,
    // The base topBannerLayers() palette assumes a dark, translucent overlayColor (white text on
    // it reads fine). This template uses a solid white band instead, so every layer that would
    // otherwise render light-on-light needs its text color darkened explicitly.
    layers: topBannerLayers({ badgeText: "FOR SALE", overlayColor: "#ffffff", accentColor: "#374151", badgeColor: "#111827" }).map((layer) => {
      if (layer.role === "headline") return { ...layer, color: "#111827" };
      if (layer.role === "details" || layer.role === "branding") return { ...layer, color: "#374151" };
      return layer;
    })
  },
  {
    id: "investor-pitch",
    name: "Investor Pitch",
    description: "Price and key facts first. For investors.",
    accentColor: "#22c55e",
    overlayColor: "#0f172a",
    badgeColor: "#15803d",
    slideDurationSeconds: 3.5,
    layers: splitCardLayers({ badgeText: "HIGH ROI", overlayColor: "#0f172a", accentColor: "#22c55e", badgeColor: "#15803d" })
  },
  {
    id: "family-home",
    name: "Family Home",
    description: "Warm, cosy colours. For families.",
    accentColor: "#f59e0b",
    overlayColor: "#7c2d12",
    badgeColor: "#b45309",
    slideDurationSeconds: 3,
    layers: bottomOverlayLayers({ badgeText: "FAMILY HOME", overlayColor: "#7c2d12", accentColor: "#f59e0b", badgeColor: "#b45309" })
  },
  {
    id: "price-drop",
    name: "Price Drop / Offer",
    description: "Bright red. For a limited-time offer.",
    accentColor: "#fca5a5",
    overlayColor: "#7f1d1d",
    badgeColor: "#dc2626",
    slideDurationSeconds: 2.5,
    layers: topBannerLayers({ badgeText: "PRICE DROP", overlayColor: "#7f1d1d", accentColor: "#fca5a5", badgeColor: "#dc2626" })
  },
  {
    id: "new-launch",
    name: "New Launch / Coming Soon",
    description: "For projects that are new or still being built.",
    accentColor: "#fb923c",
    overlayColor: "#1f2937",
    badgeColor: "#ea580c",
    slideDurationSeconds: 3,
    layers: bottomOverlayLayers({ badgeText: "COMING SOON", overlayColor: "#1f2937", accentColor: "#fb923c", badgeColor: "#ea580c" })
  },
  {
    id: "ready-to-move",
    name: "Ready to Move",
    description: "For homes people can move into now.",
    accentColor: "#4ade80",
    overlayColor: "#052e16",
    badgeColor: "#16a34a",
    slideDurationSeconds: 3,
    layers: splitCardLayers({ badgeText: "READY TO MOVE", overlayColor: "#052e16", accentColor: "#4ade80", badgeColor: "#16a34a" })
  },
  {
    id: "open-house",
    name: "Open House / Site Visit",
    description: "Invites people to come and see the property.",
    accentColor: "#93c5fd",
    overlayColor: "#1e3a8a",
    badgeColor: "#2563eb",
    slideDurationSeconds: 3,
    layers: topBannerLayers({ badgeText: "OPEN HOUSE", overlayColor: "#1e3a8a", accentColor: "#93c5fd", badgeColor: "#2563eb" })
  },
  {
    id: "specs-grid",
    name: "Specs Grid",
    description: "Shows home sizes and carpet area clearly.",
    accentColor: "#c4b5fd",
    overlayColor: "#312e81",
    badgeColor: "#6d28d9",
    slideDurationSeconds: 3.5,
    layers: splitCardLayers({ badgeText: "SPECIFICATIONS", overlayColor: "#312e81", accentColor: "#c4b5fd", badgeColor: "#6d28d9" })
  },
  {
    id: "trust-credentials",
    name: "Trust & Credentials",
    description: "Your RERA number and business name stand out.",
    accentColor: "#5eead4",
    overlayColor: "#134e4a",
    badgeColor: "#0f766e",
    slideDurationSeconds: 3,
    layers: bottomOverlayLayers({ badgeText: "RERA REGISTERED", overlayColor: "#134e4a", accentColor: "#5eead4", badgeColor: "#0f766e" })
  }
];

export function getTemplate(id: string): PostTemplate | undefined {
  return POST_TEMPLATES.find((t) => t.id === id);
}
