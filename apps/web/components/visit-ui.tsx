export const VISIT_STATUSES: Record<string, { label: string; badge: string }> = {
  SCHEDULED: { label: "Not confirmed", badge: "bg-amber-50 text-amber-800" },
  CONFIRMED: { label: "Confirmed", badge: "bg-emerald-50 text-emerald-700" },
  COMPLETED: { label: "Visited", badge: "bg-brand-50 text-brand-700" },
  NO_SHOW: { label: "Didn't come", badge: "bg-slate-100 text-slate-600" },
  CANCELLED: { label: "Cancelled", badge: "bg-slate-100 text-slate-600" }
};

export type VisitGroup = "upcoming" | "update" | "finished";

// Someone may be late, or still being shown around.
const VISIT_LENGTH_MS = 60 * 60 * 1000;

/** Every visit is in exactly one group. "update" means it's over and nobody has said how it went. */
export function visitGroup(visit: { status: string; scheduledAt: string }): VisitGroup {
  if (visit.status !== "SCHEDULED" && visit.status !== "CONFIRMED") return "finished";
  return new Date(visit.scheduledAt).getTime() + VISIT_LENGTH_MS > Date.now() ? "upcoming" : "update";
}

export function VisitStatusBadge({ status }: { status: string }) {
  const known = VISIT_STATUSES[status];
  return <span className={`badge whitespace-nowrap ${known?.badge ?? "bg-slate-100 text-slate-600"}`}>{known?.label ?? status}</span>;
}

/** "Today, Wed, 30 Dec", or just the date when it isn't close. */
export function dayLabel(iso: string): string {
  const date = new Date(iso);
  const daysFromToday = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / (24 * 60 * 60 * 1000));
  const text = date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: Math.abs(daysFromToday) > 180 ? "numeric" : undefined });
  const near = { "-1": "Yesterday", "0": "Today", "1": "Tomorrow" }[String(daysFromToday)];
  return near ? `${near}, ${text}` : text;
}
