import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, createDb, deleteRows, insertIfNew, insertRows, schema, updateRows, upsertRow, type Database } from "@pt/db";
import { credit, debit, placeHold } from "./wallet/ledger.ts";
import { recordViewAction } from "./listings/listing-views.ts";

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
  const [org] = await insertRows(db, schema.organizations, { name: "Db", slug: `Db-${randomUUID()}`, inboundEmailToken: randomUUID() });
  orgIds.push(org!.id);
  return org!;
}
const wallet = (orgId: string) => db.query.walletAccounts.findFirst({ where: (w, { eq: eqc }) => eqc(w.orgId, orgId) });
const account = (orgId: string, phoneNumberId: string) => ({ orgId, wabaId: "w", phoneNumberId, displayPhone: "1", encryptedAccessToken: "x" });

describe("what MySQL does differently", () => {
  it("adds up every charge and top-up made to one new wallet at the same moment", async () => {
    const org = await newOrg();
    await Promise.all(
      Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? debit(db, org.id, 100, "WHATSAPP_CHARGE", `${org.id}-${i}`) : credit(db, org.id, 1000, "TOPUP", `${org.id}-${i}`)))
    );
    expect((await wallet(org.id))!.balancePaise).toBe(20 * 1000 - 10 * 100);
  });

  it("never reserves more than the balance when calls start together", async () => {
    const org = await newOrg();
    await credit(db, org.id, 1000, "TOPUP", org.id);
    const holds = await Promise.all(Array.from({ length: 12 }, (_, i) => placeHold(db, org.id, 300, `${org.id}-h${i}`)));
    expect(holds.filter((h) => h.ok)).toHaveLength(3);
    expect((await wallet(org.id))!.heldPaise).toBe(900);
  });

  it("lets only one of several callers claim a row", async () => {
    const org = await newOrg();
    const [lead] = await insertRows(db, schema.leads, { orgId: org.id, phone: "+910000000301", source: "MANUAL" });
    const won = await Promise.all(Array.from({ length: 8 }, () => updateRows(db, schema.leads, { status: "QUEUED" }, and(eq(schema.leads.id, lead!.id), eq(schema.leads.status, "NEW")))));
    expect(won.filter((rows) => rows.length === 1)).toHaveLength(1);
  });

  it("refuses to change another agency's row that shares a different unique value", async () => {
    const [a, b] = [await newOrg(), await newOrg()];
    const number = randomUUID();
    await upsertRow(db, schema.whatsappAccounts, account(a.id, number), { match: ["orgId"], set: { wabaId: "w" } });
    await expect(upsertRow(db, schema.whatsappAccounts, account(b.id, number), { match: ["orgId"], set: { encryptedAccessToken: "stolen" } })).rejects.toThrow();
    const [row] = await db.select().from(schema.whatsappAccounts).where(eq(schema.whatsappAccounts.phoneNumberId, number));
    expect(row).toMatchObject({ orgId: a.id, encryptedAccessToken: "x" });
  });

  it("makes one row when the same thing is saved twice at once", async () => {
    const email = `${randomUUID()}@test.invalid`;
    const users = await Promise.all(Array.from({ length: 8 }, () => upsertRow(db, schema.users, { email }, { match: ["email"], set: { email } })));
    expect(new Set(users.map((u) => u.id)).size).toBe(1);
    expect(await deleteRows(db, schema.users, eq(schema.users.email, email))).toBe(1);
  });

  it("treats capital letters as different, and keeps Hindi, emoji and exact times", async () => {
    const org = await newOrg();
    const at = new Date("2026-12-30T18:45:12.345Z");
    const event = { orgId: org.id, type: "T", source: "S", createdAt: at, payload: { text: "नमस्ते 🏠", list: [1, { a: null }] } };
    const [lead] = await insertRows(db, schema.leads, { orgId: org.id, phone: "+910000000302", source: "MANUAL" });
    expect(await insertIfNew(db, schema.leadEvents, { ...event, leadId: lead!.id, sourceRef: "wamid.AbC" })).toBe(true);
    expect(await insertIfNew(db, schema.leadEvents, { ...event, leadId: lead!.id, sourceRef: "wamid.aBc" })).toBe(true);
    expect(await insertIfNew(db, schema.leadEvents, { ...event, leadId: lead!.id, sourceRef: "wamid.AbC" })).toBe(false);
    const [saved] = await db.select().from(schema.leadEvents).where(eq(schema.leadEvents.createdAt, at));
    expect(saved).toMatchObject({ createdAt: at, payload: event.payload });
  });

  it("keeps every action when a buyer taps several things at once", async () => {
    const org = await newOrg();
    const [listing] = await insertRows(db, schema.listings, { orgId: org.id, slug: randomUUID(), projectName: "P", city: "Pune", locality: "Baner", address: "x", priceMinPaise: 1, priceMaxPaise: 30_000_000_000_00 });
    expect(listing).toMatchObject({ photoUrls: [], priceMaxPaise: 30_000_000_000_00, active: true });
    const visitorId = randomUUID();
    const [view] = await insertRows(db, schema.listingViews, { orgId: org.id, listingId: listing!.id, visitorId, source: "DIRECT" });
    await Promise.all((["PHOTOS", "MAP", "VIDEO", "MAP", "TOUR"] as const).map((a) => recordViewAction(db, view!.id, visitorId, a)));
    const [after] = await db.select().from(schema.listingViews).where(eq(schema.listingViews.id, view!.id));
    expect([...after!.actions].sort()).toEqual(["MAP", "PHOTOS", "TOUR", "VIDEO"]);
  });
});
