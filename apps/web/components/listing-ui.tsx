"use client";

import { useState } from "react";
import type { Listing } from "../lib/listings.ts";

export function CopyButton({ text, label = "Copy link", ariaLabel, className = "btn-secondary btn-sm" }: { text: string; label?: string; ariaLabel?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1800);
  }
  return (
    <button type="button" onClick={copy} aria-label={ariaLabel} className={className}>
      <span role="status">{state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label}</span>
    </button>
  );
}

type Availability = Pick<Listing, "active" | "soldAt">;
export type ListingGroup = "available" | "sold" | "hidden";
export const listingGroup = (l: Availability): ListingGroup => (l.soldAt ? "sold" : l.active ? "available" : "hidden");

const GROUP_LABELS: Record<ListingGroup, string> = { available: "Available", sold: "Sold", hidden: "Hidden" };

/** For people who can see a property but not change it. */
export function ListingStatusBadge({ listing }: { listing: Availability }) {
  const group = listingGroup(listing);
  return <span className={`badge ${group === "available" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{GROUP_LABELS[group]}</span>;
}

/** On: buyers can see it. Off: sold, or hidden if it was never marked sold. */
export function AvailabilitySwitch({ listing, disabled, onChange }: { listing: Pick<Listing, "projectName" | "active" | "soldAt">; disabled?: boolean; onChange: (sold: boolean) => void }) {
  const group = listingGroup(listing);
  const available = group === "available";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={available}
      aria-label={`${listing.projectName} is available`}
      disabled={disabled}
      onClick={() => onChange(available)}
      className="inline-flex items-center gap-2.5 min-h-[44px] text-sm font-medium text-slate-900 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60"
    >
      <span className={`flex w-11 h-[26px] p-[3px] rounded-full transition-colors ${available ? "bg-brand-600 justify-end" : "bg-slate-500 justify-start"}`}>
        <span className="w-5 h-5 rounded-full bg-white" />
      </span>
      {GROUP_LABELS[group]}
    </button>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
      {children}
    </p>
  );
}
