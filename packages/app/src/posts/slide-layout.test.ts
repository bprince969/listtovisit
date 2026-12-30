import { describe, expect, it } from "vitest";
import type { Listing, Organization } from "@pt/db";
import { layoutSlide } from "@pt/core";
import { resolveTemplateLayers } from "./resolve-template.ts";
import { POST_TEMPLATES } from "./templates.ts";

const listings = {
  short: { projectName: "Lakeview", city: "Pune", locality: "Baner", configurations: ["2 BHK"], highlights: [] },
  long: {
    projectName: "Shree Siddhivinayak Emerald Heights Phase II Premium",
    city: "Pimpri-Chinchwad",
    locality: "Rajiv Gandhi Infotech Park, Hinjewadi",
    configurations: ["2 BHK", "3 BHK", "4 BHK"],
    carpetAreaMinSqft: 850,
    carpetAreaMaxSqft: 2140,
    reraNumber: "P52100012345",
    highlights: ["Olympic size pool", "Five minutes from the metro", "Two covered parking spaces"]
  },
  oneWord: { projectName: "W".repeat(80), city: "Pune", locality: "Baner", configurations: [], highlights: [] }
};
const org = { name: "Verma Homes", brandColor: "#fde047", agentDisplayName: null, agentPhone: null, logoUrl: "https://x.test/logo.png" } as Organization;
const sizes = [1080, 1350, 1920];

describe("text on generated photos and video", () => {
  it.each(POST_TEMPLATES.flatMap((t) => Object.keys(listings).map((l) => [t.id, l as keyof typeof listings] as const)))("%s fits with a %s name", (id, name) => {
    const template = POST_TEMPLATES.find((t) => t.id === id)!;
    const listing = { priceMinPaise: 850000000, priceMaxPaise: 1200000000, ...listings[name] } as unknown as Listing;
    const layers = resolveTemplateLayers(template, listing, org, { textOverrides: {}, detailFields: ["price", "configurations", "carpetArea", "rera", "highlights"], slideOrder: [] });
    for (const height of sizes) {
      const { panels, texts, logos } = layoutSlide(layers, 1080, height);
      expect(logos).toHaveLength(1);
      for (const p of panels) {
        expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= 1080.01 && p.y + p.h <= height + 0.01).toBe(true);
        for (const q of panels) expect(p === q || p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y).toBe(true);
      }
      for (const t of texts) {
        expect(t.size).toBeGreaterThanOrEqual(16);
        expect(panels.some((p) => t.x >= p.x && t.x <= p.x + p.w && t.y - t.size * 0.75 >= p.y && t.y + t.size * 0.2 <= p.y + p.h)).toBe(true);
      }
    }
  });

  it("leaves out empty text and a dangling separator", () => {
    const layers = resolveTemplateLayers(POST_TEMPLATES[0]!, { ...listings.short, priceMinPaise: 1, priceMaxPaise: 1 } as unknown as Listing, org, { textOverrides: { headline: " " }, detailFields: [], slideOrder: [] });
    expect(layoutSlide(layers, 1080, 1080).texts.map((t) => t.text)).toEqual(["Baner, Pune", "Verma Homes", "NEW LAUNCH"]);
  });
});
