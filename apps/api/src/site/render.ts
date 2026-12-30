import type { Listing, Organization } from "@pt/db";
import { AGENT_SITE_CONSENT_TEXT, listingPhotoSrc, MICROSITE_CONSENT_TEXT, orgLogoSrc } from "@pt/app";
import { SITE_CSS, SITE_JS } from "./assets.ts";

/** What the public pages need to know about the agent. */
export interface SiteOrg {
  org: Organization;
  /** Digits only, for wa.me links. Null hides the WhatsApp button. */
  whatsappNumber: string | null;
  baseUrl: string;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
const e = escapeHtml;

/** Only http(s) links are safe to put in an href. */
function safeUrl(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function priceParts(paise: number): [string, "Cr" | "L"] {
  const rupees = paise / 100;
  return rupees >= 1_00_00_000 ? [String(Number((rupees / 1_00_00_000).toFixed(2))), "Cr"] : [String(Number((rupees / 1_00_000).toFixed(2))), "L"];
}

export function formatPriceRange(minPaise: number, maxPaise: number): string {
  const [min, minUnit] = priceParts(minPaise);
  const [max, maxUnit] = priceParts(maxPaise);
  if (min === max && minUnit === maxUnit) return `₹${min} ${minUnit}`;
  return minUnit === maxUnit ? `₹${min} – ${max} ${maxUnit}` : `₹${min} ${minUnit} – ₹${max} ${maxUnit}`;
}

/** ["2 BHK", "3 BHK"] -> "2 and 3 BHK" */
export function formatConfigurations(configurations: string[]): string {
  const bhk = configurations.length > 1 && configurations.every((c) => /^\S+ BHK$/i.test(c));
  const parts = bhk ? configurations.map((c) => c.replace(/ BHK$/i, "")) : configurations;
  return parts.join(", ").replace(/, ([^,]*)$/, " and $1") + (bhk ? " BHK" : "");
}

function formatArea(listing: Listing): string {
  const { carpetAreaMinSqft: min, carpetAreaMaxSqft: max } = listing;
  const n = (v: number) => v.toLocaleString("en-IN");
  if (min && max && min !== max) return `${n(min)} – ${n(max)} sq ft`;
  return min || max ? `${n((min ?? max)!)} sq ft` : "";
}

/** The agent picks any brand colour, so text on it has to be chosen to stay readable. */
export function brandColors(raw: string): { brand: string; onBrand: string; brandText: string } {
  const brand = /^#[0-9a-f]{6}$/i.test(raw) ? raw : "#111827";
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(brand.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const readsOnWhite = 1.05 / (luminance + 0.05) >= 4.5;
  return { brand, onBrand: readsOnWhite ? "#FFFFFF" : "#16292B", brandText: readsOnWhite ? brand : "#16292B" };
}

const agentName = (org: Organization) => org.agentDisplayName?.trim() || null;

function whatsappLink(site: SiteOrg, text: string): string | null {
  return site.whatsappNumber ? `https://wa.me/${site.whatsappNumber}?text=${encodeURIComponent(text)}` : null;
}

function initials(name: string): string {
  return name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
}

function logo(org: Organization): string {
  const src = orgLogoSrc(org);
  const url = src?.startsWith("/") ? src : safeUrl(src);
  return url ? `<img class="logo" src="${e(url)}" alt="">` : `<span class="logo mono" aria-hidden="true">${e(initials(org.name))}</span>`;
}

function page(site: SiteOrg, opts: { title: string; description: string; image?: string | null; path: string; body: string; data?: Record<string, string> }): string {
  const { brand, onBrand, brandText } = brandColors(site.org.brandColor);
  const image = opts.image ? (opts.image.startsWith("/") ? site.baseUrl + opts.image : opts.image) : null;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(opts.title)}</title>
<meta name="description" content="${e(opts.description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${e(opts.title)}">
<meta property="og:description" content="${e(opts.description)}">
<meta property="og:url" content="${e(site.baseUrl + opts.path)}">
${image ? `<meta property="og:image" content="${e(image)}">\n<meta name="twitter:card" content="summary_large_image">` : ""}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;600;700&display=swap">
<style>:root{--brand:${brand};--on:${onBrand};--bt:${brandText}}${SITE_CSS}</style>
</head>
<body${Object.entries(opts.data ?? {}).map(([k, v]) => ` data-${k}="${e(v)}"`).join("")}>
${opts.body}
<script>${SITE_JS}</script>
</body>
</html>`;
}

/** Asks for the number and consent, then posts to /public/leads, which queues the voice agent. */
function callForm(target: { listingId: string } | { orgSlug: string }, button: string, consent: string): string {
  const [name, value] = "listingId" in target ? ["listingId", target.listingId] : ["orgSlug", target.orgSlug];
  return `<form class="callform" method="post" action="/public/leads">
<input type="hidden" name="${name}" value="${e(value)}">
<label class="lab">Your name<input name="name" required maxlength="120" autocomplete="name"></label>
<label class="lab">Mobile number<input name="phone" type="tel" required maxlength="20" autocomplete="tel" inputmode="tel"></label>
<label class="ok"><input type="checkbox" name="consentGiven" value="true" required>${e(consent)}</label>
<p class="err" role="alert"></p>
<button class="b">${e(button)}</button>
</form>`;
}

function cover(listing: Listing): string | null {
  return listing.photoUrls[0] ? listingPhotoSrc(listing.id, listing.photoUrls[0]) : null;
}

const photoOrBlank = (src: string | null, alt: string) => (src ? `<img src="${e(src)}" alt="${e(alt)}" loading="lazy">` : `<span class="blank">Photos coming soon</span>`);

export function renderAgentSite(site: SiteOrg, listings: Listing[]): string {
  const { org } = site;
  const cities = [...new Set(listings.map((l) => l.city))];
  const tagline = org.tagline?.trim() || (cities.length ? `Properties in ${cities.slice(0, 3).join(", ")}` : "Properties");
  const types = [...new Set(listings.flatMap((l) => l.configurations))].sort();
  const whatsapp = whatsappLink(site, `Hi ${org.name}, I'm looking for a property.`);
  const count = `${listings.length} ${listings.length === 1 ? "property" : "properties"} available`;

  const cards = listings
    .map((l) => {
      const detail = [[formatConfigurations(l.configurations), l.locality].filter(Boolean).join(" in "), formatArea(l)].filter(Boolean).join(", ");
      return `<a class="home" href="/t/${e(l.slug)}" data-from="${l.priceMinPaise / 100}" data-types="${e(l.configurations.join("|"))}" data-text="${e(`${l.projectName} ${l.locality} ${l.city}`.toLowerCase())}">
${photoOrBlank(cover(l), l.projectName)}
<span class="t"><span>${e(l.projectName)}</span><span>${formatPriceRange(l.priceMinPaise, l.priceMaxPaise)}</span></span><span class="mut">${e(detail)}</span></a>`;
    })
    .join("\n");

  const filters =
    listings.length > 1
      ? `<div class="filters"><label class="lab grow">Search by name or area<input type="search" id="q"></label>
<label class="lab">Budget<select id="max"><option value="">Any budget</option><option value="5000000">Up to ₹50 L</option><option value="10000000">Up to ₹1 Cr</option><option value="20000000">Up to ₹2 Cr</option><option value="50000000">Up to ₹5 Cr</option></select></label>
${types.length > 1 ? `<div class="btns" role="group" aria-label="Type"><button class="chip" data-type="" aria-pressed="true">All</button>${types.map((t) => `<button class="chip" data-type="${e(t)}" aria-pressed="false">${e(t)}</button>`).join("")}</div>` : ""}</div>`
      : "";

  return page(site, {
    title: org.name,
    description: tagline,
    image: listings[0] ? cover(listings[0]) : null,
    path: `/s/${org.slug}`,
    body: `<header class="hero"><div class="wrap"><div>${logo(org)}<h1>${e(org.name)}</h1><p>${e(tagline)}</p></div>
<div class="btns">${whatsapp ? `<a class="b" href="${e(whatsapp)}" target="_blank" rel="noopener">Ask on WhatsApp</a>` : ""}<button class="b alt" data-open-call>Get a call</button></div></div></header>
<main class="wrap">${filters}
<p class="mut count" role="status">${count}</p>
<div class="grid">${cards}</div>
<div class="ask" id="none"${listings.length ? " hidden" : ""}><p>${listings.length ? "Nothing matches those choices right now." : "Nothing is listed right now. Ask for a call and we'll tell you when something comes up."}</p>${listings.length ? '<div><button class="b" id="reset">Show all properties</button></div>' : ""}</div>
</main>
<dialog id="call" aria-labelledby="calltitle"><div class="ask"><div class="dhead"><h2 id="calltitle">Get a call</h2><button class="x" data-close-call aria-label="Close"><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.6"/></svg></button></div><p>Tell us where to reach you and what you're looking for on the call.</p>${callForm({ orgSlug: org.slug }, "Call me", AGENT_SITE_CONSENT_TEXT)}</div></dialog>`
  });
}

export function renderListingPage(site: SiteOrg, listing: Listing, others: Listing[], options: { preview: boolean; video?: string | null }): string {
  const { org } = site;
  const sold = Boolean(listing.soldAt);
  const place = `${listing.locality}, ${listing.city}`;
  const price = formatPriceRange(listing.priceMinPaise, listing.priceMaxPaise);
  const photos = listing.photoUrls.map((u) => listingPhotoSrc(listing.id, u));
  const whatsapp = whatsappLink(site, `Hi, I'm interested in ${listing.projectName}.`);
  const tour = safeUrl(listing.tourUrl);
  const brochure = safeUrl(listing.brochureUrl);
  const mapQuery = listing.lat != null && listing.lng != null ? `${listing.lat},${listing.lng}` : listing.address;
  const facts = [
    ["Type", formatConfigurations(listing.configurations)],
    ["Carpet area", formatArea(listing)],
    ["RERA number", listing.reraNumber ?? ""]
  ].filter(([, value]) => value);
  const links = [
    tour && `<a href="${e(tour)}" target="_blank" rel="noopener" data-act="TOUR">Watch the tour</a>`,
    brochure && `<a href="${e(brochure)}" target="_blank" rel="noopener" data-act="BROCHURE">Open the brochure</a>`
  ].filter(Boolean);
  const agent = agentName(org);

  return page(site, {
    title: `${listing.projectName}, ${place}`,
    description: sold ? `Sold. See what else ${org.name} has available.` : [price, formatConfigurations(listing.configurations), org.name].filter(Boolean).join(" · "),
    image: photos[0] ?? null,
    path: `/t/${listing.slug}`,
    data: options.preview ? undefined : { listing: listing.id },
    body: `<header class="top"><div class="wrap"><a href="/s/${e(org.slug)}">${logo(org)}${e(org.name)}</a><a href="/s/${e(org.slug)}">All properties</a></div></header>
<main class="wrap prop"><div>
<section aria-label="Photos"><div class="big">${photos[0] ? `<img id="big" src="${e(photos[0])}" alt="${e(listing.projectName)}">` : '<span class="blank">Photos coming soon</span>'}${sold ? '<span class="sold">Sold</span>' : ""}</div>
${photos.length > 1 ? `<div class="thumbs">${photos.map((p, i) => `<button data-shot="${e(p)}" aria-label="Photo ${i + 1}" aria-pressed="${i === 0}"><img src="${e(p)}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}</section>
<section class="head"><div><h1>${e(listing.projectName)}</h1><p class="mut">${e(place)}</p><p class="price">${price}</p></div>
${sold ? "" : `<div class="btns">${whatsapp ? `<a class="b" href="${e(whatsapp)}" target="_blank" rel="noopener" data-act="WHATSAPP">Ask on WhatsApp</a>` : ""}<button class="b alt" id="gocall">Get a call</button></div>`}</section>
${options.video ? `<section><h2>Video</h2><video class="vid" controls playsinline preload="${photos[0] ? "none" : "metadata"}"${photos[0] ? ` poster="${e(photos[0])}"` : ""} aria-label="Video of ${e(listing.projectName)}"><source src="${e(options.video)}" type="video/mp4"></video></section>` : ""}
${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${e(v!)}</dd></div>`).join("")}</dl>` : ""}
${links.length ? `<p class="links">${links.join("")}</p>` : ""}
${listing.highlights.length ? `<section><h2>Highlights</h2><ul class="hl">${listing.highlights.map((h) => `<li>${e(h)}</li>`).join("")}</ul></section>` : ""}
<section><h2>Location</h2><div class="loc"><span>${e(listing.address)}</span><a href="https://maps.google.com/?q=${encodeURIComponent(mapQuery)}" target="_blank" rel="noopener" data-act="MAP">Open in Google Maps</a></div></section>
</div>
<aside><div class="ask" id="ask"><div><h2>${sold ? "This property is sold" : "Interested? Get a call"}</h2><p>${sold ? "Ask for a call to hear about similar properties." : "Ask a question or fix a site visit."}</p></div>${callForm({ listingId: listing.id }, sold ? "Call me about similar homes" : "Call me", sold ? AGENT_SITE_CONSENT_TEXT : MICROSITE_CONSENT_TEXT)}</div>
<div class="ag"><span aria-hidden="true">${e(initials(agent ?? org.name))}</span><div><b>${e(agent ?? org.name)}</b>${agent ? `<div class="mut">${e(org.name)}</div>` : ""}</div></div></aside>
${others.length ? `<section class="more"><h2>${sold ? "Still available from" : "More from"} ${e(org.name)}</h2><div>${others.map((o) => `<a href="/t/${e(o.slug)}">${photoOrBlank(cover(o), "")}<span><b>${e(o.projectName)}</b><span class="mut">${e([formatConfigurations(o.configurations), o.locality].filter(Boolean).join(" in "))}</span><span>${formatPriceRange(o.priceMinPaise, o.priceMaxPaise)}</span></span></a>`).join("")}</div></section>` : ""}
</main>
<footer class="foot"><p>We count visits to this page. The agent sees your name only if you ask for a call or open a link they sent to you personally.</p></footer>`
  });
}

/** Plain page for "not found", and for the call form when JavaScript is off. */
export function renderMessagePage(title: string, message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:440px;margin:20vh auto 0;padding:0 16px;color:#16292B;line-height:1.5}h1{font-size:26px;margin:0 0 8px}</style></head><body><h1>${e(title)}</h1><p>${e(message)}</p></body></html>`;
}
