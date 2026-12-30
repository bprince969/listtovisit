"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import Shell from "../../components/Shell.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch } from "../../lib/api.ts";
import { FilterTabs, SearchBox, matchesSearch, rememberFilter } from "../../components/filters.tsx";
import { PlusIcon, UsersIcon } from "../../components/icons.tsx";
import { ContactButtons, LEAD_GROUPS, LeadStatusBadge, formatWhen, sourceLabel, timeAgo } from "../../components/lead-ui.tsx";
import { ErrorNote } from "../../components/listing-ui.tsx";

interface Lead {
  id: string;
  name: string | null;
  phone: string;
  status: string;
  source: string;
  projectName: string | null;
  visitAt: string | null;
  nextFollowUp: { action: "CALL" | "WHATSAPP"; at: string } | null;
  qualification: {
    bhkPreference?: string | null;
    budget?: string | null;
    timeline?: string | null;
  } | null;
  updatedAt: string;
}

const PAGE_SIZE = 50;

interface ListingOption {
  id: string;
  projectName: string;
  active: boolean;
}

function NewLeadForm({ selectedOrgId, onCreated }: { selectedOrgId: string; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [listings, setListings] = useState<ListingOption[]>([]);
  const [form, setForm] = useState({ name: "", phone: "", listingId: "" });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    void apiFetch<{ listings: ListingOption[] }>(`/api/orgs/${selectedOrgId}/listings`).then((d) =>
      setListings(d.listings.filter((l) => l.active))
    );
  }, [open, selectedOrgId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/orgs/${selectedOrgId}/leads`, {
        method: "POST",
        body: JSON.stringify({ name: form.name || undefined, phone: form.phone, listingId: form.listingId || undefined })
      });
      setForm({ name: "", phone: "", listingId: "" });
      setOpen(false);
      onCreated();
    } catch {
      setError("Could not create the lead — check the phone number.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="btn-primary btn-sm">
        <PlusIcon width={14} height={14} />
        New lead
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2 items-start card p-3 w-full animate-slide-up">
      <input
        placeholder="Name (optional)"
        className="field flex-1 min-w-[140px]"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <input
        required
        placeholder="Phone, e.g. 9876543210"
        className="field flex-1 min-w-[160px]"
        value={form.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
      />
      <select
        className="field flex-1 min-w-[160px]"
        value={form.listingId}
        onChange={(e) => setForm({ ...form, listingId: e.target.value })}
      >
        <option value="">No specific listing</option>
        {listings.map((l) => (
          <option key={l.id} value={l.id}>
            {l.projectName}
          </option>
        ))}
      </select>
      <button type="submit" disabled={submitting} className="btn-primary btn-sm">
        {submitting ? "Adding..." : "Add lead"}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="btn-ghost btn-sm">
        Cancel
      </button>
      {error && <p className="basis-full text-xs text-rose-600">{error}</p>}
    </form>
  );
}

function LeadRow({ lead }: { lead: Lead }) {
  const q = lead.qualification;
  const wants = [q?.bhkPreference, q?.budget && `Budget ${q.budget}`, q?.timeline].filter(Boolean).join(" · ");
  const next = lead.visitAt
    ? `Visit on ${formatWhen(lead.visitAt)}`
    : lead.nextFollowUp && `Next: ${lead.nextFollowUp.action === "CALL" ? "AI call" : "WhatsApp"} on ${formatWhen(lead.nextFollowUp.at)}`;
  return (
    // The name's link covers the whole row; the contact buttons sit above it.
    <li className="relative p-4 grid gap-x-5 gap-y-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto] lg:items-center hover:bg-slate-50 transition-colors">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={`/leads/${lead.id}`} className="font-medium text-slate-900 break-words min-w-0 after:absolute after:inset-0">
            {lead.name ?? lead.phone}
          </Link>
          <LeadStatusBadge status={lead.status} />
        </div>
        <div className="text-sm text-slate-600 mt-0.5">{lead.name ? lead.phone : "Name not known yet"}</div>
      </div>
      <div className="min-w-0 text-sm">
        {next && <div className="font-medium text-slate-800">{next}</div>}
        {wants && <div className="text-slate-700 break-words">{wants}</div>}
        <div className="text-slate-500 break-words">
          {lead.projectName && `${lead.projectName} · `}
          {sourceLabel(lead.source)} · {timeAgo(lead.updatedAt)}
        </div>
      </div>
      <div className="relative z-10 flex gap-2 lg:w-[170px] lg:justify-end empty:hidden lg:empty:flex">
        <ContactButtons lead={lead} />
      </div>
    </li>
  );
}

function LeadsList() {
  const { selectedOrgId } = useAuth();
  const params = useSearchParams();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [shown, setShown] = useState(PAGE_SIZE);
  const group = LEAD_GROUPS.find((g) => g.id === params.get("show"));

  async function load() {
    if (!selectedOrgId) return;
    try {
      const data = await apiFetch<{ leads: Lead[] }>(`/api/orgs/${selectedOrgId}/leads`);
      setLeads(data.leads);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    if (!selectedOrgId) return;
    void load();
    const interval = setInterval(load, 4000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrgId]);

  function filter(show: string | undefined, q: string) {
    setSearch(q);
    setShown(PAGE_SIZE);
    rememberFilter("/leads", show, q);
  }

  if (!selectedOrgId) return <p className="text-sm text-slate-500">No organization yet.</p>;

  if (!leads) {
    return failed ? <ErrorNote>Couldn't load your leads. Trying again…</ErrorNote> : <LeadsSkeleton />;
  }

  const found = leads.filter((l) => matchesSearch(search, l));
  const visible = group ? found.filter((l) => group.statuses.includes(l.status)) : found;
  const tabs = [
    { id: undefined, label: "All", count: found.length },
    ...LEAD_GROUPS.map((g) => ({ id: g.id, label: g.label, count: found.filter((l) => g.statuses.includes(l.status)).length }))
  ];

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h1 className="page-title">Leads</h1>
        <NewLeadForm selectedOrgId={selectedOrgId} onCreated={load} />
      </div>
      <p className="page-subtitle mb-5">Everyone who has asked about your properties, latest first.</p>

      {failed && (
        <div className="mb-4">
          <ErrorNote>Couldn't refresh your leads, so this list may be out of date. Trying again…</ErrorNote>
        </div>
      )}

      {leads.length === 0 ? (
        <div className="card p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-3">
            <UsersIcon width={22} height={22} />
          </div>
          <p className="text-sm font-medium text-slate-800">No leads yet</p>
          <p className="text-xs text-slate-500 mt-1">Leads will appear here once a post is published or you add one manually.</p>
        </div>
      ) : (
        <>
          <SearchBox label="Search leads" value={search} onChange={(q) => filter(group?.id, q)} />
          <FilterTabs label="Show leads by stage" tabs={tabs} active={group?.id} onChange={(id) => filter(id, search)} />

          {visible.length === 0 ? (
            <div className="card p-8 text-center text-sm text-slate-600">
              {search.trim() ? "No leads match your search here." : "No leads at this stage right now."}
              <button type="button" className="link ml-2" onClick={() => filter(undefined, "")}>
                Show all leads
              </button>
            </div>
          ) : (
            <ul className="card divide-y divide-slate-100 overflow-hidden">
              {visible.slice(0, shown).map((lead) => (
                <LeadRow key={lead.id} lead={lead} />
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
    </div>
  );
}

function LeadsSkeleton() {
  return (
    <div className="animate-fade-in">
      <div className="skeleton h-7 w-28 mb-6" />
      <div className="skeleton h-11 max-w-sm mb-3" />
      <div className="skeleton h-96" />
    </div>
  );
}

export default function LeadsPage() {
  return (
    <Shell>
      <Suspense fallback={<LeadsSkeleton />}>
        <LeadsList />
      </Suspense>
    </Shell>
  );
}
