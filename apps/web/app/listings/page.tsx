"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import Shell from "../../components/Shell.tsx";
import { FilterTabs, SearchBox, matchesSearch, rememberFilter } from "../../components/filters.tsx";
import { BuildingIcon, PlusIcon } from "../../components/icons.tsx";
import { AvailabilitySwitch, CopyButton, ErrorNote, ListingStatusBadge, listingGroup, type ListingGroup } from "../../components/listing-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch } from "../../lib/api.ts";
import { formatPriceRange, whatsappShareUrl, type Listing, type ListingRow } from "../../lib/listings.ts";

const PAGE_SIZE = 24;
const GROUPS: Array<{ id: ListingGroup; label: string }> = [
  { id: "available", label: "Available" },
  { id: "sold", label: "Sold" },
  { id: "hidden", label: "Hidden" }
];
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function ListingCard({ listing: l, canEdit, saving, onSold }: { listing: ListingRow; canEdit: boolean; saving: boolean; onSold: (sold: boolean) => void }) {
  const available = listingGroup(l) === "available";
  return (
    // The name's link covers the whole card; the controls sit above it.
    <li className="card-interactive relative overflow-hidden flex flex-col">
      <div className="flex sm:flex-col flex-1">
        <div className="relative shrink-0 w-28 sm:w-full sm:aspect-[16/10] bg-slate-100">
          {l.photoUrls[0] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={l.photoUrls[0]} alt="" loading="lazy" className={`absolute inset-0 w-full h-full object-cover ${available ? "" : "opacity-50"}`} />
          ) : (
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-sm text-slate-500">
              <BuildingIcon width={24} height={24} />
              {canEdit ? (
                <Link href={`/listings/${l.id}/edit`} aria-label={`Add photos to ${l.projectName}`} className="link relative z-10 inline-flex items-center min-h-[40px]">
                  Add photos
                </Link>
              ) : (
                "No photos"
              )}
            </span>
          )}
        </div>
        <div className="p-4 min-w-0 flex-1">
          <Link href={`/listings/${l.id}`} className="font-medium text-slate-900 break-words after:absolute after:inset-0">
            {l.projectName}
          </Link>
          <p className="text-sm text-slate-600 break-words mt-0.5">
            {l.locality}, {l.city}
          </p>
          <p className="font-semibold text-slate-900 mt-1.5">{formatPriceRange(l.priceMinPaise, l.priceMaxPaise)}</p>
          {l.configurations.length > 0 && <p className="text-sm text-slate-600 break-words">{l.configurations.join(", ")}</p>}
          <p className="text-sm text-slate-600 mt-1.5">
            {count(l.visitors, "visitor", "visitors")}, {count(l.enquiries, "enquiry", "enquiries")}
          </p>
        </div>
      </div>
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-100 px-4 py-2">
        {canEdit ? <AvailabilitySwitch listing={l} disabled={saving} onChange={onSold} /> : <ListingStatusBadge listing={l} />}
        {available && (
          <div className="flex gap-2">
            <a href={whatsappShareUrl(l)} target="_blank" rel="noopener noreferrer" aria-label={`Send ${l.projectName} on WhatsApp`} className="btn-secondary btn-sm min-h-[40px]">
              WhatsApp
            </a>
            <CopyButton text={l.publicUrl} ariaLabel={`Copy link to ${l.projectName}`} className="btn-secondary btn-sm min-h-[40px]" />
          </div>
        )}
      </div>
    </li>
  );
}

function ListingsBody() {
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const params = useSearchParams();
  const canEdit = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";
  const [listings, setListings] = useState<ListingRow[] | null>(null);
  const [siteUrl, setSiteUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [lastChange, setLastChange] = useState<{ id: string; name: string; sold: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [shown, setShown] = useState(PAGE_SIZE);
  // Counts saves, so a refresh that began before one can't undo it on screen.
  const saves = useRef(0);
  const group = GROUPS.find((g) => g.id === params.get("show"));

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    async function load() {
      const before = saves.current;
      try {
        const data = await apiFetch<{ listings: ListingRow[]; siteUrl: string }>(`/api/orgs/${selectedOrgId}/listings`);
        if (!current) return;
        setFailed(false);
        if (saves.current !== before) return;
        setListings(data.listings);
        setSiteUrl(data.siteUrl);
      } catch {
        if (current) setFailed(true);
      }
    }
    void load();
    const interval = setInterval(load, 30_000);
    return () => {
      current = false;
      clearInterval(interval);
    };
  }, [selectedOrgId]);

  async function setSold(id: string, sold: boolean, undoing = false) {
    saves.current++;
    setSaving(id);
    setError(null);
    setLastChange(null);
    try {
      const { listing } = await apiFetch<{ listing: Listing }>(`/api/orgs/${selectedOrgId}/listings/${id}`, { method: "PATCH", body: JSON.stringify({ sold }) });
      setListings((rows) => rows?.map((r) => (r.id === id ? { ...r, active: listing.active, soldAt: listing.soldAt } : r)) ?? null);
      if (!undoing) setLastChange({ id, name: listing.projectName, sold });
    } catch {
      setError("That didn't save. Please try again.");
    } finally {
      saves.current++;
      setSaving(null);
    }
  }

  function filter(show: ListingGroup | undefined, q: string) {
    setSearch(q);
    setShown(PAGE_SIZE);
    rememberFilter("/listings", show, q);
  }

  if (!listings) return failed ? <ErrorNote>Couldn't load your properties. Trying again…</ErrorNote> : <ListingsSkeleton />;

  const found = listings.filter((l) => matchesSearch(search, { name: `${l.locality}, ${l.city}`, projectName: l.projectName }));
  const inGroup = (id: ListingGroup) => found.filter((l) => listingGroup(l) === id);
  const visible = group ? inGroup(group.id) : found;
  const hasHidden = listings.some((l) => listingGroup(l) === "hidden");
  const onSite = listings.filter((l) => listingGroup(l) === "available").length;

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h1 className="page-title">Listings</h1>
          <p className="page-subtitle">Your properties. Visitors and enquiries are from the last 14 days.</p>
        </div>
        {canEdit && (
          <Link href="/listings/new" className="btn-primary min-h-[40px]">
            <PlusIcon width={16} height={16} />
            Add property
          </Link>
        )}
      </div>

      {failed && (
        <div className="mb-4">
          <ErrorNote>Couldn't refresh your properties, so this list may be out of date. Trying again…</ErrorNote>
        </div>
      )}

      {listings.length === 0 ? (
        <div className="card p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto mb-3">
            <BuildingIcon width={22} height={22} />
          </div>
          <p className="text-sm font-medium text-slate-800">No properties yet</p>
          <p className="text-sm text-slate-600 mt-1">Add one and you get a link to share with buyers.</p>
        </div>
      ) : (
        <>
          <section className="card px-5 py-4 mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="section-title">Your listing site</h2>
              <p className="text-sm text-slate-600">
                One link that shows buyers {onSite === 0 ? "every available property. There are none right now." : onSite === 1 ? "your available property." : `your ${onSite} available properties.`}
              </p>
            </div>
            <div className="flex gap-2">
              <CopyButton text={siteUrl} ariaLabel="Copy link to your listing site" className="btn-secondary btn-sm min-h-[40px]" />
              <a href={siteUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm min-h-[40px]">
                View site
              </a>
            </div>
          </section>

          <SearchBox label="Search properties" placeholder="Search by property, area or city" value={search} onChange={(q) => filter(group?.id, q)} />
          <FilterTabs
            label="Show properties"
            active={group?.id}
            onChange={(id) => filter(id, search)}
            tabs={[
              { id: undefined, label: "All", count: found.length },
              ...GROUPS.filter((g) => g.id !== "hidden" || hasHidden || group?.id === "hidden").map((g) => ({ ...g, count: inGroup(g.id).length }))
            ]}
          />
          {error && (
            <div className="mb-4">
              <ErrorNote>{error}</ErrorNote>
            </div>
          )}
          {visible.length === 0 ? (
            <div className="card p-8 text-center text-sm text-slate-600">
              {search.trim() ? "No properties match your search here." : "No properties here right now."}
              <button type="button" className="link ml-2" onClick={() => filter(undefined, "")}>
                Show all properties
              </button>
            </div>
          ) : (
            <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {visible.slice(0, shown).map((l) => (
                <ListingCard key={l.id} listing={l} canEdit={canEdit} saving={saving === l.id} onSold={(sold) => void setSold(l.id, sold)} />
              ))}
            </ul>
          )}
          {visible.length > shown && (
            <button type="button" onClick={() => setShown(shown + PAGE_SIZE)} className="btn-secondary mt-4 mx-auto flex min-h-[44px]">
              Show more ({visible.length - shown} left)
            </button>
          )}
        </>
      )}

      <div role="status" className="sticky bottom-20 md:bottom-4 z-20 mt-4 empty:hidden">
        {lastChange && (
          <div className="inline-flex flex-wrap items-center gap-x-4 rounded-xl bg-slate-900 text-white text-sm pl-4 pr-2 py-1.5 shadow-popover">
            <span className="py-2">
              {lastChange.name} {lastChange.sold ? "is marked sold and off your site." : "is on your site."}
            </span>
            {lastChange.sold && (
              <button type="button" onClick={() => void setSold(lastChange.id, false, true)} className="min-h-[40px] px-3 font-semibold text-brand-200 hover:text-white">
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ListingsSkeleton() {
  return (
    <div className="animate-fade-in">
      <div className="skeleton h-7 w-28 mb-6" />
      <div className="skeleton h-20 mb-5" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="skeleton h-48 sm:h-80" />
        ))}
      </div>
    </div>
  );
}

export default function ListingsPage() {
  return (
    <Shell>
      <Suspense fallback={<ListingsSkeleton />}>
        <ListingsBody />
      </Suspense>
    </Shell>
  );
}
