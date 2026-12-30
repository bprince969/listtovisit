import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { schema, type Call, type Database, type Lead } from "@pt/db";

export const ANALYTICS_PERIODS = ["7d", "30d", "13w", "12m"] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
// India has no daylight saving, so its days are always this far from UTC's.
const IST_MS = 5.5 * 60 * 60 * 1000;

/** Start of each bar in the leads chart, as India dates (YYYY-MM-DD). The first is where the period begins. */
export function periodBuckets(period: AnalyticsPeriod, now: Date): string[] {
  const today = new Date(now.getTime() + IST_MS);
  const [y, m, d] = [today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()];
  const date = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
  if (period === "12m") return Array.from({ length: 12 }, (_, i) => date(y, m - 11 + i, 1));
  // Weeks end today, so the latest one is never part-empty.
  if (period === "13w") return Array.from({ length: 13 }, (_, i) => date(y, m, d - 6 - 7 * (12 - i)));
  const days = period === "7d" ? 7 : 30;
  return Array.from({ length: days }, (_, i) => date(y, m, d - (days - 1) + i));
}

export interface Analytics {
  leads: { total: number; previous: number; spoke: number; booked: number; visited: number };
  trend: Array<{ from: string; leads: number }>;
  bySource: Array<{ source: Lead["source"]; leads: number; booked: number }>;
  calls: { finished: number; answered: number; minutes: number; results: Array<{ result: NonNullable<Call["outcome"]> | "ANSWERED" | "NO_ANSWER" | "FAILED"; calls: number }> };
}

/** Leads are followed from the period they arrived in, so a visit counts towards the lead's period, not its own. */
export async function getAnalytics(db: Database, orgId: string, period: AnalyticsPeriod, now = new Date()): Promise<Analytics> {
  const { leads, calls } = schema;
  const buckets = periodBuckets(period, now);
  const since = new Date(new Date(`${buckets[0]}T00:00:00Z`).getTime() - IST_MS);
  // As long as the period so far, so a part-finished day or month is compared fairly.
  const previousSince = new Date(2 * since.getTime() - now.getTime());
  const inPeriod = and(eq(leads.orgId, orgId), gte(leads.createdAt, since));

  // Table names are written out: drizzle leaves them off columns here, and "id" would then mean the inner table's.
  const booked = sql`exists (select 1 from site_visits v where v.lead_id = leads.id)`;
  const visited = sql`exists (select 1 from site_visits v where v.lead_id = leads.id and v.status = 'COMPLETED')`;
  // A visit can be booked on a call whose result never arrived.
  const spoke = sql`(${booked} or exists (select 1 from calls c where c.lead_id = leads.id and c.status = 'COMPLETED' and not (c.outcome <=> 'NO_CONVERSATION')))`;
  const day = sql<string>`date_format(${leads.createdAt} + interval 330 minute, '%Y-%m-%d')`;
  const result = sql<Analytics["calls"]["results"][number]["result"]>`case when ${calls.status} = 'COMPLETED' then coalesce(${calls.outcome}, 'ANSWERED') else ${calls.status} end`;
  const count = sql<number>`count(*)`;

  const [bySource, byDay, [previous], results] = await Promise.all([
    db
      .select({
        source: leads.source,
        leads: count,
        spoke: sql<number>`count(case when ${spoke} then 1 end)`,
        booked: sql<number>`count(case when ${booked} then 1 end)`,
        visited: sql<number>`count(case when ${visited} then 1 end)`
      })
      .from(leads)
      .where(inPeriod)
      .groupBy(leads.source),
    db.select({ day, leads: count }).from(leads).where(inPeriod).groupBy(sql`1`),
    db
      .select({ leads: count })
      .from(leads)
      .where(and(eq(leads.orgId, orgId), gte(leads.createdAt, previousSince), lt(leads.createdAt, since))),
    db
      .select({ result, calls: count, minutes: sql<number>`cast(coalesce(sum(ceil(${calls.durationSeconds} / 60)), 0) as signed)`, answered: sql<number>`count(case when ${calls.status} = 'COMPLETED' then 1 end)` })
      .from(calls)
      .where(and(eq(calls.orgId, orgId), gte(calls.createdAt, since), inArray(calls.status, ["COMPLETED", "NO_ANSWER", "FAILED"])))
      .groupBy(sql`1`)
  ]);

  const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);
  return {
    leads: {
      total: sum(bySource, (r) => r.leads),
      previous: previous?.leads ?? 0,
      spoke: sum(bySource, (r) => r.spoke),
      booked: sum(bySource, (r) => r.booked),
      visited: sum(bySource, (r) => r.visited)
    },
    trend: buckets.map((from, i) => {
      const next = buckets[i + 1];
      return { from, leads: sum(byDay.filter((r) => r.day >= from && (!next || r.day < next)), (r) => r.leads) };
    }),
    bySource: bySource.map((r) => ({ source: r.source, leads: r.leads, booked: r.booked })).sort((a, b) => b.leads - a.leads || a.source.localeCompare(b.source)),
    calls: {
      finished: sum(results, (r) => r.calls),
      answered: sum(results, (r) => r.answered),
      minutes: sum(results, (r) => r.minutes),
      results: results.map((r) => ({ result: r.result, calls: r.calls })).sort((a, b) => b.calls - a.calls || a.result.localeCompare(b.result))
    }
  };
}
