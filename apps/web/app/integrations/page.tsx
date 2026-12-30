"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import Shell from "../../components/Shell.tsx";
import { CopyButton, ErrorNote } from "../../components/listing-ui.tsx";
import { readable } from "../../components/lead-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch, ApiError } from "../../lib/api.ts";
import { runWhatsAppEmbeddedSignup, type FacebookPublicConfig } from "../../lib/facebook-sdk.ts";

type Provider = "META_PAGE" | "INSTAGRAM" | "YOUTUBE";
type Card = "whatsapp" | "facebook" | "youtube";

interface Data {
  whatsapp: { connected: boolean; displayPhone: string | null; templates: Record<string, { status: string }> };
  inboundEmail: string;
  accounts: Array<{ provider: Provider; externalAccountId: string; displayName: string | null }>;
  leads: { pageIds: string[]; forms: Array<{ formId: string; projectName: string }> };
  listings: Array<{ id: string; projectName: string; locality: string }>;
  meta: FacebookPublicConfig;
  demoMode: boolean;
}

interface PendingPage {
  id: string;
  name: string;
  instagramUsername?: string;
}

const FACEBOOK_ERRORS: Record<string, string> = {
  access_denied: "You closed Facebook before finishing, so nothing was connected.",
  invalid_state: "That took too long, or the link was changed. Please connect again.",
  no_pages: "We couldn't find a Facebook page on that account. You need to be an admin of the page.",
  connect_failed: "Something went wrong with Facebook. Please try again."
};

/** The messages WhatsApp has to approve before we may send them. */
const MESSAGES: Record<string, string> = {
  property_pack_v1: "Property details",
  site_visit_confirmed_v1: "Visit confirmation",
  manager_visit_booked_v1: "Visit alert for your manager",
  follow_up_v1: "Follow-up"
};
const APPROVAL: Record<string, { label: string; badge: string }> = {
  APPROVED: { label: "Approved", badge: "bg-emerald-50 text-emerald-700" },
  PENDING: { label: "Waiting for approval", badge: "bg-amber-50 text-amber-800" },
  REJECTED: { label: "Not approved", badge: "bg-rose-50 text-rose-700" }
};

function IntegrationCard({ title, about, connected, children }: { title: string; about: string; connected?: boolean; children: ReactNode }) {
  return (
    <section className="card p-5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="section-title">{title}</h2>
        {connected !== undefined && (
          <span className={`badge whitespace-nowrap ${connected ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{connected ? "Connected" : "Not connected"}</span>
        )}
      </div>
      <p className="text-sm text-slate-600 mt-1 max-w-prose">{about}</p>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Rows({ rows }: { rows: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="divide-y divide-slate-100 border-y border-slate-100 text-sm">
      {rows.map((r) => (
        <div key={r.label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
          <dt className="text-slate-600">{r.label}</dt>
          <dd className="font-medium text-slate-900 break-words min-w-0">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** For setting up without the usual sign-in, for example before Meta has approved the app. */
function TokenForm({ fields, choices, busy, onSave }: { fields: Array<{ name: string; label: string; secret?: boolean }>; choices?: Array<{ id: string; label: string }>; busy: boolean; onSave: (values: Record<string, string>, choice: string) => Promise<boolean> }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState(choices?.[0]?.id ?? "");
  return (
    <details>
      <summary className="cursor-pointer text-sm link w-fit py-1">Set up by hand (for developers)</summary>
      <form
        className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onSave(values, choice)) setValues({});
        }}
      >
        <p className="sm:col-span-2 text-sm text-slate-600">Only needed if the normal sign-in isn't available yet. The details come from your Meta developer account.</p>
        {choices && (
          <label>
            <span className="field-label">Use it for</span>
            <select className="field min-h-[44px]" value={choice} onChange={(e) => setChoice(e.target.value)}>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {fields.map((f) => (
          <label key={f.name}>
            <span className="field-label">{f.label}</span>
            <input
              required
              type={f.secret ? "password" : "text"}
              autoComplete="off"
              className="field min-h-[44px]"
              value={values[f.name] ?? ""}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
            />
          </label>
        ))}
        <div className="sm:col-span-2">
          <button type="submit" disabled={busy} className="btn-secondary min-h-[44px]">
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </details>
  );
}

function AdForms({ data, canManage, busy, onSave, onRemove }: { data: Data; canManage: boolean; busy: boolean; onSave: (formId: string, pageId: string, listingId: string) => Promise<boolean>; onRemove: (formId: string) => void }) {
  const { pageIds, forms } = data.leads;
  const current = data.accounts.find((a) => a.provider === "META_PAGE")?.externalAccountId;
  const [formId, setFormId] = useState("");
  const [listingId, setListingId] = useState("");
  const [pageId, setPageId] = useState(current && pageIds.includes(current) ? current : pageIds[0]!);

  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-900">Which property is each ad about?</h3>
      <p className="text-sm text-slate-600 mt-0.5 max-w-prose">Link an ad's lead form to a property, so new leads show what they asked about. Leads from other forms still arrive, but without a property.</p>
      {forms.length > 0 && (
        <ul className="divide-y divide-slate-100 border-y border-slate-100 mt-3 text-sm">
          {forms.map((f) => (
            <li key={f.formId} className="flex items-center justify-between gap-3 py-1.5 min-h-[44px]">
              <span className="min-w-0">
                <span className="block font-medium text-slate-900 break-words">{f.projectName}</span>
                <span className="block text-slate-600 break-all">Form {f.formId}</span>
              </span>
              {canManage && (
                <button type="button" disabled={busy} onClick={() => onRemove(f.formId)} aria-label={`Remove form ${f.formId}`} className="btn-ghost btn-sm min-h-[40px]">
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage &&
        (data.listings.length === 0 ? (
          <p className="text-sm text-slate-600 mt-3">Add a property first, then you can link its ads here.</p>
        ) : (
          <form
            className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await onSave(formId.trim(), pageId, listingId)) {
                setFormId("");
                setListingId("");
              }
            }}
          >
            <label>
              <span className="field-label">Form ID, from Meta Ads Manager</span>
              <input required inputMode="numeric" autoComplete="off" className="field min-h-[44px]" value={formId} onChange={(e) => setFormId(e.target.value)} />
            </label>
            <label>
              <span className="field-label">Property</span>
              <select required className="field min-h-[44px]" value={listingId} onChange={(e) => setListingId(e.target.value)}>
                <option value="">Choose a property</option>
                {data.listings.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.projectName}, {l.locality}
                  </option>
                ))}
              </select>
            </label>
            {pageIds.length > 1 && (
              <label>
                <span className="field-label">Facebook page</span>
                <select className="field min-h-[44px]" value={pageId} onChange={(e) => setPageId(e.target.value)}>
                  {pageIds.map((id) => (
                    <option key={id} value={id}>
                      {data.accounts.find((a) => a.externalAccountId === id)?.displayName ?? `Page ${id}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="sm:col-span-2">
              <button type="submit" disabled={busy} className="btn-secondary min-h-[44px]">
                Link form
              </button>
            </div>
          </form>
        ))}
    </div>
  );
}

function IntegrationsBody() {
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const base = `/api/orgs/${selectedOrgId}`;
  const canManage = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";

  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Shown inside the card it is about, so it's never off screen.
  const [note, setNote] = useState<{ card: Card; ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<{ token: string; pages: PendingPage[] } | null>(null);
  const handledToken = useRef<string | null>(null);
  const facebookCard = useRef<HTMLDivElement>(null);

  async function load() {
    const [whatsapp, org, social, leads, listings, meta, config] = await Promise.all([
      apiFetch<Data["whatsapp"]>(`${base}/whatsapp`),
      apiFetch<{ inboundEmail: string }>(base),
      apiFetch<{ accounts: Data["accounts"] }>(`${base}/social-accounts`),
      apiFetch<Data["leads"]>(`${base}/meta/lead-forms`),
      apiFetch<{ listings: Data["listings"] }>(`${base}/listings`),
      apiFetch<FacebookPublicConfig>("/api/meta/public-config"),
      apiFetch<{ demoMode: boolean }>("/api/config")
    ]);
    return { whatsapp, inboundEmail: org.inboundEmail, accounts: social.accounts, leads, listings: listings.listings, meta, demoMode: config.demoMode };
  }

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    let retry: ReturnType<typeof setTimeout>;
    async function first() {
      try {
        const next = await load();
        if (!current) return;
        setData(next);
        setFailed(false);
      } catch {
        if (!current) return;
        setFailed(true);
        retry = setTimeout(first, 5_000);
      }
    }
    void first();
    return () => {
      current = false;
      clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrgId]);

  async function connectPage(token: string, pageId: string) {
    setBusy(pageId);
    setNote(null);
    try {
      const { pageName } = await apiFetch<{ pageName: string }>(`${base}/meta/oauth/finalize`, { method: "POST", body: JSON.stringify({ token, pageId }) });
      setPending(null);
      setNote({ card: "facebook", ok: true, text: `${pageName} is connected.` });
      const next = await load().catch(() => null);
      if (next) setData(next);
    } catch (err) {
      setNote({ card: "facebook", ok: false, text: err instanceof ApiError ? err.message : "Something went wrong. Please try again." });
    } finally {
      setBusy(null);
    }
  }

  // Facebook sends people back here with ?metaPending= or ?metaError=.
  useEffect(() => {
    if (!selectedOrgId) return;
    const token = searchParams.get("metaPending");
    const error = searchParams.get("metaError");
    if (!token && !error) return;
    if (error) setNote({ card: "facebook", ok: false, text: FACEBOOK_ERRORS[error] ?? FACEBOOK_ERRORS.connect_failed! });
    else if (token && handledToken.current !== token) {
      handledToken.current = token;
      apiFetch<{ pages: PendingPage[] }>(`${base}/meta/oauth/pending?token=${encodeURIComponent(token)}`)
        .then((res) => {
          setPending({ token, pages: res.pages });
          // Nothing to choose with a single page.
          if (res.pages.length === 1) void connectPage(token, res.pages[0]!.id);
        })
        .catch((err: unknown) => setNote({ card: "facebook", ok: false, text: err instanceof ApiError ? err.message : "Something went wrong. Please connect again." }));
    }
    router.replace("/integrations", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrgId, searchParams]);

  const loaded = data !== null;
  const facebookNews = pending !== null || note?.card === "facebook";
  useEffect(() => {
    if (loaded && facebookNews) facebookCard.current?.scrollIntoView({ block: "nearest" });
  }, [loaded, facebookNews]);

  if (!data) return failed ? <ErrorNote>Couldn't load your connections. Trying again…</ErrorNote> : <IntegrationsSkeleton />;

  /** Runs one change at a time and says in its card how it went. True if it worked. */
  async function run(card: Card, name: string, action: () => Promise<string>): Promise<boolean> {
    if (busy) return false;
    setBusy(name);
    setNote(null);
    try {
      const text = await action();
      setNote({ card, ok: true, text });
      // The change is saved, so a failed refresh only means this page is a little behind.
      setData(await load().catch(() => data));
      return true;
    } catch (err) {
      setNote({ card, ok: false, text: err instanceof Error && !(err instanceof ApiError && err.status === 500) ? err.message : "Something went wrong. Please try again." });
      return false;
    } finally {
      setBusy(null);
    }
  }
  const post = <T,>(path: string, body: unknown) => apiFetch<T>(`${base}${path}`, { method: "POST", body: JSON.stringify(body) });
  const noteFor = (card: Card) =>
    note?.card === card &&
    (note.ok ? (
      <p role="status" className="text-sm text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2">{note.text}</p>
    ) : (
      <ErrorNote>{note.text}</ErrorNote>
    ));

  const { whatsapp, meta, demoMode, leads } = data;
  const account = (provider: Provider) => data.accounts.find((a) => a.provider === provider);
  const nameOf = (provider: Provider) => {
    const a = account(provider);
    return a && (a.displayName ? `${provider === "INSTAGRAM" ? "@" : ""}${a.displayName}` : `ID ${a.externalAccountId}`);
  };
  const facebookOn = Boolean(account("META_PAGE") || account("INSTAGRAM") || leads.pageIds.length > 0);
  const off = <span className="font-normal text-slate-500">Not connected</span>;
  const askAdmin = <p className="text-sm text-slate-600">Ask the owner or an admin to connect this.</p>;
  const messages = Object.entries(whatsapp.templates);
  // Addresses ending in .test can never receive email.
  const emailWorks = !data.inboundEmail.endsWith(".test");

  const connectWhatsApp = () =>
    run("whatsapp", "whatsapp", async () => {
      const result = meta.whatsappLiveMode ? await runWhatsAppEmbeddedSignup(meta) : { code: "demo-embedded-signup-code" };
      const { displayPhone } = await post<{ displayPhone: string }>("/whatsapp/connect", result);
      return `${displayPhone} is connected.`;
    });

  return (
    <div className="animate-fade-in max-w-3xl">
      <div className="mb-5">
        <h1 className="page-title">Integrations</h1>
        <p className="page-subtitle">Connect the places your leads come from and your posts go to.</p>
      </div>

      {demoMode && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 mb-4 text-sm text-amber-900">
          <p className="font-semibold">Demo mode is on</p>
          <p className="mt-0.5">
            Facebook, Instagram and YouTube are only pretend here, so posts aren't really published.
            {meta.whatsappLiveMode ? " WhatsApp is real, and messages do reach people." : " WhatsApp is pretend too."}
          </p>
        </div>
      )}

      <div className="space-y-4">
        <IntegrationCard title="WhatsApp" about="Sends buyers property details, visit confirmations and follow-ups from your own business number." connected={whatsapp.connected}>
          {noteFor("whatsapp")}
          {whatsapp.connected && (
            <Rows
              rows={[
                { label: "Your number", value: whatsapp.displayPhone },
                ...messages.map(([name, { status }]) => ({
                  label: `${MESSAGES[name] ?? readable(name.replace(/_v\d+$/, ""))} message`,
                  value: <span className={`badge ${APPROVAL[status]?.badge ?? "bg-slate-100 text-slate-600"}`}>{APPROVAL[status]?.label ?? readable(status)}</span>
                }))
              ]}
            />
          )}
          {messages.some(([, m]) => m.status === "PENDING") && <p className="text-sm text-slate-600">WhatsApp checks each message before it can be sent. This can take a day or so.</p>}
          {messages.some(([, m]) => m.status === "REJECTED") && <p className="text-sm text-slate-600">WhatsApp turned down a message, so it won't be sent. Contact support to get it fixed.</p>}
          {canManage ? (
            <>
              <button type="button" disabled={busy !== null} onClick={() => void connectWhatsApp()} className={`${whatsapp.connected ? "btn-secondary" : "btn-primary"} min-h-[44px]`}>
                {busy === "whatsapp" ? "Connecting…" : whatsapp.connected ? "Connect again or change number" : "Connect WhatsApp"}
              </button>
              <TokenForm
                fields={[
                  { name: "wabaId", label: "WhatsApp Business account ID" },
                  { name: "phoneNumberId", label: "Phone number ID" },
                  { name: "accessToken", label: "Access token", secret: true }
                ]}
                busy={busy !== null}
                onSave={(values) => run("whatsapp", "token", async () => `${(await post<{ displayPhone: string }>("/whatsapp/connect-token", values)).displayPhone} is connected.`)}
              />
            </>
          ) : (
            !whatsapp.connected && askAdmin
          )}
        </IntegrationCard>

        <div ref={facebookCard} className="scroll-mt-20">
          <IntegrationCard title="Facebook and Instagram" about="Publishes your posts, and brings in leads from your ads and messages. One sign-in covers both." connected={facebookOn}>
            {noteFor("facebook")}
            {pending && (
              <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <h3 className="text-sm font-semibold text-slate-900">{pending.pages.length === 1 ? "Your page" : "Which page is for this business?"}</h3>
                <ul className="mt-2 divide-y divide-slate-200">
                  {pending.pages.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0 text-sm">
                        <span className="block font-medium text-slate-900 break-words">{p.name}</span>
                        <span className="block text-slate-600 break-words">{p.instagramUsername ? `With Instagram @${p.instagramUsername}` : "No Instagram linked"}</span>
                      </span>
                      <button
                        type="button"
                        disabled={busy !== null}
                        aria-label={`Use ${p.name}`}
                        className="btn-primary btn-sm min-h-[40px]"
                        onClick={() => void connectPage(pending.token, p.id)}
                      >
                        {busy === p.id ? "Connecting…" : "Use this page"}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {facebookOn && (
              <Rows
                rows={[
                  { label: "Facebook posts", value: nameOf("META_PAGE") ?? off },
                  { label: "Instagram posts", value: nameOf("INSTAGRAM") ?? off },
                  { label: "Leads from ads", value: leads.pageIds.length > 0 ? "On" : off }
                ]}
              />
            )}
            {facebookOn && !account("INSTAGRAM") && <p className="text-sm text-slate-600">To add Instagram, make it a business account, link it to your Facebook page, then connect again.</p>}
            {canManage ? (
              <>
                {demoMode ? (
                  <p className="text-sm text-slate-600">Facebook sign-in doesn't open in demo mode.</p>
                ) : (
                  // A normal link: the browser has to follow Facebook's own pages and come back.
                  <a href={`${base}/meta/oauth/start`} className={`${facebookOn ? "btn-secondary" : "btn-primary"} min-h-[44px]`}>
                    {facebookOn ? "Connect again or change page" : "Connect with Facebook"}
                  </a>
                )}
                {!facebookOn && !demoMode && <p className="text-sm text-slate-600">You need to be an admin of the Facebook page.</p>}
              </>
            ) : (
              !facebookOn && askAdmin
            )}
            {leads.pageIds.length > 0 && (canManage || leads.forms.length > 0) && (
              <AdForms
                data={data}
                canManage={canManage}
                busy={busy !== null}
                onSave={(formId, pageId, listingId) =>
                  run("facebook", "form", async () => {
                    await post("/meta/lead-forms", { formId, pageId, listingId });
                    return "Form linked. New leads from it will show this property.";
                  })
                }
                onRemove={(formId) =>
                  void run("facebook", "form", async () => {
                    await apiFetch(`${base}/meta/lead-forms/${encodeURIComponent(formId)}`, { method: "DELETE", body: "{}" });
                    return "Form removed. Its leads will still arrive, but without a property.";
                  })
                }
              />
            )}
            {canManage && (
              <TokenForm
                choices={[
                  { id: "LEADS", label: "Leads from ads" },
                  { id: "META_PAGE", label: "Facebook posts" },
                  { id: "INSTAGRAM", label: "Instagram posts" }
                ]}
                fields={[
                  { name: "id", label: "Page ID, or Instagram account ID" },
                  { name: "token", label: "Access token", secret: true }
                ]}
                busy={busy !== null}
                onSave={({ id, token }, choice) =>
                  run("facebook", "token", async () => {
                    if (choice === "LEADS") await post("/meta/pages", { pageId: id, pageAccessToken: token });
                    else await post("/social-accounts", { provider: choice, externalAccountId: id, accessToken: token });
                    return "Saved.";
                  })
                }
              />
            )}
          </IntegrationCard>
        </div>

        <IntegrationCard title="YouTube" about="Uploads the videos from your posts to your channel." connected={Boolean(account("YOUTUBE"))}>
          {noteFor("youtube")}
          {account("YOUTUBE") && <Rows rows={[{ label: "Your channel", value: nameOf("YOUTUBE") }]} />}
          {!account("YOUTUBE") &&
            (!demoMode ? (
              <p className="text-sm text-slate-600">Signing in to YouTube isn't ready yet. For now, download the video from your post and upload it to YouTube yourself.</p>
            ) : canManage ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void run("youtube", "youtube", async () => `${(await post<{ channelTitle: string }>("/youtube/connect", { code: "demo-google-oauth-code" })).channelTitle} is connected.`)}
                className="btn-primary min-h-[44px]"
              >
                {busy === "youtube" ? "Connecting…" : "Connect a pretend channel"}
              </button>
            ) : (
              askAdmin
            ))}
        </IntegrationCard>

        <IntegrationCard title="99acres, MagicBricks and Housing.com" about="Forward the lead emails these sites send you to this address, and each one is added to your leads.">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 break-all min-w-0">{data.inboundEmail}</p>
            <CopyButton text={data.inboundEmail} label="Copy address" className="btn-secondary min-h-[44px]" />
          </div>
          {emailWorks ? (
            <p className="text-sm text-slate-600 max-w-prose">Tip: set up automatic forwarding in your email, so you don't have to forward each one.</p>
          ) : (
            <p className="text-sm text-amber-900 bg-amber-50 rounded-lg px-3 py-2">This address can't receive email yet, because the app's email hasn't been set up.</p>
          )}
        </IntegrationCard>
      </div>
    </div>
  );
}

function IntegrationsSkeleton() {
  return (
    <div className="animate-fade-in max-w-3xl">
      <div className="skeleton h-7 w-32 mb-6" />
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-40" />
        ))}
      </div>
    </div>
  );
}

export default function IntegrationsPage() {
  return (
    <Shell>
      <Suspense fallback={<IntegrationsSkeleton />}>
        <IntegrationsBody />
      </Suspense>
    </Shell>
  );
}
