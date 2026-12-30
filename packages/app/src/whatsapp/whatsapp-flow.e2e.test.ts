import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { FakeWhatsAppProvider, TEMPLATE_NAMES } from "@pt/integrations";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { AppQueues } from "../queues/ports.ts";
import { credit, newLedgerRef } from "../wallet/ledger.ts";
import { connectWhatsAppAccount } from "./connect.ts";
import { handleInboundButtonReply, handleInboundTextMessage, handleStatusUpdate } from "./inbound.ts";
import { processQueuedWhatsappMessage } from "./send-queued.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";
const env = {
  TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
  WA_TEMPLATE_LANGUAGE: "en",
  PUBLIC_BASE_URL: "http://localhost:4000",
  WA_UTILITY_PRICE_PAISE: 35,
  WA_MARKETING_PRICE_PAISE: 88
};

let db: Database;
let whatsapp: FakeWhatsAppProvider;
let dialQueue: InMemoryQueue<{ leadId: string; orgId: string }>;
let queues: AppQueues;

beforeAll(async () => {
  db = createDb(DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  whatsapp = new FakeWhatsAppProvider();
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
});

async function setupOrgListingLead() {
  const [org] = await insertRows(db, schema.organizations, { name: `WA Org ${randomUUID()}`, slug: `wa-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
  const [listing] = await insertRows(db, schema.listings, {
    orgId: org!.id,
    slug: `listing-${randomUUID()}`,
    projectName: "Hilltop Towers",
    city: "Pune",
    locality: "Baner",
    priceMinPaise: 900_000_00,
    priceMaxPaise: 1_300_000_00,
    address: "Baner Road, Pune",
    brochureUrl: "https://example.com/brochure.pdf",
    lat: 18.5597,
    lng: 73.7797
  });
  const [lead] = await insertRows(db, schema.leads, { orgId: org!.id, listingId: listing!.id, phone: "+919876533301", name: "Sana Shaikh", source: "MICROSITE", status: "WARM_FOLLOW_UP" });
  await credit(db, org!.id, 1_000_00, "TOPUP", newLedgerRef("wa-e2e-topup"));
  return { org: org!, listing: listing!, lead: lead! };
}

describe("Milestone 3 WhatsApp flow (fake provider)", () => {
  it("connects a broker's WhatsApp account and creates the 3 templates", async () => {
    const [org] = await insertRows(db, schema.organizations, { name: `Connect Org ${randomUUID()}`, slug: `connect-org-${randomUUID()}`, inboundEmailToken: randomUUID() });

    const result = await connectWhatsAppAccount(db, whatsapp, env, org!.id, "fake-embedded-signup-code");

    expect(result.displayPhone).toBe("+919800000000");
    expect(Object.keys(result.templates).sort()).toEqual(
      [TEMPLATE_NAMES.propertyPack, TEMPLATE_NAMES.siteVisitConfirmed, TEMPLATE_NAMES.managerVisitBooked].sort()
    );
    expect(result.templates[TEMPLATE_NAMES.propertyPack]!.status).toBe("APPROVED");

    const [account] = await db.select().from(schema.whatsappAccounts).where(eq(schema.whatsappAccounts.orgId, org!.id));
    expect(account!.phoneNumberId).toBeTruthy();
    expect(account!.encryptedAccessToken).not.toContain("fake-access-token"); // stored encrypted
  });

  it("sends the visit-confirmation template with the correct name, params, and a dynamic quick-reply payload, without using minutes", async () => {
    const { org, listing, lead } = await setupOrgListingLead();
    await connectWhatsAppAccount(db, whatsapp, env, org.id, "fake-code");

    const [call] = await insertRows(db, schema.calls, { orgId: org.id, leadId: lead.id, status: "COMPLETED", attempt: 1, toPhone: lead.phone });
    const [visit] = await insertRows(db, schema.siteVisits, { orgId: org.id, leadId: lead.id, listingId: listing.id, callId: call!.id, scheduledAt: new Date(Date.now() + 86400000), status: "SCHEDULED" });
    const [message] = await insertRows(db, schema.whatsappMessages, { orgId: org.id, leadId: lead.id, callId: call!.id, toPhone: lead.phone, kind: "VISIT_CONFIRMATION", template: TEMPLATE_NAMES.siteVisitConfirmed, category: "UTILITY", status: "QUEUED" });

    const result = await processQueuedWhatsappMessage(db, whatsapp, env, message!.id);
    expect(result.sent).toBe(true);

    expect(whatsapp.sent).toHaveLength(1);
    const sentPayload = whatsapp.sent[0]!.payload as { templateName: string; bodyParams: string[]; buttonPayloads?: Array<{ index: number; payload: string }> };
    expect(sentPayload.templateName).toBe(TEMPLATE_NAMES.siteVisitConfirmed);
    expect(sentPayload.bodyParams[0]).toBe("Sana");
    expect(sentPayload.bodyParams[1]).toBe("Hilltop Towers");
    expect(sentPayload.buttonPayloads).toEqual([{ index: 0, payload: `SEND_LOCATION:${lead.id}` }]);

    const [wallet] = await db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, org.id));
    expect(wallet!.balancePaise).toBe(1_000_00);

    const [messageAfter] = await db.select().from(schema.whatsappMessages).where(eq(schema.whatsappMessages.id, message!.id));
    expect(messageAfter!.status).toBe("SENT");
    expect(visit).toBeDefined();
  });

  it("opens the service window on a quick-reply tap: sends the brochure document and the location pin, without using minutes", async () => {
    const { org, lead } = await setupOrgListingLead();
    await connectWhatsAppAccount(db, whatsapp, env, org.id, "fake-code");

    const result = await handleInboundButtonReply(db, queues, whatsapp, env, `PACK_MORE:${lead.id}`);
    expect(result.handled).toBe(true);

    const kinds = whatsapp.sent.map((s) => s.kind).sort();
    expect(kinds).toEqual(["document", "location"]);

    const [wallet] = await db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, org.id));
    expect(wallet!.balancePaise).toBe(1_000_00);

    const messages = await db.select().from(schema.whatsappMessages).where(eq(schema.whatsappMessages.leadId, lead.id));
    expect(messages.map((m) => m.kind).sort()).toEqual(["BROCHURE_DOCUMENT", "LOCATION_PIN"]);
  });

  it("updates message status from an inbound delivery-status webhook event", async () => {
    const { org, lead } = await setupOrgListingLead();
    const waMessageId = `wamid.${randomUUID()}`;
    const [message] = await insertRows(db, schema.whatsappMessages, { orgId: org.id, leadId: lead.id, toPhone: lead.phone, waMessageId, kind: "PROPERTY_PACK", status: "SENT" });

    await handleStatusUpdate(db, { id: waMessageId, status: "delivered", recipient_id: lead.phone });
    const [after] = await db.select().from(schema.whatsappMessages).where(eq(schema.whatsappMessages.id, message!.id));
    expect(after!.status).toBe("DELIVERED");

    await handleStatusUpdate(db, { id: waMessageId, status: "failed", recipient_id: lead.phone, errors: [{ code: 131026, title: "Not a WhatsApp user" }] });
    const [afterFailed] = await db.select().from(schema.whatsappMessages).where(eq(schema.whatsappMessages.id, message!.id));
    expect(afterFailed!.status).toBe("FAILED");
    expect(afterFailed!.error).toBe("Not a WhatsApp user");
  });

  it("creates a new lead and queues a dial job from a first-time inbound WhatsApp message", async () => {
    const [org] = await insertRows(db, schema.organizations, { name: `Cold WA Org ${randomUUID()}`, slug: `cold-wa-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
    await connectWhatsAppAccount(db, whatsapp, env, org!.id, "fake-code");
    const [account] = await db.select().from(schema.whatsappAccounts).where(eq(schema.whatsappAccounts.orgId, org!.id));

    await handleInboundTextMessage(
      db,
      queues,
      whatsapp,
      env,
      account!.phoneNumberId,
      { id: `wamid.${randomUUID()}`, from: "919876501234", type: "text", text: { body: "Hi, interested in the property" } },
      "Rahul Test"
    );

    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.orgId, org!.id));
    expect(lead!.phone).toBe("+919876501234");
    expect(lead!.name).toBe("Rahul Test");
    expect(lead!.source).toBe("WHATSAPP");
    expect(lead!.status).toBe("QUEUED");
    expect(dialQueue.jobs).toHaveLength(1);
    expect(dialQueue.jobs[0]!.data.leadId).toBe(lead!.id);
  });

  it("captures the ad referral when a chat is opened from a Click-to-WhatsApp ad", async () => {
    const [org] = await insertRows(db, schema.organizations, { name: `Ad WA Org ${randomUUID()}`, slug: `ad-wa-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
    await connectWhatsAppAccount(db, whatsapp, env, org!.id, "fake-code");
    const [account] = await db.select().from(schema.whatsappAccounts).where(eq(schema.whatsappAccounts.orgId, org!.id));

    await handleInboundTextMessage(db, queues, whatsapp, env, account!.phoneNumberId, {
      id: `wamid.${randomUUID()}`,
      from: "919876501235",
      type: "text",
      text: { body: "Hi" },
      referral: { source_type: "ad", source_id: "ad-123", headline: "2BHK in Hinjewadi" }
    });

    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.orgId, org!.id));
    expect(lead!.attribution).toMatchObject({ adId: "ad-123" });
  });

  it("logs a WHATSAPP_INBOUND event (not a second lead) for a later message from an already-known lead", async () => {
    const { org, lead } = await setupOrgListingLead();
    await connectWhatsAppAccount(db, whatsapp, env, org.id, "fake-code");
    const [account] = await db.select().from(schema.whatsappAccounts).where(eq(schema.whatsappAccounts.orgId, org.id));

    const waFrom = lead.phone.replace("+", ""); // Meta sends wa_id as raw digits, no "+"
    await handleInboundTextMessage(db, queues, whatsapp, env, account!.phoneNumberId, {
      id: `wamid.${randomUUID()}`,
      from: waFrom,
      type: "text",
      text: { body: "Still interested, can you call back?" }
    });

    const leadsForOrg = await db.select().from(schema.leads).where(eq(schema.leads.orgId, org.id));
    expect(leadsForOrg).toHaveLength(1); // no duplicate lead created

    const events = await db.select().from(schema.leadEvents).where(eq(schema.leadEvents.leadId, lead.id));
    expect(events.map((e) => e.type)).toContain("WHATSAPP_INBOUND");
  });
});
