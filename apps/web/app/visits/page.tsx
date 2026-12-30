"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import Shell from "../../components/Shell.tsx";
import { FilterTabs, SearchBox, matchesSearch, rememberFilter } from "../../components/filters.tsx";
import { CalendarIcon } from "../../components/icons.tsx";
import { ContactButtons } from "../../components/lead-ui.tsx";
import { ErrorNote } from "../../components/listing-ui.tsx";
import { VISIT_STATUSES, VisitStatusBadge, dayLabel, visitGroup, type VisitGroup } from "../../components/visit-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch } from "../../lib/api.ts";

interface Visit {
  id: string;
  leadId: string;
  scheduledAt: string;
  status: string;
  name: string | null;
  phone: string;
  leadStatus: string;
  projectName: string;
  locality: string;
}

const PAGE_SIZE = 50;
const GROUPS: Array<{ id: VisitGroup; label: string; empty: string }> = [
  { id: "upcoming", label: "Upcoming", empty: "No upcoming visits." },
  { id: "update", label: "Did they come?", empty: "Nothing to update. Visits move here once their time has passed." },
  { id: "finished", label: "Finished", empty: "No finished visits yet." }
];

function VisitRow({ visit, canEdit, saving, onStatus }: { visit: Visit; canEdit: boolean; saving: boolean; onStatus: (status: string) => void }) {
  const who = visit.name ?? visit.phone;
  const group = visitGroup(visit);
  return (
    // The name's link covers the whole row; the controls sit above it.
    <li className="relative p-4 grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-3 gap-y-3 min-[1180px]:grid-cols-[4.75rem_minmax(0,1fr)_auto] min-[1180px]:items-center hover:bg-slate-50 transition-colors">
      <div className="font-semibold text-slate-900 tabular-nums whitespace-nowrap">
        {new Date(visit.scheduledAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={`/leads/${visit.leadId}`} className="font-medium text-slate-900 break-words min-w-0 after:absolute after:inset-0">
            {who}
          </Link>
          <VisitStatusBadge status={visit.status} />
        </div>
        {visit.name && <div className="text-sm text-slate-600 mt-0.5">{visit.phone}</div>}
        <div className="text-sm text-slate-500 break-words mt-0.5">
          {visit.projectName}, {visit.locality}
        </div>
      </div>
      <div className="relative z-10 col-span-2 min-[1180px]:col-span-1 flex flex-wrap gap-2 min-[1180px]:justify-end">
        {canEdit && group === "update" && (
          <>
            <button type="button" disabled={saving} onClick={() => onStatus("COMPLETED")} className="btn-primary btn-sm min-h-[40px]">
              Yes, visited
            </button>
            <button type="button" disabled={saving} onClick={() => onStatus("NO_SHOW")} className="btn-secondary btn-sm min-h-[40px]">
              Didn't come
            </button>
          </>
        )}
        {canEdit && group === "upcoming" && visit.status === "SCHEDULED" && (
          <button type="button" disabled={saving} onClick={() => onStatus("CONFIRMED")} className="btn-primary btn-sm min-h-[40px]">
            Mark confirmed
          </button>
        )}
        {group !== "finished" && <ContactButtons lead={{ name: visit.name, phone: visit.phone, status: visit.leadStatus }} />}
        {canEdit && (
          <select
            aria-label={`Change status of ${who}'s visit`}
            disabled={saving}
            value=""
            onChange={(e) => onStatus(e.target.value)}
            className="field !w-auto !py-1.5 !text-xs font-medium min-h-[40px]"
          >
            <option value="" disabled>
              Change status
            </option>
            {Object.entries(VISIT_STATUSES)
              .filter(([status]) => status !== visit.status)
              .map(([status, { label }]) => (
                <option key={status} value={status}>
                  {label}
                </option>
              ))}
          </select>
        )}
      </div>
    </li>
  );
}

function VisitsBody() {
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const params = useSearchParams();
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [changed, setChanged] = useState<{ visit: Visit; to: string } | null>(null);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [shown, setShown] = useState(PAGE_SIZE);
  const canEdit = roleForSelectedOrg !== "VIEWER";
  const group = GROUPS.find((g) => g.id === params.get("show")) ?? GROUPS[0]!;

  async function load() {
    if (!selectedOrgId) return;
    try {
      setVisits((await apiFetch<{ visits: Visit[] }>(`/api/orgs/${selectedOrgId}/visits`)).visits);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    void load();
    // The AI agent can book a visit at any time.
    const interval = setInterval(load, 15_000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrgId]);

  function filter(show: VisitGroup, q: string) {
    setSearch(q);
    setShown(PAGE_SIZE);
    rememberFilter("/visits", show === "upcoming" ? undefined : show, q);
  }

  async function setStatus(visit: Visit, status: string, undoing = false) {
    setSaving(visit.id);
    setError(null);
    setChanged(null);
    try {
      await apiFetch(`/api/orgs/${selectedOrgId}/visits/${visit.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      if (!undoing) setChanged({ visit, to: status });
      await load();
    } catch {
      setError(`Couldn't update ${visit.name ?? visit.phone}'s visit. Please try again.`);
    } finally {
      setSaving(null);
    }
  }

  if (!visits) {
    return failed ? <ErrorNote>Couldn't load your visits. Trying again…</ErrorNote> : <VisitsSkeleton />;
  }

  const found = visits.filter((v) => matchesSearch(search, v));
  const visible = found.filter((v) => visitGroup(v) === group.id);
  // They arrive soonest first; for visits that are over, the latest matters most.
  if (group.id !== "upcoming") visible.reverse();
  const days = new Map<string, Visit[]>();
  for (const v of visible.slice(0, shown)) {
    const day = dayLabel(v.scheduledAt);
    days.set(day, [...(days.get(day) ?? []), v]);
  }

  return (
    <div className="animate-fade-in">
      <h1 className="page-title">Site visits</h1>
      <p className="page-subtitle mb-5">Who is coming, when, and how it went. Buyers aren't messaged when you change a status here.</p>

      <div aria-live="polite">
        {changed && (
          <p className="text-sm text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2 mb-4">
            {changed.visit.name ?? changed.visit.phone}: {VISIT_STATUSES[changed.to]?.label}.
            <button type="button" className="ml-2 font-medium underline" onClick={() => void setStatus(changed.visit, changed.visit.status, true)}>
              Undo
            </button>
          </p>
        )}
      </div>
      {(error || failed) && (
        <div className="mb-4">
          <ErrorNote>{error ?? "Couldn't refresh your visits, so this list may be out of date. Trying again…"}</ErrorNote>
        </div>
      )}

      {visits.length === 0 ? (
        <div className="card p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
            <CalendarIcon width={22} height={22} />
          </div>
          <p className="text-sm font-medium text-slate-800">No visits booked yet</p>
          <p className="text-xs text-slate-500 mt-1">When a buyer agrees to a visit on an AI call, it shows up here.</p>
        </div>
      ) : (
        <>
          <SearchBox label="Search visits" value={search} onChange={(q) => filter(group.id, q)} />
          <FilterTabs
            label="Show visits"
            active={group.id}
            onChange={(id) => filter(id, search)}
            tabs={GROUPS.map((g) => ({ id: g.id, label: g.label, count: found.filter((v) => visitGroup(v) === g.id).length }))}
          />
          {visible.length === 0 ? (
            <div className="card p-8 text-center text-sm text-slate-600">
              {search.trim() ? "No visits match your search here." : group.empty}
              {search.trim() && (
                <button type="button" className="link ml-2" onClick={() => filter(group.id, "")}>
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {[...days].map(([day, dayVisits]) => (
                <section key={day}>
                  <h2 className="section-title mb-2">{day}</h2>
                  <ul className="card divide-y divide-slate-100 overflow-hidden">
                    {dayVisits.map((v) => (
                      <VisitRow key={v.id} visit={v} canEdit={canEdit} saving={saving === v.id} onStatus={(status) => void setStatus(v, status)} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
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

function VisitsSkeleton() {
  return (
    <div className="animate-fade-in">
      <div className="skeleton h-7 w-32 mb-6" />
      <div className="skeleton h-11 max-w-sm mb-3" />
      <div className="skeleton h-96" />
    </div>
  );
}

export default function VisitsPage() {
  return (
    <Shell>
      <Suspense fallback={<VisitsSkeleton />}>
        <VisitsBody />
      </Suspense>
    </Shell>
  );
}
