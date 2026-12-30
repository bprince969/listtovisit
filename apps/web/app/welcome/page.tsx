"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "../../lib/api.ts";
import { useAuth } from "../../lib/auth-context.tsx";
import { CopyButton, ErrorNote } from "../../components/listing-ui.tsx";

/** First sign-in: the agent names their agency, which creates it and its public site. */
export default function WelcomePage() {
  const auth = useAuth();
  const router = useRouter();
  const [name, setName] = useState("");
  const [agentDisplayName, setAgentDisplayName] = useState("");
  const [agentPhone, setAgentPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [siteUrl, setSiteUrl] = useState<string | null>(null);

  const elsewhere = auth.loading ? null : !auth.signedIn ? "/login" : auth.orgs.length > 0 && !siteUrl && !saving ? "/" : null;
  useEffect(() => {
    if (elsewhere) router.replace(elsewhere);
  }, [elsewhere, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const result = await apiFetch<{ siteUrl: string }>("/api/orgs", { method: "POST", body: JSON.stringify({ name, agentDisplayName, agentPhone }) });
      setSiteUrl(result.siteUrl);
      await auth.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!siteUrl && (auth.loading || elsewhere)) return null;

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-slate-50">
      <div className="card p-6 w-full max-w-md space-y-5">
        {siteUrl ? (
          <>
            <div role="status">
              <h1 className="page-title">Your site is ready</h1>
              <p className="text-sm text-slate-600 mt-1">Every property you add appears here.</p>
            </div>
            <p className="text-base break-all">{siteUrl.replace(/^https?:\/\//, "")}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => router.push("/listings/new")} className="btn-primary min-h-[44px]">Add your first property</button>
              <CopyButton text={siteUrl} className="btn-secondary min-h-[44px]" />
            </div>
            <p className="text-sm text-slate-600">When a buyer asks for a call, the voice agent rings them. Your first 10 minutes of calls are free.</p>
          </>
        ) : (
          <>
            <div>
              <h1 className="page-title">Set up your agency</h1>
              <p className="text-sm text-slate-600 mt-1">Buyers see these on your property site.</p>
            </div>
            <form onSubmit={submit} className="space-y-4">
              <label className="block">
                <span className="field-label">Agency name</span>
                <input className="field min-h-[44px]" required minLength={2} maxLength={80} autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="block">
                <span className="field-label">Your name (optional)</span>
                <input className="field min-h-[44px]" maxLength={80} autoComplete="name" value={agentDisplayName} onChange={(e) => setAgentDisplayName(e.target.value)} />
              </label>
              <label className="block">
                <span className="field-label">WhatsApp number for buyers (optional)</span>
                <input className="field min-h-[44px]" type="tel" maxLength={20} autoComplete="tel" value={agentPhone} onChange={(e) => setAgentPhone(e.target.value)} />
              </label>
              {error && <ErrorNote>{error}</ErrorNote>}
              <button type="submit" disabled={saving} className="btn-primary w-full min-h-[48px]">{saving ? "Creating…" : "Create my site"}</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
