"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Shell from "../../../components/Shell.tsx";
import { useAuth } from "../../../lib/auth-context.tsx";
import { apiFetch } from "../../../lib/api.ts";
import { ChevronRightIcon } from "../../../components/icons.tsx";
import { VisitStatusBadge } from "../../../components/visit-ui.tsx";
import { ContactButtons, LeadStatusBadge, formatWhen, readable, sourceLabel } from "../../../components/lead-ui.tsx";

const ANSWERS: Array<[string, string]> = [
  ["bhkPreference", "Looking for"],
  ["budget", "Budget"],
  ["budgetMatches", "Budget fits the property"],
  ["timeline", "Wants to buy"],
  ["endUse", "Buying for"],
  ["loanNeeded", "Needs a loan"]
];
const answer = (v: unknown) => (typeof v === "boolean" ? (v ? "Yes" : "No") : v === "SELF_USE" ? "Own use" : v === "INVESTMENT" ? "Investment" : String(v));

const EVENTS: Record<string, string> = {
  INQUIRY: "Asked about a property",
  WHATSAPP_INBOUND: "Sent a WhatsApp message",
  PROPERTY_ASKED: "We asked which property they want",
  PROPERTY_CHOSEN: "Chose a property",
  FOLLOW_UP_CALL: "Follow-up AI call",
  FOLLOW_UP_WHATSAPP: "Follow-up WhatsApp message"
};

interface LeadDetail {
  lead: {
    id: string;
    name: string | null;
    phone: string;
    email: string | null;
    status: string;
    source: string;
    dialAttempts: number;
    qualification: Record<string, unknown>;
    consentText: string | null;
    consentAt: string | null;
  };
  nextFollowUp: { action: "CALL" | "WHATSAPP"; at: string } | null;
  events: Array<{ id: string; type: string; source: string; createdAt: string; payload: unknown }>;
  calls: Array<{
    id: string;
    status: string;
    outcome: string | null;
    durationSeconds: number | null;
    transcript: string | null;
    recordingUrl: string | null;
    createdAt: string;
  }>;
  visits: Array<{ id: string; status: string; scheduledAt: string }>;
  whatsappMessages: Array<{ id: string; kind: string; status: string; template: string | null; createdAt: string; projectName: string | null }>;
}

function LeadDetailSkeleton() {
  return (
    <div className="animate-fade-in">
      <div className="skeleton h-7 w-48 mb-2" />
      <div className="skeleton h-4 w-64 mb-6" />
      <div className="grid md:grid-cols-2 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-40" />
        ))}
      </div>
    </div>
  );
}

function LeadDetailBody() {
  const { selectedOrgId } = useAuth();
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<LeadDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [sendingTest, setSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  async function load() {
    if (!selectedOrgId) return;
    const result = await apiFetch<LeadDetail>(`/api/orgs/${selectedOrgId}/leads/${params.id}`);
    setData(result);
    setLoading(false);
  }

  useEffect(() => {
    void load();
    // Polls while the demo call/WhatsApp sequence plays out, so the timeline below updates live
    // without the broker having to refresh the page.
    const interval = setInterval(load, 3000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrgId, params.id]);

  async function markDnd() {
    if (!selectedOrgId) return;
    await apiFetch(`/api/orgs/${selectedOrgId}/leads/${params.id}/dnd`, { method: "POST", body: JSON.stringify({}) });
    void load();
  }

  async function redial() {
    if (!selectedOrgId) return;
    await apiFetch(`/api/orgs/${selectedOrgId}/leads/${params.id}/redial`, { method: "POST" });
    void load();
  }

  async function stopFollowUps() {
    if (!selectedOrgId) return;
    await apiFetch(`/api/orgs/${selectedOrgId}/leads/${params.id}/stop-follow-ups`, { method: "POST" });
    void load();
  }

  async function sendTestMessage() {
    if (!selectedOrgId) return;
    setSendingTest(true);
    setTestResult(null);
    try {
      await apiFetch(`/api/orgs/${selectedOrgId}/leads/${params.id}/whatsapp/test`, { method: "POST", body: JSON.stringify({}) });
      setTestResult("Sent — check the lead's WhatsApp for the property pack.");
      void load();
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Failed";
      const messages: Record<string, string> = {
        NO_ACCOUNT: "No WhatsApp account connected for this org — connect one on the Integrations page first.",
        NO_LISTING: "No listing linked to this lead and no active listing found for the org.",
        SEND_FAILED: "WhatsApp rejected the send — check the error in the message list below."
      };
      setTestResult(messages[reason] ?? `Failed: ${reason}`);
    } finally {
      setSendingTest(false);
    }
  }

  if (loading || !data) return <LeadDetailSkeleton />;
  const { lead, nextFollowUp, events, calls, visits, whatsappMessages } = data;
  const answers = ANSWERS.filter(([k]) => lead.qualification?.[k] !== undefined && lead.qualification[k] !== null);

  return (
    <div className="animate-fade-in">
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-400 mb-3">
        <Link href="/leads" className="hover:text-slate-600">Leads</Link>
        <ChevronRightIcon width={12} height={12} />
        <span className="text-slate-500 truncate">{lead.name ?? lead.phone}</span>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="page-title">{lead.name ?? "Unknown lead"}</h1>
          <p className="text-sm text-slate-500 mt-1">
            <LeadStatusBadge status={lead.status} /> <span className="ml-1">{lead.phone}</span> · {sourceLabel(lead.source)} · {lead.dialAttempts === 0 ? "Not called yet" : `Called ${lead.dialAttempts} time${lead.dialAttempts === 1 ? "" : "s"}`}
          </p>
          {nextFollowUp && (
            <p className="text-xs text-slate-500 mt-1.5">
              Next follow-up: {nextFollowUp.action === "CALL" ? "AI call" : "WhatsApp"} on {formatWhen(nextFollowUp.at)}
              <button onClick={() => void stopFollowUps()} className="ml-2 text-rose-600 hover:underline">
                Stop
              </button>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <ContactButtons lead={lead} />
          <button onClick={() => void redial()} className="btn-secondary btn-sm min-h-[40px]">
            {lead.dialAttempts === 0 ? "Start AI call" : "AI call again"}
          </button>
          <button onClick={() => void markDnd()} className="btn-danger-ghost btn-sm min-h-[40px] border border-rose-100">
            Do not call
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="card p-5">
          <h2 className="section-title mb-3">What they want</h2>
          {typeof lead.qualification?.callSummary === "string" && <p className="text-sm text-slate-700 mb-3">{lead.qualification.callSummary}</p>}
          {answers.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing yet. The AI call fills this in.</p>
          ) : (
            <dl className="text-sm space-y-2">
              {answers.map(([k, label]) => (
                <div key={k} className="flex justify-between gap-2 py-1 border-b border-slate-50 last:border-0">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="text-right font-medium text-slate-800">{answer(lead.qualification[k])}</dd>
                </div>
              ))}
            </dl>
          )}
          {lead.consentText && (
            <p className="text-[11px] text-slate-400 mt-3 border-t border-slate-100 pt-2">
              Consent: "{lead.consentText}" ({lead.consentAt ? new Date(lead.consentAt).toLocaleString() : "—"})
            </p>
          )}
        </section>

        <section className="card p-5">
          <h2 className="section-title mb-3">Site visits</h2>
          {visits.length === 0 ? (
            <p className="text-xs text-slate-400">No visits booked.</p>
          ) : (
            <ul className="text-sm space-y-1.5 mb-4">
              {visits.map((v) => (
                <li key={v.id} className="flex justify-between">
                  <span className="text-slate-700">{formatWhen(v.scheduledAt)}</span>
                  <VisitStatusBadge status={v.status} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between mt-4 mb-3">
            <h2 className="section-title">WhatsApp</h2>
            <button onClick={() => void sendTestMessage()} disabled={sendingTest} className="btn-secondary btn-sm">
              {sendingTest ? "Sending…" : "Send test message"}
            </button>
          </div>
          {testResult && <p className="text-xs text-slate-500 mb-2">{testResult}</p>}
          <ul className="text-sm space-y-1.5">
            {whatsappMessages.map((m) => (
              <li key={m.id} className="flex justify-between gap-2">
                <span className="text-slate-700">
                  {readable(m.kind)}
                  {m.projectName && <span className="text-slate-400"> · {m.projectName}</span>}
                </span>
                <span className="badge bg-slate-100 text-slate-600 whitespace-nowrap">{readable(m.status)}</span>
              </li>
            ))}
            {whatsappMessages.length === 0 && <li className="text-slate-400 text-xs">None sent yet.</li>}
          </ul>
        </section>

        <section className="card p-5 md:col-span-2">
          <h2 className="section-title mb-3">Calls</h2>
          {calls.length === 0 && <p className="text-xs text-slate-400">No calls yet.</p>}
          <div className="space-y-4">
            {calls.map((call) => (
              <div key={call.id} className="border-t border-slate-100 pt-4 first:border-t-0 first:pt-0">
                <div className="flex justify-between text-xs text-slate-500">
                  <span className="font-medium text-slate-700">
                    {readable(call.outcome ?? call.status)} · {formatWhen(call.createdAt)}
                  </span>
                  <span>
                    {call.durationSeconds ?? 0}s
                  </span>
                </div>
                {call.recordingUrl && (
                  <audio controls src={call.recordingUrl} className="mt-2 w-full h-8" />
                )}
                {call.transcript && (
                  <pre className="text-[11px] text-slate-600 whitespace-pre-wrap mt-2 bg-slate-50 rounded-lg p-3 max-h-40 overflow-auto font-sans">
                    {call.transcript}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="card p-5 md:col-span-2">
          <h2 className="section-title mb-3">History</h2>
          <ul className="text-sm space-y-2.5">
            {events.map((e) => (
              <li key={e.id} className="flex justify-between items-center text-slate-600 gap-3">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-brand-400 shrink-0" />
                  <span className="truncate">{EVENTS[e.type] ?? readable(e.type)}{e.type === "INQUIRY" && <span className="text-slate-500"> · {sourceLabel(e.source)}</span>}</span>
                </span>
                <span className="text-slate-400 text-xs whitespace-nowrap">{formatWhen(e.createdAt)}</span>
              </li>
            ))}
            {events.length === 0 && <li className="text-slate-400 text-xs">No events yet.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}

export default function LeadDetailPage() {
  return (
    <Shell>
      <LeadDetailBody />
    </Shell>
  );
}
