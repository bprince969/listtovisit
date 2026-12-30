import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { AppQueues } from "../queues/ports.ts";
import { ingestLead } from "./ingest-lead.ts";

function eqId(id: string) {
  return eq(schema.leads.id, id);
}

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";

let db: Database;
let orgId: string;
let listingId: string;
let dialQueue: InMemoryQueue<{ leadId: string; orgId: string }>;
let queues: AppQueues;

beforeAll(async () => {
  db = createDb(DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  dialQueue = new InMemoryQueue();
  queues = {
    dial: dialQueue,
    metaFetchLead: new InMemoryQueue(),
    callWatchdog: new InMemoryQueue(),
    postCall: new InMemoryQueue(),
    whatsapp: new InMemoryQueue(),
    generatePostAssets: new InMemoryQueue(),
    publishPostChannel: new InMemoryQueue()
  };

  const [org] = await insertRows(db, schema.organizations, { name: `Test Org ${randomUUID()}`, slug: `test-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
  orgId = org!.id;

  const [listing] = await insertRows(db, schema.listings, {
    orgId,
    slug: `listing-${randomUUID()}`,
    projectName: "Lakeview Residences",
    city: "Pune",
    locality: "Hinjewadi",
    priceMinPaise: 8_500_000_00,
    priceMaxPaise: 12_000_000_00,
    address: "Hinjewadi Phase 2, Pune"
  });
  listingId = listing!.id;
});

describe("ingestLead", () => {
  it("rejects an invalid phone number", async () => {
    const result = await ingestLead(db, queues, {
      orgId,
      rawPhone: "12345",
      source: "MANUAL",
      sourceRef: randomUUID(),
      listingId
    });
    expect(result).toEqual({ outcome: "INVALID_PHONE", reason: "BAD_LENGTH" });
    expect(dialQueue.jobs).toHaveLength(0);
  });

  it("ingests a new lead and enqueues a dial job", async () => {
    const result = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543210",
      name: "Rahul",
      source: "MICROSITE",
      sourceRef: randomUUID(),
      listingId
    });
    expect(result.outcome).toBe("INGESTED");
    if (result.outcome !== "INGESTED") throw new Error("unreachable");
    expect(result.dialed).toBe(true);
    expect(dialQueue.jobs).toHaveLength(1);
    expect(dialQueue.jobs[0]!.data.leadId).toBe(result.leadId);

    const [lead] = await db.select().from(schema.leads).where(eqId(result.leadId));
    expect(lead!.status).toBe("QUEUED");
  });

  it("dedupes by (org, phone): same phone across two sources is one lead, name/email/listing merge rules apply", async () => {
    const first = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543211",
      name: "Original Name",
      source: "MICROSITE",
      sourceRef: randomUUID(),
      listingId
    });
    expect(first.outcome).toBe("INGESTED");
    if (first.outcome !== "INGESTED") throw new Error("unreachable");

    // Mark it IN_CALL so the second ingest doesn't re-dial and we can inspect merge behaviour cleanly.
    await db.update(schema.leads).set({ status: "WARM_FOLLOW_UP" }).where(eqId(first.leadId));

    const [otherListing] = await insertRows(db, schema.listings, {
      orgId,
      slug: `listing-${randomUUID()}`,
      projectName: "Hilltop Towers",
      city: "Pune",
      locality: "Baner",
      priceMinPaise: 9_000_000_00,
      priceMaxPaise: 13_000_000_00,
      address: "Baner, Pune"
    });

    const second = await ingestLead(db, queues, {
      orgId,
      rawPhone: "+91 98765-43211",
      name: "Ignored New Name",
      email: "new-email@example.com",
      source: "MANUAL",
      sourceRef: randomUUID(),
      listingId: otherListing!.id
    });
    expect(second.outcome).toBe("INGESTED");
    if (second.outcome !== "INGESTED") throw new Error("unreachable");
    expect(second.leadId).toBe(first.leadId);

    const [lead] = await db.select().from(schema.leads).where(eqId(first.leadId));
    expect(lead!.name).toBe("Original Name"); // kept
    expect(lead!.email).toBe("new-email@example.com"); // filled since it was null
    expect(lead!.listingId).toBe(otherListing!.id); // listing always updates
  });

  it("is idempotent on (org, source, source_ref): a repeated webhook delivery is a no-op", async () => {
    const sourceRef = randomUUID();
    const first = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543212",
      source: "META_LEAD_AD",
      sourceRef,
      listingId
    });
    expect(first.outcome).toBe("INGESTED");

    const second = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543212",
      source: "META_LEAD_AD",
      sourceRef,
      listingId
    });
    expect(second).toEqual({ outcome: "DUPLICATE" });
    expect(dialQueue.jobs).toHaveLength(1); // only the first ingest dialed
  });

  it("does not auto-dial a number on the DND list", async () => {
    const phone = "9876543213";
    const normalized = "+919876543213";
    await db.insert(schema.dndNumbers).values({ orgId, phone: normalized, reason: "test" });

    const result = await ingestLead(db, queues, {
      orgId,
      rawPhone: phone,
      source: "MICROSITE",
      sourceRef: randomUUID(),
      listingId
    });
    expect(result.outcome).toBe("INGESTED");
    if (result.outcome !== "INGESTED") throw new Error("unreachable");
    expect(result.dialed).toBe(false);
    expect(dialQueue.jobs).toHaveLength(0);

    const [lead] = await db.select().from(schema.leads).where(eqId(result.leadId));
    expect(lead!.status).toBe("NEW");
  });

  it("does not re-dial a lead already in an active call-related status", async () => {
    const first = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543214",
      source: "MICROSITE",
      sourceRef: randomUUID(),
      listingId
    });
    if (first.outcome !== "INGESTED") throw new Error("unreachable");
    await db.update(schema.leads).set({ status: "IN_CALL" }).where(eqId(first.leadId));

    const second = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543214",
      source: "MANUAL",
      sourceRef: randomUUID(),
      listingId
    });
    expect(second.outcome).toBe("INGESTED");
    if (second.outcome !== "INGESTED") throw new Error("unreachable");
    expect(second.dialed).toBe(false);
    expect(dialQueue.jobs).toHaveLength(1); // still just the first dial
  });

  it("does not re-dial a lead contacted within the last 6 hours", async () => {
    const first = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543215",
      source: "MICROSITE",
      sourceRef: randomUUID(),
      listingId
    });
    if (first.outcome !== "INGESTED") throw new Error("unreachable");
    await db
      .update(schema.leads)
      .set({ status: "WARM_FOLLOW_UP", lastContactedAt: new Date(Date.now() - 60 * 60 * 1000) })
      .where(eqId(first.leadId));

    const second = await ingestLead(db, queues, {
      orgId,
      rawPhone: "9876543215",
      source: "MANUAL",
      sourceRef: randomUUID(),
      listingId
    });
    if (second.outcome !== "INGESTED") throw new Error("unreachable");
    expect(second.dialed).toBe(false);
  });
});
