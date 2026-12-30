import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, type NewCall, type NewLead, insertRows } from "@pt/db";
import { getAnalytics, periodBuckets } from "./analytics.ts";

// 1:30 am on 10 March in India, but still 9 March in UTC.
const NOW = new Date("2026-03-09T20:00:00Z");

describe("periodBuckets", () => {
  it("uses India dates and ends with the current day, week or month", () => {
    expect(periodBuckets("7d", NOW)).toEqual(["2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10"]);
    expect(periodBuckets("30d", NOW)[0]).toBe("2026-02-09");
    const weeks = periodBuckets("13w", NOW);
    expect([weeks.length, weeks[0], weeks[12]]).toEqual([13, "2025-12-10", "2026-03-04"]);
    const months = periodBuckets("12m", NOW);
    expect([months.length, months[0], months[11]]).toEqual([12, "2025-04-01", "2026-03-01"]);
  });
});

describe("getAnalytics", () => {
  let db: Database;
  const orgIds: string[] = [];
  beforeAll(() => {
    db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
  });
  afterAll(async () => {
    for (const id of orgIds) await db.delete(schema.organizations).where(eq(schema.organizations.id, id));
    await closeDb();
  });

  async function newOrg() {
    const [org] = await insertRows(db, schema.organizations, { name: "Analytics", slug: `analytics-${randomUUID()}`, inboundEmailToken: randomUUID() });
    orgIds.push(org!.id);
    return org!.id;
  }
  let phone = 0;
  async function addLead(orgId: string, createdAt: string, source: NewLead["source"]) {
    const [lead] = await insertRows(db, schema.leads, { orgId, phone: `+9100000600${String(phone++).padStart(2, "0")}`, source, createdAt: new Date(createdAt) });
    return lead!;
  }
  const addCall = (orgId: string, leadId: string, createdAt: string, call: Partial<NewCall>) =>
    db.insert(schema.calls).values({ orgId, leadId, attempt: 1, toPhone: "+910000060000", createdAt: new Date(createdAt), ...call });

  it("follows the period's leads, compares with the one before, and ignores other agencies", async () => {
    const orgId = await newOrg();
    const [listing] = await insertRows(db, schema.listings, { orgId, slug: randomUUID(), projectName: "P", city: "Pune", locality: "Baner", address: "x", priceMinPaise: 1, priceMaxPaise: 1 });
    const visit = (leadId: string, status: "SCHEDULED" | "COMPLETED" | "CANCELLED") => db.insert(schema.siteVisits).values({ orgId, leadId, listingId: listing!.id, scheduledAt: NOW, status });

    const today = await addLead(orgId, "2026-03-09T19:00:00Z", "WHATSAPP"); // 12:30 am on the 10th in India
    const first = await addLead(orgId, "2026-03-03T18:30:00Z", "WHATSAPP"); // midnight on the 4th in India
    const manual = await addLead(orgId, "2026-03-08T06:00:00Z", "MANUAL");
    await addLead(orgId, "2026-03-03T18:29:00Z", "MANUAL"); // a minute too early
    const old = await addLead(orgId, "2026-02-20T00:00:00Z", "MANUAL"); // before the previous period too

    // Rescheduled, then came: one booking, one visit.
    await visit(first.id, "CANCELLED");
    await visit(first.id, "COMPLETED");
    await visit(today.id, "SCHEDULED");
    await addCall(orgId, first.id, "2026-03-04T06:00:00Z", { status: "COMPLETED", outcome: "SITE_VISIT_BOOKED", durationSeconds: 61 });
    await addCall(orgId, manual.id, "2026-03-08T07:00:00Z", { status: "NO_ANSWER", durationSeconds: 0 });
    await addCall(orgId, manual.id, "2026-03-08T08:00:00Z", { status: "COMPLETED", outcome: "NO_CONVERSATION", durationSeconds: 5 });
    await addCall(orgId, manual.id, "2026-03-09T08:00:00Z", { status: "DIALING" });
    await addCall(orgId, old.id, "2026-02-20T08:00:00Z", { status: "COMPLETED", durationSeconds: 600 });

    const other = await newOrg();
    await addCall(other, (await addLead(other, "2026-03-09T00:00:00Z", "MANUAL")).id, "2026-03-09T00:00:00Z", { status: "COMPLETED", durationSeconds: 60 });

    const result = await getAnalytics(db, orgId, "7d", NOW);
    expect(result.leads).toEqual({ total: 3, previous: 1, spoke: 2, booked: 2, visited: 1 });
    expect(result.trend.map((t) => t.leads)).toEqual([1, 0, 0, 0, 1, 0, 1]);
    expect(result.bySource).toEqual([
      { source: "WHATSAPP", leads: 2, booked: 2 },
      { source: "MANUAL", leads: 1, booked: 0 }
    ]);
    expect(result.calls).toMatchObject({ finished: 3, answered: 2, minutes: 3 });
    expect(result.calls.results).toContainEqual({ result: "NO_ANSWER", calls: 1 });
    expect((await getAnalytics(db, orgId, "12m", NOW)).leads.total).toBe(5);
  });

  it("is all zeros for a new agency", async () => {
    const result = await getAnalytics(db, await newOrg(), "13w", NOW);
    expect(result.leads).toEqual({ total: 0, previous: 0, spoke: 0, booked: 0, visited: 0 });
    expect(result.trend).toHaveLength(13);
    expect(result.calls).toEqual({ finished: 0, answered: 0, minutes: 0, results: [] });
  });
});
