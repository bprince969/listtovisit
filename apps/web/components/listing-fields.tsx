"use client";

import type { Listing } from "../lib/listings.ts";
import { formatPriceRange } from "../lib/listings.ts";

const TYPES = ["1 BHK", "2 BHK", "3 BHK", "4 BHK", "Villa", "Plot", "Office", "Shop"];

export interface ListingDraft {
  projectName: string;
  locality: string;
  city: string;
  address: string;
  priceMin: string;
  priceMax: string;
  configurations: string[];
  areaMin: string;
  areaMax: string;
  reraNumber: string;
  highlights: string;
  tourUrl: string;
  brochureUrl: string;
}

export const EMPTY_DRAFT: ListingDraft = {
  projectName: "", locality: "", city: "", address: "", priceMin: "", priceMax: "", configurations: [],
  areaMin: "", areaMax: "", reraNumber: "", highlights: "", tourUrl: "", brochureUrl: ""
};

export function draftFromListing(l: Listing): ListingDraft {
  return {
    projectName: l.projectName,
    locality: l.locality,
    city: l.city,
    address: l.address,
    priceMin: String(l.priceMinPaise / 100),
    priceMax: String(l.priceMaxPaise / 100),
    configurations: l.configurations,
    areaMin: l.carpetAreaMinSqft?.toString() ?? "",
    areaMax: l.carpetAreaMaxSqft?.toString() ?? "",
    reraNumber: l.reraNumber ?? "",
    highlights: l.highlights.join(", "),
    tourUrl: l.tourUrl ?? "",
    brochureUrl: l.brochureUrl ?? ""
  };
}

/** What the API expects, or a message saying what to fix. */
export function draftToPayload(d: ListingDraft): { payload: Record<string, unknown> } | { error: string } {
  const priceMinPaise = Math.round(Number(d.priceMin) * 100);
  const priceMaxPaise = Math.round(Number(d.priceMax || d.priceMin) * 100);
  if (priceMaxPaise < priceMinPaise) return { error: "The highest price is lower than the lowest price." };
  if (d.areaMin && d.areaMax && Number(d.areaMax) < Number(d.areaMin)) return { error: "The largest carpet area is smaller than the smallest." };
  return {
    payload: {
      projectName: d.projectName,
      locality: d.locality,
      city: d.city,
      address: d.address,
      priceMinPaise,
      priceMaxPaise,
      configurations: d.configurations,
      carpetAreaMinSqft: d.areaMin ? Number(d.areaMin) : null,
      carpetAreaMaxSqft: d.areaMax ? Number(d.areaMax) : null,
      reraNumber: d.reraNumber.trim() || null,
      highlights: d.highlights.split(",").map((h) => h.trim()).filter(Boolean),
      tourUrl: d.tourUrl.trim() || null,
      brochureUrl: d.brochureUrl.trim() || null
    }
  };
}

export function ListingFields({ draft, onChange }: { draft: ListingDraft; onChange: (draft: ListingDraft) => void }) {
  const text = (key: Exclude<keyof ListingDraft, "configurations">, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false) => (
    <label className={wide ? "sm:col-span-6" : "sm:col-span-3"}>
      <span className="field-label">{label}</span>
      <input className="field min-h-[44px]" value={draft[key]} onChange={(e) => onChange({ ...draft, [key]: e.target.value })} {...props} />
    </label>
  );
  const number = { type: "number", min: 1, step: 1, inputMode: "numeric" } as const;
  const min = Number(draft.priceMin);
  const max = Number(draft.priceMax || draft.priceMin);
  // Keeps any type the listing already has that isn't one of the usual ones.
  const types = [...TYPES, ...draft.configurations.filter((c) => !TYPES.includes(c))];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
      {text("projectName", "Property name", { required: true, maxLength: 120 }, true)}
      {text("locality", "Area", { required: true })}
      {text("city", "City", { required: true })}
      {text("address", "Full address", { required: true }, true)}
      {text("priceMin", "Lowest price (₹)", { ...number, required: true })}
      {text("priceMax", "Highest price (₹), if there's a range", number)}
      {min > 0 && max >= min && <p className="sm:col-span-6 -mt-2 text-sm text-slate-600">Buyers will see {formatPriceRange(min * 100, max * 100)}</p>}
      <div className="sm:col-span-6" role="group" aria-labelledby="types-label">
        <span id="types-label" className="field-label">Type</span>
        <div className="flex flex-wrap gap-2">
          {types.map((t) => {
            const on = draft.configurations.includes(t);
            return (
              <button
                type="button"
                key={t}
                aria-pressed={on}
                onClick={() => onChange({ ...draft, configurations: on ? draft.configurations.filter((c) => c !== t) : types.filter((x) => x === t || draft.configurations.includes(x)) })}
                className={`min-h-[44px] px-4 rounded-lg border text-sm font-medium ${on ? "bg-brand-50 border-brand-600 text-brand-800" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"}`}
              >
                {t}
              </button>
            );
          })}
        </div>
      </div>
      <div className="sm:col-span-6 border-t border-slate-100 pt-4">
        <h3 className="text-sm font-semibold text-slate-900">Extra details, if you have them</h3>
      </div>
      {text("areaMin", "Carpet area from (sq ft)", number)}
      {text("areaMax", "Carpet area to (sq ft)", number)}
      {text("reraNumber", "RERA number", {}, true)}
      {text("highlights", "Highlights, with a comma between each", { placeholder: "Clubhouse, 24x7 security, near the metro" }, true)}
      {text("tourUrl", "Video tour link", { type: "url" })}
      {text("brochureUrl", "Brochure link", { type: "url" })}
    </div>
  );
}

export interface PhotoTile {
  id: string;
  src: string;
}

export function PhotoGrid({ photos, max, busy, onAdd, onRemove, onMakeCover }: { photos: PhotoTile[]; max: number; busy?: boolean; onAdd: (files: File[]) => void; onRemove: (id: string) => void; onMakeCover: (id: string) => void }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {photos.map((p, i) => (
        <div key={p.id}>
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.src} alt={`Photo ${i + 1}`} className="w-full aspect-[4/3] object-cover rounded-lg bg-slate-100" />
            {i === 0 && <span className="absolute left-1.5 bottom-1.5 rounded-md bg-slate-900 text-white text-xs font-medium px-2 py-0.5">Cover</span>}
          </div>
          <div className="flex justify-between">
            {i > 0 ? (
              <button type="button" disabled={busy} onClick={() => onMakeCover(p.id)} aria-label={`Make photo ${i + 1} the cover`} className="min-h-[44px] text-xs font-medium text-brand-700 disabled:opacity-50">
                Make cover
              </button>
            ) : (
              <span />
            )}
            <button type="button" disabled={busy} onClick={() => onRemove(p.id)} aria-label={`Remove photo ${i + 1}`} className="min-h-[44px] text-xs font-medium text-slate-600 disabled:opacity-50">
              Remove
            </button>
          </div>
        </div>
      ))}
      {photos.length < max && (
        <label className={`aspect-[4/3] grid place-items-center rounded-lg border border-dashed border-slate-400 text-sm font-medium text-brand-700 cursor-pointer hover:bg-brand-50 focus-within:ring-2 focus-within:ring-brand-500 ${busy ? "opacity-50 pointer-events-none" : ""}`}>
          {busy ? "Uploading…" : "Add photos"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              onAdd([...(e.target.files ?? [])].slice(0, max - photos.length));
              e.target.value = "";
            }}
          />
        </label>
      )}
    </div>
  );
}
