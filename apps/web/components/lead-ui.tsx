import { PhoneIcon } from "./icons.tsx";

export const LEAD_STATUSES: Record<string, { label: string; badge: string }> = {
  NEW: { label: "New", badge: "bg-brand-50 text-brand-700" },
  QUEUED: { label: "Waiting for AI call", badge: "bg-brand-50 text-brand-700" },
  DIALING: { label: "Calling now", badge: "bg-amber-50 text-amber-800" },
  IN_CALL: { label: "On a call", badge: "bg-amber-50 text-amber-800" },
  HOT_SITE_VISIT_BOOKED: { label: "Visit booked", badge: "bg-emerald-50 text-emerald-700" },
  WARM_FOLLOW_UP: { label: "Interested", badge: "bg-orange-50 text-orange-700" },
  UNREACHABLE: { label: "No answer", badge: "bg-slate-100 text-slate-600" },
  INVALID_NUMBER: { label: "Wrong number", badge: "bg-slate-100 text-slate-600" },
  COLD_BUDGET_MISMATCH: { label: "Budget doesn't match", badge: "bg-slate-100 text-slate-600" },
  NOT_INTERESTED: { label: "Not interested", badge: "bg-slate-100 text-slate-600" },
  DO_NOT_CALL: { label: "Do not call", badge: "bg-rose-50 text-rose-700" }
};

/** Every status belongs to exactly one group, so the counts add up to the total. */
export const LEAD_GROUPS = [
  { id: "new", label: "New", statuses: ["NEW", "QUEUED", "DIALING", "IN_CALL"] },
  { id: "visit", label: "Visit booked", statuses: ["HOT_SITE_VISIT_BOOKED"] },
  { id: "interested", label: "Interested", statuses: ["WARM_FOLLOW_UP"] },
  { id: "unreached", label: "Not reached", statuses: ["UNREACHABLE", "INVALID_NUMBER"] },
  { id: "closed", label: "Closed", statuses: ["COLD_BUDGET_MISMATCH", "NOT_INTERESTED", "DO_NOT_CALL"] }
];

const SOURCES: Record<string, string> = {
  META_LEAD_AD: "Facebook or Instagram ad",
  WHATSAPP: "WhatsApp",
  MICROSITE: "Listing site",
  PORTAL_99ACRES: "99acres",
  PORTAL_MAGICBRICKS: "MagicBricks",
  PORTAL_HOUSING: "Housing.com",
  PORTAL_OTHER: "Property portal",
  MANUAL: "Added by you"
};

/** For codes without their own wording: "NO_ANSWER" becomes "No answer". */
export function readable(code: string): string {
  const words = code.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export const sourceLabel = (source: string) => SOURCES[source] ?? readable(source);

export function LeadStatusBadge({ status }: { status: string }) {
  const known = LEAD_STATUSES[status];
  return <span className={`badge whitespace-nowrap ${known?.badge ?? "bg-slate-100 text-slate-600"}`}>{known?.label ?? readable(status)}</span>;
}

export const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function timeAgo(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return days === 1 ? "yesterday" : `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Lets the broker contact the buyer themselves. Nothing for people who asked not to be contacted. */
export function ContactButtons({ lead }: { lead: { name: string | null; phone: string; status: string } }) {
  if (lead.status === "DO_NOT_CALL" || lead.status === "INVALID_NUMBER") return null;
  const who = lead.name ?? lead.phone;
  return (
    <>
      <a href={`tel:${lead.phone}`} aria-label={`Call ${who}`} className="btn-secondary btn-sm min-h-[40px]">
        <PhoneIcon width={14} height={14} />
        Call
      </a>
      <a href={`https://wa.me/${lead.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${who}`} className="btn-secondary btn-sm min-h-[40px]">
        WhatsApp
      </a>
    </>
  );
}
