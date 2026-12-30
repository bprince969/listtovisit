"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Shell from "../../../components/Shell.tsx";
import { ColumnChart, RankedBars } from "../../../components/charts.tsx";
import { ChevronRightIcon } from "../../../components/icons.tsx";
import { timeAgo } from "../../../components/lead-ui.tsx";
import { AvailabilitySwitch, CopyButton, ErrorNote, ListingStatusBadge, listingGroup } from "../../../components/listing-ui.tsx";
import { useAuth } from "../../../lib/auth-context.tsx";
import { apiFetch, ApiError } from "../../../lib/api.ts";
import { formatPriceRange, previewUrl, whatsappShareUrl, type Listing } from "../../../lib/listings.ts";

interface Insights {
  visitors: number;
  known: number;
  anonymous: number;
  returning: number;
  enquiries: number;
  days: { day: string; visitors: number }[];
  sources: { source: string; visitors: number }[];
  people: { leadId: string; name: string | null; phone: string; visits: number; lastSeenAt: string; actions: string[]; enquired: boolean }[];
}

const SOURCES: Record<string, string> = { WHATSAPP: "WhatsApp", INSTAGRAM: "Instagram", FACEBOOK: "Facebook", YOUTUBE: "YouTube", GOOGLE: "Google", OTHER: "Other sites", DIRECT: "Opened the link directly" };
const ACTIONS: Record<string, string> = { PHOTOS: "photos", MAP: "map", BROCHURE: "brochure", TOUR: "video tour", VIDEO: "video", WHATSAPP: "WhatsApp button" };

const dayName = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });

function carpetArea({ carpetAreaMinSqft: min, carpetAreaMaxSqft: max }: Listing): string | null {
  const from = min ?? max;
  if (!from) return null;
  const size = (n: number) => n.toLocaleString("en-IN");
  return max && max !== from ? `${size(from)} to ${size(max)} sq ft` : `${size(from)} sq ft`;
}

function Visitors({ data }: { data: Insights }) {
  const stats = [
    [data.visitors, "Visitors"],
    [data.enquiries, "Enquiries"],
    [data.returning, "Came back again"],
    [data.known, "Known by name"]
  ] as const;
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map(([n, label]) => (
          <div key={label} className="card px-4 py-3.5">
            <div className="text-sm text-slate-600">{label}</div>
            <div className="text-2xl font-semibold text-slate-900">{n.toLocaleString("en-IN")}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-4">
        <section className="card p-5 min-w-0">
          <h3 className="section-title mb-6">Visitors each day</h3>
          <ColumnChart
            unit="visitor"
            columnName="Day"
            columns={data.days.map((d) => ({
              key: d.day,
              short: dayName(d.day, { day: "numeric", month: "short" }),
              full: dayName(d.day, { weekday: "short", day: "numeric", month: "short" }),
              value: d.visitors
            }))}
          />
        </section>
        <section className="card p-5 min-w-0">
          <h3 className="section-title mb-4">Where they came from</h3>
          <RankedBars items={data.sources.map((s) => ({ label: SOURCES[s.source] ?? "Other sites", value: s.visitors }))} />
        </section>
      </div>

      <section className="card overflow-hidden">
        <div className="px-5 pt-5 pb-3">
          <h3 className="section-title">Who looked</h3>
          <p className="text-sm text-slate-600 mt-0.5">
            You see a name when someone asks for a call, or opens a link we sent them on WhatsApp.
            {data.anonymous > 0 && ` ${data.anonymous === 1 ? "1 visitor is" : `${data.anonymous} visitors are`} counted without a name.`}
          </p>
        </div>
        {data.people.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-800">Nobody has shared their name yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {data.people.map((p) => (
              <li key={p.leadId}>
                <Link href={`/leads/${p.leadId}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50 transition-colors">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-slate-900 break-words min-w-0">{p.name || p.phone}</span>
                      {p.enquired && <span className="badge bg-emerald-50 text-emerald-700">Sent an enquiry</span>}
                    </span>
                    <span className="block text-sm text-slate-600 mt-0.5">
                      {p.visits === 1 ? "Visited once" : `Visited ${p.visits} times`}, last {timeAgo(p.lastSeenAt)}
                    </span>
                    {p.actions.length > 0 && <span className="block text-sm text-slate-500">Opened {p.actions.map((a) => ACTIONS[a] ?? a.toLowerCase()).join(", ")}</span>}
                  </span>
                  <ChevronRightIcon width={16} height={16} className="shrink-0 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function PropertyBody() {
  const { id } = useParams<{ id: string }>();
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const canEdit = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";
  const [listing, setListing] = useState<Listing | null>(null);
  const [data, setData] = useState<Insights | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/orgs/${selectedOrgId}/listings/${id}`;

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    setLoadError(null);
    Promise.all([apiFetch<{ listing: Listing }>(base), apiFetch<Insights>(`${base}/insights`)])
      .then(([l, insights]) => {
        if (!current) return;
        setListing(l.listing);
        setData(insights);
      })
      .catch((err: unknown) => {
        if (current) setLoadError(err instanceof ApiError && err.status === 404 ? "This property doesn't exist, or belongs to another agency." : "Couldn't load this property. Please refresh the page.");
      });
    return () => {
      current = false;
    };
  }, [base, selectedOrgId]);

  async function setSold(sold: boolean) {
    setSaving(true);
    setError(null);
    try {
      setListing((await apiFetch<{ listing: Listing }>(base, { method: "PATCH", body: JSON.stringify({ sold }) })).listing);
    } catch {
      setError("That didn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <div className="space-y-3">
        <ErrorNote>{loadError}</ErrorNote>
        <Link href="/listings" className="link text-sm">Back to listings</Link>
      </div>
    );
  }
  if (!listing || !data) return <PropertySkeleton />;

  const group = listingGroup(listing);
  const facts = [
    ["Type", listing.configurations.join(", ")],
    ["Carpet area", carpetArea(listing)],
    ["RERA number", listing.reraNumber],
    ["Address", listing.address],
    ["Highlights", listing.highlights.join(", ")]
  ].filter(([, value]) => value);

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-slate-500 mb-2">
          <Link href="/listings" className="hover:text-slate-800">Listings</Link>
          <ChevronRightIcon width={12} height={12} />
          <span className="truncate">{listing.projectName}</span>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h1 className="page-title break-words">{listing.projectName}</h1>
            <p className="page-subtitle">{listing.locality}, {listing.city}</p>
          </div>
          {canEdit ? <AvailabilitySwitch listing={listing} disabled={saving} onChange={(sold) => void setSold(sold)} /> : <ListingStatusBadge listing={listing} />}
        </div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}

      <section className="card p-5 min-w-0">
        {listing.photoUrls.length > 0 ? (
          <ul className="grid grid-cols-4 sm:grid-cols-5 gap-2 mb-5">
            {listing.photoUrls.map((src, i) => (
              <li key={listing.photoKeys[i]}>
                <a href={src} target="_blank" rel="noreferrer" aria-label={`Open photo ${i + 1} full size`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt={`Photo ${i + 1}`} loading="lazy" className="w-full aspect-[4/3] object-cover rounded-lg bg-slate-100" />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-700 bg-slate-50 rounded-lg px-4 py-3 mb-5">
            Buyers don't see any photos yet.{" "}
            {canEdit && <Link href={`/listings/${id}/edit`} className="link">Add photos</Link>}
          </p>
        )}
        <p className="text-xl font-semibold text-slate-900">{formatPriceRange(listing.priceMinPaise, listing.priceMaxPaise)}</p>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 mt-3 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-slate-500">{label}</dt>
              <dd className="text-slate-900 break-words">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2 mt-5">
          {group === "available" && (
            <>
              <a href={whatsappShareUrl(listing)} target="_blank" rel="noopener noreferrer" className="btn-primary min-h-[44px]">Send on WhatsApp</a>
              <CopyButton text={listing.publicUrl} className="btn-secondary min-h-[44px]" />
            </>
          )}
          {group !== "hidden" && <a href={previewUrl(listing)} target="_blank" rel="noopener noreferrer" className="btn-secondary min-h-[44px]">View page</a>}
          {canEdit && group === "available" && <Link href={`/posts?new=${id}`} className="btn-secondary min-h-[44px]">Make a post</Link>}
          {canEdit && <Link href={`/listings/${id}/edit`} className="btn-secondary min-h-[44px]">Edit</Link>}
        </div>
      </section>

      <h2 className="text-lg font-semibold text-slate-900 pt-1">Last 14 days</h2>
      {data.visitors === 0 && data.enquiries === 0 ? (
        <div className="card p-8 text-center">
          <p className="text-sm font-medium text-slate-800">No visitors yet</p>
          <p className="text-sm text-slate-600 mt-1">
            {group === "available" ? "Send the link to buyers, and you'll see here who opened it and what they looked at." : "Buyers can't see this property right now."}
          </p>
        </div>
      ) : (
        <Visitors data={data} />
      )}
    </div>
  );
}

function PropertySkeleton() {
  return (
    <div className="animate-fade-in space-y-4">
      <div className="skeleton h-7 w-56" />
      <div className="skeleton h-72" />
      <div className="skeleton h-48" />
    </div>
  );
}

export default function PropertyPage() {
  return (
    <Shell>
      <PropertyBody />
    </Shell>
  );
}
