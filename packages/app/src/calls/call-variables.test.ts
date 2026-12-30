import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, insertRows } from "@pt/db";
import { buildOutboundCallVariables } from "./call-variables.ts";
import { resolveCall } from "./resolve-call.ts";

let db: Database;
beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
});
afterAll(async () => {
  await closeDb();
});

async function setup() {
  const [org] = await insertRows(db, schema.organizations, { name: "Vars", slug: randomUUID(), inboundEmailToken: randomUUID() });
  const [listing] = await insertRows(db, schema.listings, { orgId: org!.id, slug: randomUUID(), projectName: "Flat", city: "Mohali", locality: "Sector 67", address: "x", priceMinPaise: 45_00_000_00, priceMaxPaise: 45_00_000_00 });
  return { org: org!, listing: listing! };
}

describe("what the voice agent is told", () => {
  it("describes only facts the listing has, and gives today's date", async () => {
    const { org, listing } = await setup();
    const vars = buildOutboundCallVariables(org, listing, { id: "l", name: "Rahul" });
    expect(vars.property_details).toMatch(/^Location: Sector 67, Mohali\. Price: 45 .*Visit timings: /);
    expect(vars.property_details).not.toMatch(/RERA|Carpet|Configurations|Highlights|undefined|false/);
    expect(vars.today).toMatch(/^[A-Z][a-z]+day, \d{4}-\d{2}-\d{2}$/);
    expect(buildOutboundCallVariables(org, null, { id: "l", name: null }).property_details).toBe("");
  });

  it("finds the open call however the phone number is written", async () => {
    const { org } = await setup();
    const digits = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const phone = `+91${digits}`;
    const [lead] = await insertRows(db, schema.leads, { orgId: org.id, phone, source: "MANUAL" });
    const [call] = await insertRows(db, schema.calls, { orgId: org.id, leadId: lead!.id, status: "DIALING", attempt: 1, toPhone: phone });
    for (const form of [phone, `91${digits}`, digits]) expect((await resolveCall(db, { phone: form }))?.id).toBe(call!.id);
  });
});
