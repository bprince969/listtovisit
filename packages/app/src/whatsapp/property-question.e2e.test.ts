import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, insertRows } from "@pt/db";
import { FakeVoiceProvider, FakeWhatsAppProvider, type WhatsAppInboundMessage } from "@pt/integrations";
import { handleBookSiteVisit, handleSearchListings, handleSendPropertyPack } from "../calls/sarvam-handlers.ts";
import { processPostCall } from "../calls/post-call.ts";
import { dialLead } from "../calls/dial-service.ts";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { DialJobData } from "../queues/jobs.ts";
import type { AppQueues } from "../queues/ports.ts";
import { credit, newLedgerRef } from "../wallet/ledger.ts";
import { connectWhatsAppAccount } from "./connect.ts";
import { handleInboundTextMessage } from "./inbound.ts";
import { PROPERTY_ANSWER_WAIT_MS } from "./property-question.ts";
import { processQueuedWhatsappMessage } from "./send-queued.ts";

const env = {
  TOKEN_ENCRYPTION_KEY: "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=",
  WA_TEMPLATE_LANGUAGE: "en",
  PUBLIC_BASE_URL: "http://localhost:4000",
  WA_UTILITY_PRICE_PAISE: 35,
  WA_MARKETING_PRICE_PAISE: 88,
  CALL_HOLD_MINUTES: 5,
  SARVAM_LIVE_MODE: false
};
const FROM = "919876507777";

let db: Database;
let whatsapp: FakeWhatsAppProvider;
let dial: InMemoryQueue<DialJobData>;
let queues: AppQueues;

beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
});
afterAll(async () => {
  await closeDb();
});
beforeEach(() => {
  whatsapp = new FakeWhatsAppProvider();
  dial = new InMemoryQueue();
  queues = {
    dial,
    metaFetchLead: new InMemoryQueue(),
    callWatchdog: new InMemoryQueue(),
    postCall: new InMemoryQueue(),
    whatsapp: new InMemoryQueue(),
    generatePostAssets: new InMemoryQueue(),
    publishPostChannel: new InMemoryQueue()
  };
});

async function setup() {
  const [org] = await insertRows(db, schema.organizations, { name: "Skyline", slug: `pq-${randomUUID()}`, inboundEmailToken: randomUUID(), callingWindowStart: "00:00", callingWindowEnd: "23:59" });
  const base = { orgId: org!.id, address: "Main Road", configurations: ["3 BHK"] };
  const [lakeview, mohali] = await insertRows(db, schema.listings, [
      { ...base, slug: randomUUID(), projectName: "Lakeview Residences", city: "Pune", locality: "Hinjewadi", priceMinPaise: 85_00_000_00, priceMaxPaise: 1_20_00_000_00 },
      { ...base, slug: randomUUID(), projectName: "3BHK flat in Mohali", city: "Mohali", locality: "Sector 70", priceMinPaise: 60_00_000_00, priceMaxPaise: 70_00_000_00 }
    ]);
  await credit(db, org!.id, 10_000_00, "TOPUP", newLedgerRef("pq"));
  await connectWhatsAppAccount(db, whatsapp, env, org!.id, "code");
  const account = (await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, org!.id) }))!;
  const receive = (message: Partial<WhatsAppInboundMessage>) =>
    handleInboundTextMessage(db, queues, whatsapp, env, account.phoneNumberId, { id: `wamid.${randomUUID()}`, from: FROM, type: "text", ...message });
  const say = (body: string) => receive({ text: { body } });
  const tap = (choice: string) => receive({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: `PROPERTY:${choice}`, title: "x" } } });
  const lead = async () => (await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.orgId, org!.id) }))!;
  const runDial = (i: number) => dialLead(db, queues, new FakeVoiceProvider(), env, dial.jobs[i]!.data.leadId, dial.jobs[i]!.data.expectedDialAttempts);
  return { org: org!, lakeview: lakeview!, mohali: mohali!, receive, say, tap, lead, runDial };
}

describe("asking a WhatsApp buyer which property they mean", () => {
  it("asks with a list Meta will accept, and holds the call for 10 minutes", async () => {
    const t = await setup();
    await t.say("Hi");

    const list = whatsapp.sent.find((s) => s.kind === "list")!.payload as { body: string; buttonText: string; rows: Array<{ title: string; description: string }> };
    expect(list.rows.map((r) => r.title).sort()).toEqual(["3BHK flat in Mohali", "Lakeview Residences", "Something else"]);
    expect(list.rows.every((r) => r.title.length <= 24 && r.description.length <= 72)).toBe(true);
    expect(list.buttonText.length).toBeLessThanOrEqual(20);
    expect(dial.jobs).toHaveLength(1);
    expect(dial.jobs[0]!.opts?.delay).toBe(PROPERTY_ANSWER_WAIT_MS);
  });

  it("calls straight away once they tap a property, and the held call then does nothing", async () => {
    const t = await setup();
    await t.say("Hi");
    await t.tap(t.lakeview.id);

    expect((await t.lead()).listingId).toBe(t.lakeview.id);
    expect(dial.jobs).toHaveLength(2);
    expect(dial.jobs[1]!.opts?.delay).toBeUndefined();
    expect((await t.runDial(1)).status).toBe("DIALED");

    await db.update(schema.leads).set({ status: "QUEUED" }).where(eq(schema.leads.id, (await t.lead()).id));
    expect(await t.runDial(0)).toEqual({ status: "SKIPPED", reason: "ALREADY_DIALED" });
  });

  it("calls straight away on 'Something else', with no property attached", async () => {
    const t = await setup();
    await t.say("Hi");
    await t.tap("OTHER");
    expect((await t.lead()).listingId).toBeNull();
    expect(dial.jobs).toHaveLength(2);
  });

  it("skips the question when the first message names a property", async () => {
    const t = await setup();
    await t.say("Hi, I'm interested in Lakeview Residences!");
    expect((await t.lead()).listingId).toBe(t.lakeview.id);
    expect(whatsapp.sent).toHaveLength(0);
    expect(dial.jobs[0]!.opts?.delay).toBeUndefined();
  });

  it("does not repeat the question, or act twice on a redelivered tap", async () => {
    const t = await setup();
    await t.say("Hi");
    await t.say("Hello?");
    expect(whatsapp.sent.filter((s) => s.kind === "list")).toHaveLength(1);

    const tap = { id: `wamid.${randomUUID()}`, type: "interactive", interactive: { type: "list_reply", list_reply: { id: `PROPERTY:${t.mohali.id}`, title: "x" } } };
    await t.receive(tap);
    await t.receive(tap);
    expect(dial.jobs).toHaveLength(2);
  });

  it("asks a returning lead who still has no property, even during the repeat-call cooldown", async () => {
    const t = await setup();
    await db.insert(schema.leads).values({ orgId: t.org.id, phone: `+${FROM}`, source: "WHATSAPP", status: "WARM_FOLLOW_UP", lastContactedAt: new Date() });
    await t.say("Hi");
    expect(whatsapp.sent.filter((s) => s.kind === "list")).toHaveLength(1);
    expect(dial.jobs).toHaveLength(0);

    await t.tap(t.lakeview.id);
    expect(dial.jobs).toHaveLength(1);
  });

  it("never messages or calls someone who asked not to be contacted", async () => {
    const t = await setup();
    await db.insert(schema.leads).values({ orgId: t.org.id, phone: `+${FROM}`, source: "WHATSAPP", status: "DO_NOT_CALL" });
    await t.say("Hi");
    await t.tap(t.lakeview.id);
    expect(whatsapp.sent).toHaveLength(0);
    expect(dial.jobs).toHaveLength(0);
  });

  it("calls immediately if the question can't be sent", async () => {
    const t = await setup();
    whatsapp.sendListMessage = async () => {
      throw new Error("Meta is down");
    };
    await t.say("Hi");
    expect(dial.jobs.at(-1)!.opts?.delay).toBeUndefined();
    expect(dial.jobs).toHaveLength(2);
  });

  it("lets the agent search listings and book a visit on a call that started with no property", async () => {
    const t = await setup();
    await t.say("Hi");
    const dialed = await t.runDial(0);
    if (dialed.status !== "DIALED") throw new Error("not dialed");
    const ids = { callRef: dialed.callId };
    const visitAt = `${new Date(Date.now() + 2 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}T11:00`;

    const search = await handleSearchListings(db, ids, { propertyType: "3 BHK flat", budget: "70 lakh", location: "Mohali" });
    expect(search.listings).toEqual([{ projectName: "3BHK flat in Mohali" }]);

    expect(await handleBookSiteVisit(db, queues, ids, visitAt)).toMatchObject({ ok: false, reason: "NO_LISTING" });
    expect((await handleBookSiteVisit(db, queues, ids, visitAt, "Mohali flat")).ok).toBe(true);
    expect((await t.lead()).listingId).toBe(t.mohali.id);
  });
});

type TextPayload = { body: string; buttons?: Array<{ id: string; title: string }> };
type ListPayload = { body: string; rows: Array<{ title: string }> };

describe("normal messages while the buyer's 24-hour window is open", () => {
  async function callInProgress() {
    const t = await setup();
    await t.say("Hi, I'm interested in Lakeview Residences!");
    const dialed = await t.runDial(0);
    if (dialed.status !== "DIALED") throw new Error("not dialed");
    return { ...t, ids: { callRef: dialed.callId } };
  }
  const closeWindow = (leadId: string) =>
    db.update(schema.leadEvents).set({ createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000) }).where(eq(schema.leadEvents.leadId, leadId));

  it("sends property details without a template, and says nothing about a missing brochure or location", async () => {
    const t = await callInProgress();
    expect((await handleSendPropertyPack(db, whatsapp, env, t.ids)).ok).toBe(true);
    expect(whatsapp.sent.map((s) => s.kind)).toEqual(["text"]);
    const pack = whatsapp.sent[0]!.payload as TextPayload;
    expect(pack.body).toContain("Lakeview Residences");
    expect(pack.body).toContain(`/t/${t.lakeview.slug}`);
    expect(pack.buttons).toEqual([]);
  });

  it("offers the brochure and location on a button Meta will accept", async () => {
    const t = await callInProgress();
    await db.update(schema.listings).set({ lat: 18.5, lng: 73.7, brochureUrl: "https://example.com/b.pdf" }).where(eq(schema.listings.id, t.lakeview.id));
    await handleSendPropertyPack(db, whatsapp, env, t.ids);
    const [button] = (whatsapp.sent[0]!.payload as TextPayload).buttons!;
    expect(button!.id).toBe(`PACK_MORE:${(await t.lead()).id}`);
    expect(button!.title.length).toBeLessThanOrEqual(20);
  });

  it("uses the template once 24 hours have passed, and for a different phone number", async () => {
    const t = await callInProgress();
    await handleSendPropertyPack(db, whatsapp, env, t.ids, "+919876508888");
    await closeWindow((await t.lead()).id);
    await handleSendPropertyPack(db, whatsapp, env, t.ids);
    expect(whatsapp.sent.map((s) => s.kind)).toEqual(["template", "template"]);
  });

  it("sends the details after the call if the agent didn't, once, and only to interested buyers", async () => {
    const finish = async (outcome: string, agentSent: boolean) => {
      const t = await callInProgress();
      if (agentSent) await handleSendPropertyPack(db, whatsapp, env, t.ids);
      const before = whatsapp.sent.length;
      await db.update(schema.calls).set({ outputs: { call_length: 60, call_outcome: outcome } }).where(eq(schema.calls.id, t.ids.callRef));
      await processPostCall(db, queues, t.ids.callRef);
      const rows = await db.select().from(schema.whatsappMessages).where(eq(schema.whatsappMessages.callId, t.ids.callRef));
      for (const row of rows) await processQueuedWhatsappMessage(db, whatsapp, env, row.id);
      dial.jobs.length = 0;
      return whatsapp.sent.slice(before);
    };
    const sent = await finish("SITE_VISIT_BOOKED", false);
    expect(sent.map((s) => s.kind)).toEqual(["text"]);
    expect((sent[0]!.payload as TextPayload).body).toContain("details for Lakeview Residences");
    expect(await finish("INTERESTED_FOLLOW_UP", true)).toHaveLength(0);
    expect(await finish("NOT_INTERESTED", false)).toHaveLength(0);
  });

  it("confirms a visit with a normal message, but still alerts the manager with a template", async () => {
    const t = await callInProgress();
    const lead = await t.lead();
    await db.insert(schema.siteVisits).values({ orgId: t.org.id, leadId: lead.id, listingId: t.lakeview.id, callId: t.ids.callRef, scheduledAt: new Date(Date.now() + 86_400_000) });
    const base = { orgId: t.org.id, leadId: lead.id, callId: t.ids.callRef, category: "UTILITY", status: "QUEUED" as const };
    const rows = await insertRows(db, schema.whatsappMessages, [
        { ...base, toPhone: lead.phone, kind: "VISIT_CONFIRMATION", template: "site_visit_confirmed_v1" },
        { ...base, toPhone: "+919876509999", kind: "MANAGER_ALERT", template: "manager_visit_booked_v1" }
      ]);
    for (const row of rows) expect((await processQueuedWhatsappMessage(db, whatsapp, env, row.id)).sent).toBe(true);
    expect(whatsapp.sent.map((s) => s.kind)).toEqual(["text", "template"]);
    expect((whatsapp.sent[0]!.payload as TextPayload).body).toContain("Lakeview Residences is confirmed on");
  });
});

describe("a returning buyer who already has a property", () => {
  async function returning(status: "HOT_SITE_VISIT_BOOKED" | "WARM_FOLLOW_UP" | "IN_CALL" | "DO_NOT_CALL") {
    const t = await setup();
    await db.insert(schema.leads).values({ orgId: t.org.id, listingId: t.lakeview.id, phone: `+${FROM}`, source: "WHATSAPP", status, lastContactedAt: new Date() });
    return t;
  }

  it("reminds them of their property and offers the list, without calling", async () => {
    const t = await returning("HOT_SITE_VISIT_BOOKED");
    await t.say("Hi");
    const list = whatsapp.sent[0]!.payload as ListPayload;
    expect(list.body).toContain("You were looking at Lakeview Residences");
    expect(list.rows.map((r) => r.title)).toEqual(["Lakeview Residences", "3BHK flat in Mohali"]); // no call to offer
    expect(dial.jobs).toHaveLength(0);
  });

  it("sends the details when a buyer with a booked visit taps a property, keeping the visit status", async () => {
    const t = await returning("HOT_SITE_VISIT_BOOKED");
    await t.say("Hi");
    await t.tap(t.mohali.id);
    expect(whatsapp.sent.map((s) => s.kind)).toEqual(["list", "text"]);
    expect((whatsapp.sent[1]!.payload as TextPayload).body).toContain("3BHK flat in Mohali");
    expect(dial.jobs).toHaveLength(0);
    expect((await t.lead()).status).toBe("HOT_SITE_VISIT_BOOKED");
  });

  it("calls instead when the buyer can still be called", async () => {
    const t = await returning("WARM_FOLLOW_UP");
    await t.say("Hi");
    expect((whatsapp.sent[0]!.payload as ListPayload).rows.at(-1)!.title).toBe("Something else");
    await t.tap(t.mohali.id);
    expect(dial.jobs).toHaveLength(1);
    expect(whatsapp.sent).toHaveLength(1);
  });

  it("answers a new greeting later, but not every follow-up message", async () => {
    const t = await returning("HOT_SITE_VISIT_BOOKED");
    await t.say("Hi");
    await db.update(schema.leadEvents).set({ createdAt: new Date(Date.now() - 60 * 60 * 1000) }).where(eq(schema.leadEvents.leadId, (await t.lead()).id));
    await t.say("ok, thanks");
    expect(whatsapp.sent).toHaveLength(1);
    await t.say("Hello");
    expect(whatsapp.sent).toHaveLength(2);
  });

  it("stays quiet during a call and for do-not-contact buyers", async () => {
    for (const status of ["IN_CALL", "DO_NOT_CALL"] as const) {
      const t = await returning(status);
      await t.say("Hi");
      await t.tap(t.mohali.id);
    }
    expect(whatsapp.sent).toHaveLength(0);
  });
});
