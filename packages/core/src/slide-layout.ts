/**
 * Where text goes on a generated photo or video frame. Used by the renderer (@pt/integrations) and
 * the post editor's preview (apps/web), so they match. No imports, so it is safe in the browser.
 */
export interface SlideLayer {
  kind: "text" | "details-block" | "badge" | "branding";
  text: string;
  /** Position and size as fractions of the frame. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Relative importance; the size drawn is the largest that fits, up to a limit based on this. */
  fontSize: number;
  color: string;
  background?: string;
  align: "left" | "center" | "right";
  logoUrl?: string;
}

export interface SlideLayout {
  panels: { x: number; y: number; w: number; h: number; radius: number; fill: string; opacity: number }[];
  texts: { x: number; y: number; size: number; anchor: "start" | "middle" | "end"; color: string; text: string }[];
  logos: { x: number; y: number; size: number; url: string }[];
}

export const SLIDE_FONT = "Arial, Helvetica, sans-serif";
const LINE_HEIGHT = 1.2;
const MAX_SCALE = 2;
/** Layers this close together (as a fraction of the height) share a panel. */
const SAME_PANEL_GAP = 0.12;

/** Rough width of bold Arial, in ems. Slightly generous, so text never touches the edge. */
function textWidth(text: string): number {
  let ems = 0;
  for (const c of text) {
    if (/\p{M}/u.test(c)) continue;
    ems += /[ijlI.,:;|!'()·•\- ]/.test(c) ? 0.35 : /[mwMW@%]/.test(c) ? 0.92 : /[A-Z&]/.test(c) ? 0.73 : /[\x21-\x7e]/.test(c) ? 0.59 : 0.85;
  }
  return ems;
}

function wrap(text: string, maxEms: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (current && textWidth(next) > maxEms) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);
  // A separator left at a line's edge separates nothing.
  return lines.map((l) => l.replace(/^[|•·]\s+|\s+[|•·]$/g, ""));
}

/** The largest size at which the text fits the space, or the smallest allowed with the rest cut off. */
function fit(text: string, width: number, height: number, max: number, min: number, oneLine = false): { size: number; lines: string[] } {
  for (let size = max; size > min; size *= 0.95) {
    const lines = oneLine ? [text.trim()] : wrap(text, width / size);
    if (lines.length * size * LINE_HEIGHT <= height && lines.every((l) => textWidth(l) * size <= width)) return { size, lines };
  }
  const all = oneLine ? [text.trim()] : wrap(text, width / min);
  const lines = all.slice(0, Math.max(1, Math.floor(height / (min * LINE_HEIGHT))));
  return {
    size: min,
    lines: lines.map((line, i) => {
      const cut = i === lines.length - 1 && all.length > lines.length;
      if (!cut && textWidth(line) * min <= width) return line;
      const chars = [...line];
      while (chars.length > 1 && textWidth(`${chars.join("")}…`) * min > width) chars.pop();
      return `${chars.join("").trimEnd()}…`;
    })
  };
}

function readableOn(fill: string): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(fill);
  if (!hex) return "#ffffff";
  const [r, g, b] = hex.slice(1).map((v) => parseInt(v, 16)) as [number, number, number];
  return r * 0.299 + g * 0.587 + b * 0.114 > 165 ? "#111827" : "#ffffff";
}

export function layoutSlide(layers: SlideLayer[], width: number, height: number): SlideLayout {
  const out: SlideLayout = { panels: [], texts: [], logos: [] };
  const unit = width / 1080;
  const pad = 32 * unit;
  const gap = 12 * unit;
  const shown = layers.filter((l) => l.text.trim());

  // Stacked layers of one colour become one panel. Text with no colour of its own joins it too,
  // because it can't be read straight on a photo.
  const groups: SlideLayer[][] = [];
  for (const layer of shown.filter((l) => l.kind !== "badge").sort((a, b) => a.y - b.y)) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    const fill = group?.find((l) => l.background)?.background;
    const joins = last && last.x === layer.x && last.w === layer.w && layer.y - (last.y + last.h) <= SAME_PANEL_GAP && (!fill || !layer.background || fill === layer.background);
    if (joins) group!.push(layer);
    else groups.push([layer]);
  }

  const boxes = groups.map((group) => {
    const first = group[0]!;
    const last = group.at(-1)!;
    const x = first.x * width;
    const w = first.w * width;
    // Who's selling goes last, lined up with the text above it.
    const isBrand = (l: SlideLayer) => l.kind === "branding";
    const align = (group.find((l) => !isBrand(l)) ?? first).align;
    const blocks = [...group.filter((l) => !isBrand(l)), ...group.filter(isBrand)].map((layer) => {
      const logo = layer.kind === "branding" && layer.logoUrl ? 72 * unit : 0;
      const indent = logo ? logo + 16 * unit : 0;
      const text = fit(layer.text, w - 2 * pad - indent, layer.h * height - gap, layer.fontSize * MAX_SCALE * unit, layer.fontSize * unit);
      return { layer, logo, indent, ...text, h: Math.max(logo, text.lines.length * text.size * LINE_HEIGHT) };
    });
    const h = blocks.reduce((sum, b) => sum + b.h, 0) + gap * (blocks.length - 1) + 1.5 * pad;
    const top = first.y * height;
    const bottom = (last.y + last.h) * height;
    // Hugs the edge it belongs to, and never leaves the frame.
    const wanted = first.y < 0.02 ? 0 : last.y + last.h > 0.75 ? bottom - h : (top + bottom - h) / 2;
    const y = Math.max(0, Math.min(wanted, height - h));

    out.panels.push({ x, y, w, h, radius: w >= width ? 0 : 20 * unit, fill: group.find((l) => l.background)?.background ?? "#111827", opacity: 0.88 });
    let at = y + 0.75 * pad;
    for (const b of blocks) {
      const inner = w - 2 * pad;
      const longest = Math.max(...b.lines.map(textWidth)) * b.size;
      const free = inner - b.indent - longest;
      // A logo sits beside its text wherever the text is aligned.
      const start = x + pad + (align === "center" ? free / 2 : align === "right" ? free : 0);
      if (b.logo) out.logos.push({ x: start, y: at + (b.h - b.logo) / 2, size: b.logo, url: b.layer.logoUrl! });
      const besideLogo = b.logo > 0;
      const textX = besideLogo || align === "left" ? (besideLogo ? start : x + pad) + b.indent : align === "center" ? x + w / 2 : x + w - pad;
      const textTop = at + (b.h - b.lines.length * b.size * LINE_HEIGHT) / 2;
      b.lines.forEach((text, i) =>
        out.texts.push({ x: textX, y: textTop + (i * LINE_HEIGHT + 0.95) * b.size, size: b.size, anchor: besideLogo || align === "left" ? "start" : align === "center" ? "middle" : "end", color: b.layer.color, text })
      );
      at += b.h + gap;
    }
    return { x, y, w, h };
  });

  for (const layer of shown.filter((l) => l.kind === "badge")) {
    const maxW = layer.w * width;
    const text = fit(layer.text, maxW - 1.5 * pad, layer.h * height, layer.fontSize * MAX_SCALE * unit * 0.9, layer.fontSize * unit, true);
    const w = Math.min(maxW, Math.max(...text.lines.map(textWidth)) * text.size + 1.5 * pad);
    const h = text.lines.length * text.size * LINE_HEIGHT + 0.7 * pad;
    const x = layer.x > 0.5 ? (layer.x + layer.w) * width - w : layer.x * width;
    let y = layer.y * height;
    const under = boxes.find((b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y);
    if (under) y = under.y + under.h + 24 * unit;
    const fill = layer.background ?? "#111827";
    out.panels.push({ x, y, w, h, radius: 12 * unit, fill, opacity: 1 });
    text.lines.forEach((line, i) =>
      out.texts.push({ x: x + w / 2, y: y + 0.35 * pad + (i * LINE_HEIGHT + 0.95) * text.size, size: text.size, anchor: "middle", color: readableOn(fill), text: line })
    );
  }
  return out;
}
