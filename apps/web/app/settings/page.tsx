"use client";

import Link from "next/link";
import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from "react";
import Shell from "../../components/Shell.tsx";
import { ErrorNote } from "../../components/listing-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch, ApiError } from "../../lib/api.ts";

interface Settings {
  name: string;
  callingWindowStart: string;
  callingWindowEnd: string;
  visitWindowStart: string;
  visitWindowEnd: string;
  closingManagerName: string | null;
  closingManagerPhone: string | null;
  agentPersonaName: string;
  autoFollowUps: boolean;
  brandColor: string;
  agentDisplayName: string | null;
  agentPhone: string | null;
  tagline: string | null;
}
const KEYS: Array<keyof Settings> = [
  "name", "callingWindowStart", "callingWindowEnd", "visitWindowStart", "visitWindowEnd", "closingManagerName", "closingManagerPhone",
  "agentPersonaName", "autoFollowUps", "brandColor", "agentDisplayName", "agentPhone", "tagline"
];
type TextKey = Exclude<keyof Settings, "autoFollowUps">;

const FOLLOW_UP_NOTES: Record<string, string> = {
  PENDING: "WhatsApp is checking the follow-up message. Follow-up calls work now, and messages start once it's approved.",
  REJECTED: "WhatsApp turned down the follow-up message, so buyers will only get follow-up calls.",
  NO_ACCOUNT: "WhatsApp isn't connected, so buyers will only get follow-up calls. You can connect it in Integrations.",
  FAILED: "We couldn't send the follow-up message to WhatsApp for approval. We'll try again the next time you save here. Follow-up calls still work."
};

/** An empty box and "never filled in" are the same thing. */
const same = (a: Settings[keyof Settings], b: Settings[keyof Settings]) => (a ?? "") === (b ?? "");

function Section({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className="card p-5 min-w-0">
      <h2 className="section-title">{title}</h2>
      <p className="text-sm text-slate-600 mt-0.5 max-w-prose">{about}</p>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Logo({ src, name, color }: { src: string | null; name: string; color: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="Your logo" className="w-14 h-14 rounded-xl object-contain bg-white border border-slate-200 shrink-0" />
  ) : (
    <span aria-hidden className="w-14 h-14 rounded-xl grid place-items-center text-lg font-bold text-white shrink-0" style={{ background: color }}>
      {name.trim().split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase()}
    </span>
  );
}

function SettingsBody() {
  const { selectedOrgId, roleForSelectedOrg, refresh } = useAuth();
  const base = `/api/orgs/${selectedOrgId}`;
  const canEdit = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";
  const [saved, setSaved] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"save" | "logo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [followUpNote, setFollowUpNote] = useState<string | null>(null);

  function show(org: Settings & { logoUrl: string | null }) {
    const settings = Object.fromEntries(KEYS.map((k) => [k, org[k]])) as unknown as Settings;
    setSaved(settings);
    setForm(settings);
    setLogoUrl(org.logoUrl);
  }

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    let retry: ReturnType<typeof setTimeout>;
    setForm(null);
    async function load() {
      try {
        const { org } = await apiFetch<{ org: Settings & { logoUrl: string | null } }>(base);
        if (!current) return;
        show(org);
        setFailed(false);
      } catch {
        if (!current) return;
        setFailed(true);
        retry = setTimeout(load, 5_000);
      }
    }
    void load();
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [selectedOrgId, base]);

  if (!form || !saved) return failed ? <ErrorNote>Couldn't load your settings. Trying again…</ErrorNote> : <SettingsSkeleton />;

  const changes = KEYS.filter((k) => !same(form[k], saved[k]));
  const set = (change: Partial<Settings>) => {
    setForm({ ...form, ...change });
    setJustSaved(false);
    setError(null);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    setBusy("save");
    setError(null);
    try {
      const body: Partial<Settings> = Object.fromEntries(changes.map((k) => [k, form[k]]));
      // Sent every time it's on, so a follow-up message still waiting at WhatsApp gets checked again.
      if (form.autoFollowUps) body.autoFollowUps = true;
      const { followUpTemplate } = await apiFetch<{ followUpTemplate?: string }>(base, { method: "PATCH", body: JSON.stringify(body) });
      setFollowUpNote(FOLLOW_UP_NOTES[followUpTemplate ?? ""] ?? null);
      setSaved(form);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 4_000);
      // Phone numbers and spaces are tidied when saved, so show what was stored.
      const fresh = await apiFetch<{ org: Settings & { logoUrl: string | null } }>(base).catch(() => null);
      if (fresh) show(fresh.org);
      if (changes.includes("name")) void refresh();
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : "That didn't save. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function changeLogo(action: () => Promise<string | null>) {
    if (busy) return;
    setBusy("logo");
    setLogoError(null);
    try {
      setLogoUrl(await action());
    } catch (err) {
      setLogoError(err instanceof ApiError && err.status < 500 ? err.message : "Couldn't change the logo. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const uploadLogo = (file: File) =>
    changeLogo(async () => {
      const data = new FormData();
      data.append("file", file);
      // Not apiFetch: the browser has to set the multipart content type itself.
      const response = await fetch(`${base}/logo`, { method: "POST", body: data, credentials: "include" });
      const body = (await response.json().catch(() => ({}))) as { logoUrl?: string; error?: string };
      if (!response.ok || !body.logoUrl) throw new ApiError(response.status === 413 ? "That picture is too big. Use one under 20 MB." : (body.error ?? "Couldn't change the logo."), response.status);
      return body.logoUrl;
    });

  const text = (key: TextKey, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <label className="block min-w-0">
      <span className="field-label">{label}</span>
      <input className="field min-h-[44px]" value={form[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} {...props} />
      {hint && <span className="block text-sm text-slate-600 mt-1">{hint}</span>}
    </label>
  );
  const phone = { type: "tel", maxLength: 20 } as const;
  const time = { type: "time", required: true } as const;

  return (
    <div className="animate-fade-in max-w-3xl">
      <div className="mb-5">
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle">
          How your agency looks to buyers, and how the AI caller works. To add people or change your plan, go to{" "}
          <Link href="/wallet" className="link">Plan & minutes</Link>.
        </p>
      </div>
      {!canEdit && <p className="text-sm text-slate-700 bg-slate-100 rounded-lg px-4 py-3 mb-4">Only the owner and admins can change settings.</p>}

      <form onSubmit={save}>
        <fieldset disabled={!canEdit} className="space-y-4 min-w-0">
          <Section title="Your agency" about="Buyers see this on your listing site and on your posts. Posts you've already made stay as they are.">
            <div className="flex flex-wrap items-center gap-4">
              <Logo src={logoUrl} name={form.name} color={form.brandColor} />
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <label className={`btn-secondary min-h-[44px] cursor-pointer focus-within:ring-2 focus-within:ring-brand-500/40 ${busy ? "opacity-60 pointer-events-none" : ""}`}>
                    {busy === "logo" ? "Saving…" : logoUrl ? "Change logo" : "Add logo"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy !== null}
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void uploadLogo(file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {logoUrl && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      className="btn-ghost min-h-[44px]"
                      onClick={() =>
                        void changeLogo(async () => {
                          await apiFetch(`${base}/logo`, { method: "DELETE", body: "{}" });
                          return null;
                        })
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
            {logoError && <ErrorNote>{logoError}</ErrorNote>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {text("name", "Agency name", { required: true, minLength: 2, maxLength: 80 })}
              {text("tagline", "Tagline", { maxLength: 120, placeholder: "Homes in Baner and Wakad" })}
              {text("agentDisplayName", "Your name", { maxLength: 80 }, "Shown on your posts. If it's empty, we use the agency name.")}
              {text("agentPhone", "Phone number for buyers", phone, "Shown on your posts. Buyers also message it on WhatsApp until you connect your own number.")}
            </div>
            <label className="inline-flex items-center gap-3 min-h-[44px] text-sm font-medium text-slate-800">
              <input type="color" className="h-10 w-14 rounded-lg border border-slate-200 cursor-pointer" value={form.brandColor} onChange={(e) => set({ brandColor: e.target.value })} />
              Your colour
            </label>
          </Section>

          <Section title="AI caller" about="Calls new leads for you. A lead who arrives outside these hours is called when they next start.">
            {text("agentPersonaName", "The name it uses on calls", { required: true, maxLength: 40 })}
            <fieldset>
              <legend className="field-label">When it may call buyers</legend>
              <div className="grid grid-cols-2 gap-4">
                {text("callingWindowStart", "From", time)}
                {text("callingWindowEnd", "Until", time)}
              </div>
            </fieldset>
            <fieldset>
              <legend className="field-label">When it may book site visits</legend>
              <div className="grid grid-cols-2 gap-4">
                {text("visitWindowStart", "From", time)}
                {text("visitWindowEnd", "Until", time)}
              </div>
            </fieldset>
          </Section>

          <Section title="Visit alerts" about="This person gets a WhatsApp message whenever the AI caller books a site visit.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {text("closingManagerName", "Name", { maxLength: 80 })}
              {text("closingManagerPhone", "WhatsApp number", phone, saved.closingManagerPhone ? undefined : "Nobody gets alerts until you add a number.")}
            </div>
          </Section>

          <Section title="Automatic follow-ups" about="Keeps in touch with buyers who were interested but haven't booked a visit.">
            <label className="flex items-center gap-3 min-h-[44px] text-sm font-medium text-slate-900">
              <input type="checkbox" className="checkbox" checked={form.autoFollowUps} onChange={(e) => set({ autoFollowUps: e.target.checked })} />
              Follow up with interested buyers
            </label>
            <ol className="text-sm text-slate-700 space-y-1.5">
              <li><span className="font-medium text-slate-900">After 1 day:</span> a WhatsApp message</li>
              <li><span className="font-medium text-slate-900">2 days later:</span> a call from the AI caller</li>
              <li><span className="font-medium text-slate-900">4 days after that:</span> a last WhatsApp message</li>
            </ol>
            <p className="text-sm text-slate-600 max-w-prose">
              Buyers who asked to be called back get a call the next day. It stops when they book a visit or say no. The calls use your minutes. Turning this on only affects calls made from now on.
            </p>
            {followUpNote && <p role="status" className="text-sm text-amber-900 bg-amber-50 rounded-lg px-3 py-2">{followUpNote}</p>}
          </Section>
        </fieldset>

        {canEdit && (changes.length > 0 || justSaved || error) && (
          <div className="sticky bottom-20 md:bottom-4 z-20 mt-4 card shadow-popover p-3 space-y-3">
            {error && <ErrorNote>{error}</ErrorNote>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className={`text-sm font-medium pl-2 ${changes.length === 0 ? "text-emerald-700" : "text-slate-800"}`}>{changes.length === 0 ? "Saved" : "You have unsaved changes"}</p>
              {changes.length > 0 && (
                <div className="flex gap-2">
                  <button type="button" disabled={busy !== null} onClick={() => { setForm(saved); setError(null); }} className="btn-ghost min-h-[44px]">
                    Undo
                  </button>
                  <button type="submit" disabled={busy !== null} className="btn-primary min-h-[44px]">
                    {busy === "save" ? "Saving…" : "Save changes"}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="animate-fade-in max-w-3xl">
      <div className="skeleton h-7 w-28 mb-6" />
      <div className="space-y-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="skeleton h-56" />
        ))}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Shell>
      <SettingsBody />
    </Shell>
  );
}
