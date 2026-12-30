import { and, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { schema, type Database, insertRows } from "@pt/db";

/** Page loads this close together count as one visit. */
const SAME_VISIT_MS = 30 * 60 * 1000;
export const INSIGHT_DAYS = 14;

export const VIEW_ACTIONS = ["PHOTOS", "MAP", "BROCHURE", "TOUR", "VIDEO", "WHATSAPP"] as const;
export type ViewAction = (typeof VIEW_ACTIONS)[number];

export type ViewSource = "WHATSAPP" | "INSTAGRAM" | "FACEBOOK" | "YOUTUBE" | "GOOGLE" | "OTHER" | "DIRECT";

/** Where a visit came from: the link's own utm_source first, then the referring site. */
export function resolveViewSource(utmSource?: string | null, referrer?: string | null): ViewSource {
  const from = (text: string): ViewSource | null =>
    /whatsapp|wa\.me/.test(text) ? "WHATSAPP"
    : /instagram/.test(text) || text === "ig" ? "INSTAGRAM"
    : /facebook|fb\.(com|me)/.test(text) || text === "fb" ? "FACEBOOK"
    : /youtu/.test(text) ? "YOUTUBE"
    : /google/.test(text) ? "GOOGLE"
    : null;
  const utm = utmSource?.trim().toLowerCase();
  if (utm) return from(utm) ?? "OTHER";
  const ref = referrer?.trim().toLowerCase();
  if (!ref) return "DIRECT";
  let host = ref;
  try {
    host = new URL(ref).host;
  } catch {
    // Not a URL; match on the raw text.
  }
  return from(host) ?? "OTHER";
}

export interface RecordViewInput {
  listingId: string;
  /** Random id from the buyer's cookie. Says nothing about who they are. */
  visitorId: string;
  source: ViewSource;
  /** From a personal link (?r=) that we sent to this lead. */
  linkLeadId?: string | null;
}

/** Counts a visit. Returns null when there is no such listing on show. */
export async function recordListingView(db: Database, input: RecordViewInput): Promise<{ viewId: string } | null> {
  const listing = await db.query.listings.findFirst({
    columns: { id: true, orgId: true, active: true, soldAt: true },
    where: (l, { eq: eqc }) => eqc(l.id, input.listingId)
  });
  if (!listing || (!listing.active && !listing.soldAt)) return null;

  const views = schema.listingViews;
  // Whoever this browser already identified itself as wins over the link: links get forwarded.
  const [known] = await db
    .select({ leadId: views.leadId })
    .from(views)
    .where(and(eq(views.orgId, listing.orgId), eq(views.visitorId, input.visitorId), isNotNull(views.leadId)))
    .orderBy(desc(views.viewedAt))
    .limit(1);
  let leadId = known?.leadId ?? null;
  if (!leadId && input.linkLeadId) {
    const lead = await db.query.leads.findFirst({
      columns: { id: true },
      where: (l, { and: andc, eq: eqc }) => andc(eqc(l.id, input.linkLeadId!), eqc(l.orgId, listing.orgId))
    });
    leadId = lead?.id ?? null;
  }

  const [recent] = await db
    .select({ id: views.id })
    .from(views)
    .where(and(eq(views.listingId, listing.id), eq(views.visitorId, input.visitorId), gt(views.lastSeenAt, new Date(Date.now() - SAME_VISIT_MS))))
    .limit(1);
  if (recent) {
    await db.update(views).set({ lastSeenAt: new Date(), ...(leadId ? { leadId } : {}) }).where(eq(views.id, recent.id));
    return { viewId: recent.id };
  }

  const [view] = await insertRows(db, views, { orgId: listing.orgId, listingId: listing.id, visitorId: input.visitorId, leadId, source: input.source });
  return { viewId: view!.id };
}

export async function recordViewAction(db: Database, viewId: string, visitorId: string, action: ViewAction): Promise<void> {
  const views = schema.listingViews;
  await db.transaction(async (tx) => {
    const [view] = await tx.select({ actions: views.actions }).from(views).where(and(eq(views.id, viewId), eq(views.visitorId, visitorId))).for("update");
    if (!view || view.actions.includes(action)) return;
    await tx.update(views).set({ actions: [...view.actions, action], lastSeenAt: new Date() }).where(eq(views.id, viewId));
  });
}

/** After an enquiry we know who this browser belongs to, so their earlier visits get their name too. */
export async function linkVisitorToLead(db: Database, orgId: string, visitorId: string, leadId: string): Promise<void> {
  const views = schema.listingViews;
  await db.update(views).set({ leadId }).where(and(eq(views.orgId, orgId), eq(views.visitorId, visitorId), isNull(views.leadId)));
}

const since = () => new Date(Date.now() - INSIGHT_DAYS * 86_400_000);

/** Visitors and enquiries per listing over the last 14 days, for the listings table. */
export async function getListingCounts(db: Database, orgId: string): Promise<Map<string, { visitors: number; enquiries: number }>> {
  const views = schema.listingViews;
  const events = schema.leadEvents;
  const eventListing = sql<string | null>`json_unquote(json_extract(${events.payload}, '$.listingId'))`;
  const [visitors, enquiries] = await Promise.all([
    db
      .select({ listingId: views.listingId, n: sql<number>`count(distinct ${views.visitorId})` })
      .from(views)
      .where(and(eq(views.orgId, orgId), gt(views.viewedAt, since())))
      .groupBy(views.listingId),
    db
      .select({ listingId: eventListing, n: sql<number>`count(distinct ${events.leadId})` })
      .from(events)
      .where(and(eq(events.orgId, orgId), eq(events.type, "INQUIRY"), gt(events.createdAt, since())))
      .groupBy(eventListing)
  ]);
  const counts = new Map<string, { visitors: number; enquiries: number }>();
  const at = (id: string) => counts.get(id) ?? counts.set(id, { visitors: 0, enquiries: 0 }).get(id)!;
  for (const v of visitors) at(v.listingId).visitors = v.n;
  for (const e of enquiries) if (e.listingId) at(e.listingId).enquiries = e.n;
  return counts;
}

export async function getListingInsights(db: Database, orgId: string, listingId: string) {
  const views = schema.listingViews;
  const leads = schema.leads;
  const events = schema.leadEvents;
  const scope = and(eq(views.orgId, orgId), eq(views.listingId, listingId), gt(views.viewedAt, since()));
  const istDay = sql<string>`date_format(${views.viewedAt} + interval 330 minute, '%Y-%m-%d')`;

  const [totals, returning, byDay, bySource, people, counts, actions] = await Promise.all([
    db
      .select({ visitors: sql<number>`count(distinct ${views.visitorId})`, known: sql<number>`count(distinct ${views.leadId})`, anonymous: sql<number>`count(distinct case when ${views.leadId} is null then ${views.visitorId} end)` })
      .from(views)
      .where(scope),
    db.select({ visitorId: views.visitorId }).from(views).where(scope).groupBy(views.visitorId).having(sql`count(*) > 1`),
    db.select({ day: istDay, visitors: sql<number>`count(distinct ${views.visitorId})` }).from(views).where(scope).groupBy(istDay),
    db.select({ source: views.source, visitors: sql<number>`count(distinct ${views.visitorId})` }).from(views).where(scope).groupBy(views.source).orderBy(desc(sql`2`)),
    db
      .select({
        leadId: leads.id,
        name: leads.name,
        phone: leads.phone,
        visits: sql<number>`count(*)`,
        lastSeenAt: sql<string>`date_format(max(${views.lastSeenAt}), '%Y-%m-%dT%H:%i:%sZ')`,
        enquired: sql<boolean>`exists (select 1 from ${events} where ${events.leadId} = ${leads.id} and ${events.type} = 'INQUIRY' and json_unquote(json_extract(${events.payload}, '$.listingId')) = ${listingId})`.mapWith(Boolean)
      })
      .from(views)
      .innerJoin(leads, eq(leads.id, views.leadId))
      .where(scope)
      .groupBy(leads.id, leads.name, leads.phone)
      .orderBy(desc(sql`max(${views.lastSeenAt})`))
      .limit(50),
    getListingCounts(db, orgId),
    db.select({ leadId: views.leadId, actions: views.actions }).from(views).where(and(scope, isNotNull(views.leadId))).orderBy(views.viewedAt)
  ]);

  const visitorsByDay = new Map(byDay.map((d) => [d.day, d.visitors]));
  const days = Array.from({ length: INSIGHT_DAYS }, (_, i) => {
    const day = new Date(Date.now() - (INSIGHT_DAYS - 1 - i) * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    return { day, visitors: visitorsByDay.get(day) ?? 0 };
  });

  return {
    visitors: totals[0]?.visitors ?? 0,
    known: totals[0]?.known ?? 0,
    anonymous: totals[0]?.anonymous ?? 0,
    returning: returning.length,
    enquiries: counts.get(listingId)?.enquiries ?? 0,
    days,
    sources: bySource,
    people: people.map((p) => ({ ...p, actions: [...new Set(actions.filter((a) => a.leadId === p.leadId).flatMap((a) => a.actions))] }))
  };
}
