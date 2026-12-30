import sharp, { type OverlayOptions } from "sharp";
import { layoutSlide, SLIDE_FONT, type SlideLayout } from "@pt/core";
import type { ComposeSlideInput } from "./types.ts";

/**
 * Pure local compute (sharp, no external account/credentials) — unlike voice/WhatsApp/Meta/mail,
 * this has no "fake vs real" split: it behaves identically in DEMO_MODE and production, so it's a
 * plain function here rather than a Provider interface.
 */
export async function fetchBytes(url: string): Promise<Buffer> {
  if (url.startsWith("data:")) {
    const commaIdx = url.indexOf(",");
    const meta = url.slice(5, commaIdx);
    const data = url.slice(commaIdx + 1);
    return meta.includes("base64") ? Buffer.from(data, "base64") : Buffer.from(decodeURIComponent(data), "utf8");
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  return Buffer.from(await res.arrayBuffer());
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function toSvg(layout: SlideLayout, width: number, height: number): string {
  const panels = layout.panels.map((p) => `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.radius}" fill="${escapeXml(p.fill)}" fill-opacity="${p.opacity}" />`);
  const texts = layout.texts.map(
    (t) => `<text x="${t.x}" y="${t.y}" font-family="${SLIDE_FONT}" font-size="${t.size}" font-weight="700" fill="${escapeXml(t.color)}" text-anchor="${t.anchor}">${escapeXml(t.text)}</text>`
  );
  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${panels.join("")}${texts.join("")}</svg>`;
}

/** Renders one slide: base photo cropped to (width, height), with every layer burned in. The
 * same layoutSlide drives the browser's live preview (apps/web), so what the user edits is
 * what renders here. */
export async function composeSlideImage(input: ComposeSlideInput): Promise<Buffer> {
  const { width, height, layers } = input;
  const basePhoto = await fetchBytes(input.photoUrl);
  const base = sharp(basePhoto).resize(width, height, { fit: "cover", position: "attention" });

  const layout = layoutSlide(layers, width, height);
  const composites: OverlayOptions[] = [{ input: Buffer.from(toSvg(layout, width, height)) }];
  for (const logo of layout.logos) {
    try {
      const size = Math.max(16, Math.round(logo.size));
      const input = await sharp(await fetchBytes(logo.url)).resize(size, size, { fit: "contain", background: "#00000000" }).png().toBuffer();
      composites.push({ input, left: Math.round(logo.x), top: Math.round(logo.y) });
    } catch {
      // A broken/unreachable logo URL shouldn't fail the whole render — the text still renders.
    }
  }

  return base.composite(composites).jpeg({ quality: 90 }).toBuffer();
}
