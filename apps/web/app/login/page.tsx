"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/api.ts";
import { SparkleIcon } from "../../components/icons.tsx";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [demoLink, setDemoLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await apiFetch<{ ok: boolean; demoLink?: string }>("/api/auth/request-link", {
        method: "POST",
        body: JSON.stringify({ email })
      });
      setSent(true);
      setDemoLink(result.demoLink ?? null);
    } catch {
      setError("Could not send the sign-in link. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50 relative overflow-hidden">
      <div className="pointer-events-none absolute -top-32 -left-24 h-96 w-96 rounded-full bg-brand-200/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -right-24 h-96 w-96 rounded-full bg-brand-300/30 blur-3xl" />

      <div className="w-full max-w-sm relative animate-slide-up">
        <div className="flex flex-col items-center mb-6">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-brand-400 to-brand-600 flex items-center justify-center shadow-lg shadow-brand-600/30 mb-3">
            <SparkleIcon width={20} height={20} className="text-white" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">ListToVisit</h1>
          <p className="text-sm text-slate-500 mt-1 text-center">AI sales automation for real estate brokers</p>
        </div>

        <div className="card p-6">
          {!sent ? (
            <>
              <h2 className="text-sm font-semibold text-slate-900 mb-1">Sign in or create your account</h2>
              <p className="text-xs text-slate-500 mb-4">We'll email you a link. No password needed. If you're new, you'll set up your agency next.</p>
              <form onSubmit={submit} className="space-y-3">
                <div>
                  <label className="field-label">Email address</label>
                  <input
                    type="email"
                    required
                    placeholder="you@broker.com"
                    className="field"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
                  {submitting ? (
                    <>
                      <span className="h-3.5 w-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                      Sending…
                    </>
                  ) : (
                    "Send sign-in link"
                  )}
                </button>
                {error && <p className="text-xs text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">{error}</p>}
              </form>
            </>
          ) : (
            <div className="text-sm space-y-3 animate-fade-in">
              <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-1">✓</div>
              <p className="font-medium text-slate-900">Check your inbox</p>
              <p className="text-slate-500 text-sm">We sent a sign-in link to <span className="font-medium text-slate-700">{email}</span> (or Mailpit at :8025 in dev).</p>
              {demoLink && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                  <p className="text-xs text-amber-800 mb-2 font-medium">Demo mode — click directly:</p>
                  <a href={demoLink} className="text-xs text-brand-700 break-all underline underline-offset-2">
                    {demoLink}
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
