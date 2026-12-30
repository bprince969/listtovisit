"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import Shell from "../../components/Shell.tsx";
import { ColumnChart, RankedBars } from "../../components/charts.tsx";
import { FilterTabs, rememberFilter } from "../../components/filters.tsx";
import { ChartIcon } from "../../components/icons.tsx";
import { readable, sourceLabel } from "../../components/lead-ui.tsx";
import { ErrorNote } from "../../components/listing-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch } from "../../lib/api.ts";

interface Analytics {
  leads: { total: number; previous: number; spoke: number; booked: number; visited: number };
  trend: Array<{ from: string; leads: number }>;
  bySource: Array<{ source: string; leads: number; booked: number }>;
  calls: { finished: number; answered: number; minutes: number; results: Array<{ result: string; calls: number }> };
}

const PERIODS = [
  { id: "7d", label: "7 days", before: "the 7 days before", each: "day" },
  { id: "30d", label: "30 days", before: "the 30 days before", each: "day" },
  { id: "13w", label: "3 months", before: "the 3 months before", each: "week" },
  { id: "12m", label: "12 months", before: "the 12 months before", each: "month" }
];

const CALL_RESULTS: Record<string, string> = {
  SITE_VISIT_BOOKED: "Booked a visit",
  INTERESTED_FOLLOW_UP: "Interested",
  CALLBACK_REQUESTED: "Asked for a call later",
  BUDGET_MISMATCH: "Budget doesn't match",
  ALREADY_BOUGHT: "Already bought",
  DO_NOT_CALL: "Asked not to be called",
  NO_CONVERSATION: "Answered, but didn't talk",
  ANSWERED: "Answered, no result saved",
  FAILED: "Call didn't go through"
};

const number = (n: number) => n.toLocaleString("en-IN");
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "–");

/** The dates are India dates already, so they're formatted as UTC to stop the browser moving them. */
function bucketLabels(from: string, each: string): { short: string; full: string } {
  const start = new Date(`${from}T00:00:00Z`);
  const format = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });
  if (each === "month") return { short: format(start, { month: "short" }), full: format(start, { month: "long", year: "numeric" }) };
  const short = format(start, { day: "numeric", month: "short" });
  if (each === "day") return { short, full: format(start, { weekday: "short", day: "numeric", month: "short" }) };
  return { short, full: `${short} to ${format(new Date(start.getTime() + 6 * 86_400_000), { day: "numeric", month: "short" })}` };
}

function comparison({ total, previous }: Analytics["leads"], before: string): string {
  if (total === previous) return `Same as ${before}`;
  return `${number(Math.abs(total - previous))} ${total > previous ? "more" : "fewer"} than ${before}`;
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="card p-4 sm:p-5">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd>
        <span className="block text-2xl sm:text-3xl font-semibold text-slate-900 mt-1">{value}</span>
        <span className="block text-xs text-slate-500 mt-1">{detail}</span>
      </dd>
    </div>
  );
}

function Panel({ title, hint, className = "", children }: { title: string; hint: string; className?: string; children: ReactNode }) {
  return (
    <section className={`card p-5 min-w-0 ${className}`}>
      <h2 className="section-title">{title}</h2>
      <p className="text-xs text-slate-500 mt-0.5 mb-4">{hint}</p>
      {children}
    </section>
  );
}

function SourceTable({ rows }: { rows: Analytics["bySource"] }) {
  const max = Math.max(1, ...rows.map((r) => r.leads));
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-slate-500">
          <th scope="col" className="text-left font-medium pb-2">Source</th>
          <th scope="col" className="text-right font-medium pb-2 pl-3">Leads</th>
          <th scope="col" className="text-right font-medium pb-2 pl-3">Booked a visit</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.source} className="border-t border-slate-100">
            <th scope="row" className="text-left font-medium text-slate-800 py-2.5 w-full">
              {sourceLabel(row.source)}
              <span aria-hidden className="block h-2 mt-1.5 rounded-r bg-brand-600" style={{ width: `${(row.leads / max) * 100}%` }} />
            </th>
            <td className="text-right tabular-nums font-medium text-slate-900 pl-3">{number(row.leads)}</td>
            <td className="text-right tabular-nums text-slate-700 pl-3 whitespace-nowrap">
              {number(row.booked)} <span className="text-slate-500">({percent(row.booked, row.leads)})</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AnalyticsBody() {
  const { selectedOrgId } = useAuth();
  const params = useSearchParams();
  const period = PERIODS.find((p) => p.id === params.get("show")) ?? PERIODS[1]!;
  const [loaded, setLoaded] = useState<{ period: (typeof PERIODS)[number]; orgId: string; data: Analytics } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    async function load() {
      try {
        const data = await apiFetch<Analytics>(`/api/orgs/${selectedOrgId}/analytics?period=${period.id}`);
        // A slow answer for a period they've since left must not replace the one on screen.
        if (!current) return;
        setLoaded({ period, orgId: selectedOrgId!, data });
        setFailed(false);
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
  }, [selectedOrgId, period]);

  if (!loaded || loaded.orgId !== selectedOrgId) {
    return failed ? <ErrorNote>Couldn't load your analytics. Trying again…</ErrorNote> : <AnalyticsSkeleton />;
  }

  // Everything below describes `shown`, which is the previous period until the new one arrives.
  const { data, period: shown } = loaded;
  const { leads, calls } = data;
  const journey = [
    { label: "Asked about a property", value: leads.total },
    { label: "Talked to the AI agent", value: leads.spoke },
    { label: "Booked a visit", value: leads.booked },
    { label: "Came to see it", value: leads.visited }
  ];

  return (
    <div className="animate-fade-in">
      <h1 className="page-title">Analytics</h1>
      <p className="page-subtitle mb-5">Where your buyers come from, and how many come to see a property.</p>

      <FilterTabs label="Show results for the last" tabs={PERIODS} active={period.id} onChange={(id) => rememberFilter("/analytics", id === "30d" ? undefined : id, "")} />
      {failed && (
        <div className="mb-4">
          <ErrorNote>Couldn't load the latest numbers, so these are for the last {shown.label} and may be out of date. Trying again…</ErrorNote>
        </div>
      )}

      {leads.total === 0 && calls.finished === 0 ? (
        <div className="card p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto mb-3">
            <ChartIcon width={22} height={22} />
          </div>
          <p className="text-sm font-medium text-slate-800">No leads or calls in the last {shown.label}</p>
          <p className="text-xs text-slate-500 mt-1">Your numbers appear here as soon as buyers get in touch.</p>
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${shown.id === period.id ? "" : "opacity-50"}`} aria-busy={shown.id !== period.id}>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <Stat label="New leads" value={number(leads.total)} detail={comparison(leads, shown.before)} />
            <Stat label="Booked a visit" value={number(leads.booked)} detail={`${percent(leads.booked, leads.total)} of new leads`} />
            <Stat label="AI calls answered" value={percent(calls.answered, calls.finished)} detail={`${number(calls.answered)} of ${number(calls.finished)} calls`} />
            <Stat label="Calling minutes used" value={number(calls.minutes)} detail={`In the last ${shown.label}`} />
          </dl>

          <Panel title="New leads" hint={`Each bar is one ${shown.each}.`}>
            <ColumnChart unit="lead" columnName={readable(shown.each)} columns={data.trend.map((t) => ({ key: t.from, value: t.leads, ...bucketLabels(t.from, shown.each) }))} />
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel title="From first message to visit" hint={`What the leads from the last ${shown.label} have done so far.`}>
              <RankedBars color="#4f46e5" items={journey} formatValue={(v) => `${number(v)} (${percent(v, leads.total)})`} />
            </Panel>
            <Panel title="How AI calls ended" hint={`Calls made in the last ${shown.label}.`}>
              <RankedBars color="#4f46e5" items={calls.results.map((r) => ({ label: CALL_RESULTS[r.result] ?? readable(r.result), value: r.calls }))} formatValue={number} />
            </Panel>
          </div>

          <Panel title="Where leads come from" hint="Compare how many leads each source brings with how many book a visit.">
            {data.bySource.length === 0 ? <p className="text-sm text-slate-600">No new leads in the last {shown.label}.</p> : <SourceTable rows={data.bySource} />}
          </Panel>
        </div>
      )}
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="animate-fade-in">
      <div className="skeleton h-7 w-32 mb-6" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-28" />
        ))}
      </div>
      <div className="skeleton h-64" />
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <Shell>
      <Suspense fallback={<AnalyticsSkeleton />}>
        <AnalyticsBody />
      </Suspense>
    </Shell>
  );
}
