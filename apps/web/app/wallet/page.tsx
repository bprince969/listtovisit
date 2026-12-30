"use client";

import { useEffect, useState } from "react";
import Shell from "../../components/Shell.tsx";
import { ErrorNote } from "../../components/listing-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch } from "../../lib/api.ts";
import { openCheckout } from "../../lib/razorpay.ts";

interface PlanView {
  plan: string;
  name: string;
  users: number;
  pricePaise: number;
  status: string;
  endsAt: string | null;
  startsAt: string | null;
  cancelled: boolean;
}

interface Billing {
  minutes: { total: number; plan: number; topUp: number };
  freeUsage: Array<{ kind: "listings" | "posts" | "videos" | "whatsappMessages"; used: number; limit: number }> | null;
  callingNumber: string | null;
  current: PlanView | null;
  scheduled: PlanView | null;
  plans: Array<{ id: string; name: string; basePaise: number; includedUsers: number; extraUserPaise: number; minUsers: number; maxUsers: number; minutes: number }>;
  packs: Array<{ id: string; minutes: number; pricePaise: number }>;
  paymentsReady: boolean;
  team: Array<{ userId: string; email: string; role: string }>;
  seatLimit: number;
}

interface Checkout {
  keyId: string;
  subscriptionId?: string;
  orderId?: string;
}

const USAGE_LABELS = { listings: "Properties", posts: "Posts", videos: "Videos", whatsappMessages: "WhatsApp messages" };
const LOW_MINUTES = 30;
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "the end of the month");
const users = (n: number) => `${n} user${n === 1 ? "" : "s"}`;

function BillingBody() {
  const { selectedOrgId, roleForSelectedOrg, email } = useAuth();
  const [data, setData] = useState<Billing | null>(null);
  const [chosenUsers, setChosenUsers] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState("ADMIN");
  const isOwner = roleForSelectedOrg === "OWNER";
  const canTopUp = isOwner || roleForSelectedOrg === "ADMIN";
  const base = `/api/orgs/${selectedOrgId}`;

  async function load() {
    if (selectedOrgId) setData(await apiFetch<Billing>(`${base}/billing`));
  }
  useEffect(() => {
    load().catch(() => setError("Couldn't load your plan. Please refresh the page."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrgId]);

  async function run(name: string, action: () => Promise<string | null>) {
    setBusy(name);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function pay(path: string, body: unknown, description: string, success: string): Promise<string | null> {
    const checkout = await apiFetch<Checkout>(`${base}/billing/${path}`, { method: "POST", body: JSON.stringify(body) });
    if (!(await openCheckout({ ...checkout, description, email }))) return null;
    // Razorpay can take a few seconds to mark the payment as received.
    for (let attempt = 0; attempt < 8; attempt++) {
      const { done } = await apiFetch<{ done: boolean }>(`${base}/billing/confirm`, {
        method: "POST",
        body: JSON.stringify({ subscriptionId: checkout.subscriptionId, orderId: checkout.orderId })
      });
      if (done) return success;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return "Payment sent. This page will update once Razorpay confirms it, usually within a few minutes. You don't need to pay again.";
  }

  if (!data) {
    return error ? (
      <ErrorNote>{error}</ErrorNote>
    ) : (
      <div className="animate-fade-in">
        <div className="skeleton h-7 w-40 mb-6" />
        <div className="skeleton h-32 mb-5" />
        <div className="skeleton h-64" />
      </div>
    );
  }

  const { minutes, current, scheduled } = data;
  const cannotCall = minutes.total < 1;

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="page-title">Plan & minutes</h1>
        <p className="page-subtitle">Your AI calling minutes, plan and team.</p>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {notice && <p role="status" className="text-sm text-emerald-700 bg-emerald-50 rounded-lg p-3">{notice}</p>}

      <section className="card p-5">
        <div className="text-4xl font-semibold text-slate-900 tabular-nums">{minutes.total.toLocaleString("en-IN")}</div>
        <div className="text-sm text-slate-600 mt-1">calling minutes left</div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 mt-4 text-sm">
          <div>
            <dt className="text-slate-500">{current ? "Free with your plan" : "Free minutes"}</dt>
            <dd className="font-medium text-slate-800 tabular-nums">
              {minutes.plan.toLocaleString("en-IN")}
              {minutes.plan > 0 && current && <span className="font-normal text-slate-500"> until {day(current.endsAt)}</span>}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">From top-ups</dt>
            <dd className="font-medium text-slate-800 tabular-nums">
              {minutes.topUp.toLocaleString("en-IN")}
              {minutes.topUp > 0 && <span className="font-normal text-slate-500"> that don't expire</span>}
            </dd>
          </div>
        </dl>
        {cannotCall ? (
          <p className="text-sm text-rose-700 mt-3">AI calls are paused until you {current ? "top up" : "choose a plan"}. Buyers who are waiting will be called then.</p>
        ) : (
          minutes.total < LOW_MINUTES && <p className="text-sm text-amber-700 mt-3">You're running low. AI calls stop when you reach zero.</p>
        )}
        <p className="text-xs text-slate-500 mt-3">Each answered call is rounded up to the next minute. Unanswered calls and WhatsApp messages don't use minutes.</p>
      </section>

      {data.freeUsage && (
        <section className="card p-5">
          <h2 className="section-title mb-1">Free trial</h2>
          <p className="text-sm text-slate-600 mb-4">What you make stays yours. Choose a plan to go past these limits. New leads are always saved.</p>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            {data.freeUsage.map((u) => (
              <div key={u.kind}>
                <dt className="text-slate-500">{USAGE_LABELS[u.kind]}</dt>
                <dd className={`font-medium tabular-nums ${u.used >= u.limit ? "text-rose-700" : "text-slate-800"}`}>
                  {u.used} of {u.limit} used
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {!data.paymentsReady && <p className="text-sm text-amber-800 bg-amber-50 rounded-lg p-3">Online payment isn't set up yet, so plans and top-ups can't be bought.</p>}

      {canTopUp && (
        <section className="card p-5">
          <h2 className="section-title mb-1">Top up</h2>
          <p className="text-sm text-slate-600 mb-4">{current ? "Used after your plan's free minutes." : "Available once you have a plan."}</p>
          <div className="grid sm:grid-cols-2 gap-3">
            {data.packs.map((pack) => (
              <div key={pack.id} className="border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold text-slate-900">{pack.minutes.toLocaleString("en-IN")} minutes</div>
                  <div className="text-sm text-slate-600">{rupees(pack.pricePaise)}</div>
                </div>
                <button
                  type="button"
                  className="btn-primary min-h-[44px]"
                  disabled={busy !== null || !data.paymentsReady || !current}
                  onClick={() => void run(pack.id, () => pay("topup", { pack: pack.id }, `${pack.minutes} calling minutes`, `${pack.minutes.toLocaleString("en-IN")} minutes added.`))}
                >
                  {busy === pack.id ? "Opening…" : "Buy"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card p-5">
        <h2 className="section-title mb-1">Plan</h2>
        <p className="text-sm text-slate-600 mb-4">
          {!current
            ? "You don't have a plan yet."
            : scheduled
              ? `${current.name} (${users(current.users)}) until ${day(current.endsAt)}, then ${scheduled.name} (${users(scheduled.users)}).`
              : current.cancelled
                ? `${current.name}, cancelled. It works until ${day(current.endsAt)}.`
                : `${current.name}, ${users(current.users)}, ${rupees(current.pricePaise)} a month. Renews on ${day(current.endsAt)}.`}
        </p>
        {current && (
          <p className="text-sm text-slate-600 mb-4">
            {data.callingNumber ? `Buyers get AI calls from your number, ${data.callingNumber}.` : "Your own calling number is being set up. Until then, calls go out from our shared number."}
          </p>
        )}
        {current?.status === "pending" && <p className="text-sm text-rose-700 mb-4">Your last renewal payment failed. We're retrying it; please make sure your card or UPI account can pay.</p>}
        <div className="grid sm:grid-cols-2 gap-3">
          {data.plans.map((plan) => {
            const suggested = current?.plan === plan.id ? current.users : data.team.length;
            const count = chosenUsers[plan.id] ?? Math.min(plan.maxUsers, Math.max(plan.minUsers, suggested));
            const valid = Number.isInteger(count) && count >= plan.minUsers && count <= plan.maxUsers;
            const price = plan.basePaise + plan.extraUserPaise * Math.max(0, (valid ? count : plan.minUsers) - plan.includedUsers);
            const isCurrent = !scheduled && !current?.cancelled && current?.plan === plan.id && current.users === count;
            return (
              <div key={plan.id} className={`border rounded-lg p-4 flex flex-col gap-3 ${isCurrent ? "border-brand-500" : "border-slate-200"}`}>
                <div>
                  <h3 className="font-semibold text-slate-900">{plan.name}</h3>
                  <div className="mt-1">
                    <span className="text-2xl font-semibold text-slate-900 tabular-nums">{rupees(price)}</span>
                    <span className="text-sm text-slate-600"> a month, all taxes included</span>
                  </div>
                  <p className="text-sm text-slate-600 mt-1">
                    {rupees(plan.basePaise)} for {users(plan.includedUsers)}, plus {rupees(plan.extraUserPaise)} for each extra user, up to {plan.maxUsers} in total
                  </p>
                </div>
                <ul className="text-sm text-slate-700 space-y-1">
                  <li>{plan.minutes} free calling minutes every month</li>
                  <li>Photos to video, posted for you</li>
                  <li>Your own listing site</li>
                  <li>Your own number for AI calls</li>
                  <li>AI calls with call and WhatsApp follow-ups</li>
                </ul>
                {isOwner && (
                  <label className="block">
                    <span className="field-label">Users, including you</span>
                    <input
                      type="number"
                      className="field max-w-[120px]"
                      min={plan.minUsers}
                      max={plan.maxUsers}
                      value={Number.isNaN(count) ? "" : count}
                      onChange={(e) => setChosenUsers({ ...chosenUsers, [plan.id]: e.target.valueAsNumber })}
                    />
                  </label>
                )}
                {isOwner && (
                  <button
                    type="button"
                    className={`${isCurrent ? "btn-secondary" : "btn-primary"} min-h-[44px] mt-auto`}
                    disabled={busy !== null || isCurrent || !valid || !data.paymentsReady}
                    onClick={() => void run(plan.id, () => pay("subscribe", { plan: plan.id, users: count }, `${plan.name} plan, ${users(count)}`, "Your plan is set."))}
                  >
                    {isCurrent ? "Your plan" : busy === plan.id ? "Opening…" : current ? `Switch to ${plan.name}, ${users(count)}` : `Choose ${plan.name}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {current && isOwner && (
          <p className="text-xs text-slate-500 mt-4">
            Moving up applies now and charges only the difference for the days left. Moving down applies when this month ends.
            {!current.cancelled && (
              <button
                type="button"
                className="ml-2 text-rose-700 hover:underline"
                disabled={busy !== null}
                onClick={() => {
                  if (window.confirm(`Cancel your plan? It keeps working until ${day(current.endsAt)}, and you won't be charged again.`)) {
                    void run("cancel", async () => {
                      await apiFetch(`${base}/billing/cancel`, { method: "POST" });
                      return "Your plan is cancelled. You won't be charged again.";
                    });
                  }
                }}
              >
                Cancel plan
              </button>
            )}
          </p>
        )}
      </section>

      <section className="card p-5">
        <h2 className="section-title mb-1">Team</h2>
        <p className="text-sm text-slate-600 mb-3">
          {data.team.length} of {users(data.seatLimit)} in use
        </p>
        <ul className="divide-y divide-slate-100">
          {data.team.map((member) => (
            <li key={member.userId} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 truncate text-slate-800">{member.email}</span>
              <span className="flex items-center gap-3 shrink-0 text-slate-500">
                {member.role === "OWNER" ? "Owner" : member.role === "VIEWER" ? "Can view" : "Can edit"}
                {isOwner && member.role !== "OWNER" && (
                  <button
                    type="button"
                    className="text-rose-700 hover:underline"
                    disabled={busy !== null}
                    onClick={() => {
                      if (window.confirm(`Remove ${member.email} from your team?`)) {
                        void run("remove", async () => {
                          await apiFetch(`${base}/team/${member.userId}`, { method: "DELETE" });
                          return `${member.email} was removed.`;
                        });
                      }
                    }}
                  >
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {isOwner &&
          (data.team.length < data.seatLimit ? (
            <form
              className="flex flex-col sm:flex-row gap-3 sm:items-end mt-4"
              onSubmit={(e) => {
                e.preventDefault();
                void run("add", async () => {
                  await apiFetch(`${base}/team`, { method: "POST", body: JSON.stringify({ email: newEmail, role: newRole }) });
                  setNewEmail("");
                  return `Added. Ask ${newEmail} to sign in with that email address.`;
                });
              }}
            >
              <label className="block flex-1">
                <span className="field-label">Teammate's email</span>
                <input type="email" required className="field" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              </label>
              <label className="block">
                <span className="field-label">Access</span>
                <select className="field" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                  <option value="ADMIN">Can edit</option>
                  <option value="VIEWER">Can view</option>
                </select>
              </label>
              <button type="submit" disabled={busy !== null} className="btn-primary">Add</button>
            </form>
          ) : (
            <p className="text-sm text-slate-600 mt-3">{current ? "To add more teammates, choose more users above." : "To add teammates, choose a plan above."}</p>
          ))}
      </section>
    </div>
  );
}

export default function WalletPage() {
  return (
    <Shell>
      <BillingBody />
    </Shell>
  );
}
