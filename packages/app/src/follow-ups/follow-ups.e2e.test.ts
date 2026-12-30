import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, type Lead, insertRows } from "@pt/db";
import { encryptSecret, istDateTime } from "@pt/core";
import { FakeVoiceProvider, FakeWhatsAppProvider, TEMPLATE_NAMES, type SendTemplateMessageInput } from "@pt/integrations";
import { dialLead } from "../calls/dial-service.ts";
import { processPostCall } from "../calls/post-call.ts";
import { handleOnEnd, handleOnStart } from "../calls/sarvam-handlers.ts";
import { handleSarvamOutboundWebhook } from "../calls/sarvam-outbound-webhook.ts";
import { handleCallWatchdog } from "../calls/watchdog-service.ts";
import { ingestLead } from "../leads/ingest-lead.ts";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { DialJobData, WhatsappSendJobData } from "../queues/jobs.ts";
import type { AppQueues } from "../queues/ports.ts";
import { credit, newLedgerRef } from "../wallet/ledger.ts";
import { handleInboundButtonReply, handleInboundTextMessage } from "../whatsapp/inbound.ts";
import { processQueuedWhatsappMessage } from "../whatsapp/send-queued.ts";
import { runDueFollowUps } from "./run-due.ts";
import { nextFollowUp } from "./schedule.ts";
import { ensureFollowUpTemplate } from "./template.ts";

// These rows share a database with the dev workers, which may be placing real calls. So: numbers
// nobody can own, due dates far in the future, and everything is deleted afterwards.
const PHONE = "+910000000107";
const NOW = istDateTime(2090, 0, 10, 12, 0);
const DAY = 24 * 60 * 60 * 1000;
const days = (n: number, from = NOW) => new Date(from.getTime() + n * DAY);

const env = {
  CALL_HOLD_MINUTES: 5,
  SARVAM_LIVE_MODE: false,
  TOKEN_ENCRYPTION_KEY: "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=",
  WA_TEMPLATE_LANGUAGE: "en",
  PUBLIC_BASE_URL: "http://localhost:4000",
  WA_UTILITY_PRICE_PAISE: 35,
  WA_MARKETING_PRICE_PAISE: 88
};

let db: Database;
let dial: InMemoryQueue<DialJobData>;
let waQueue: InMemoryQueue<WhatsappSendJobData>;
let queues: AppQueues;
let whatsapp: FakeWhatsAppProvider;
const orgIds: string[] = [];

beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
});
afterAll(async () => {
  for (const id of orgIds) await db.delete(schema.organizations).where(eq(schema.organizations.id, id));
  await closeDb();
});
beforeEach(() => {
  dial = new InMemoryQueue();
  waQueue = new InMemoryQueue();
  whatsapp = new FakeWhatsAppProvider();
  queues = {
    dial,
    whatsapp: waQueue,
    metaFetchLead: new InMemoryQueue(),
    callWatchdog: new InMemoryQueue(),
    postCall: new InMemoryQueue(),
    generatePostAssets: new InMemoryQueue(),
    publishPostChannel: new InMemoryQueue()
  };
});

async function setup(opts: { org?: Partial<typeof schema.organizations.$inferInsert>; lead?: Partial<typeof schema.leads.$inferInsert>; template?: "APPROVED" | "PENDING" | "REJECTED"; balance?: number } = {}) {
  const [org] = await insertRows(db, schema.organizations, { name: "Follow", slug: `follow-${randomUUID()}`, inboundEmailToken: randomUUID(), autoFollowUps: true, ...opts.org });
  orgIds.push(org!.id);
  const [listing] = await insertRows(db, schema.listings, { orgId: org!.id, slug: randomUUID(), projectName: "Hilltop Towers", city: "Pune", locality: "Baner", address: "x", priceMinPaise: 900_000_00, priceMaxPaise: 900_000_00 });
  await db.insert(schema.whatsappAccounts).values({
    orgId: org!.id,
    wabaId: randomUUID(),
    phoneNumberId: randomUUID(),
    displayPhone: "x",
    encryptedAccessToken: encryptSecret("t", env.TOKEN_ENCRYPTION_KEY),
    templates: { [TEMPLATE_NAMES.followUp]: { status: opts.template ?? "APPROVED", category: "MARKETING" } }
  });
  if (opts.balance !== 0) await credit(db, org!.id, opts.balance ?? 1_000_00, "TOPUP", newLedgerRef("t"));
  const [lead] = await insertRows(db, schema.leads, {
    orgId: org!.id,
    listingId: listing!.id,
    phone: PHONE,
    name: "Sana Shaikh",
    source: "MICROSITE",
    status: "WARM_FOLLOW_UP",
    dialAttempts: 1,
    followUpPlan: "INTERESTED",
    followUpStep: 0,
    followUpAt: NOW,
    lastContactedAt: days(-1),
    ...opts.lead
  });
  return { org: org!, listing: listing!, lead: lead! };
}

const reload = async (lead: Lead) => (await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, lead.id) }))!;
const run = async (orgId: string, now = NOW) => (await runDueFollowUps(db, queues, env, { now, orgId })).map((r) => r.result);

async function call(lead: Lead, outcome: string) {
  await db.update(schema.leads).set({ status: "QUEUED" }).where(eq(schema.leads.id, lead.id));
  const voice = new FakeVoiceProvider();
  const dialed = await dialLead(db, queues, voice, env, lead.id);
  if (dialed.status !== "DIALED") throw new Error(`not dialed: ${JSON.stringify(dialed)}`);
  await handleOnStart(db, queues, { callRef: dialed.callId });
  await handleOnEnd(db, queues, { callRef: dialed.callId }, { callLength: "60", callOutcome: outcome, outputs: { call_summary: "Wants 2 BHK" } });
  await processPostCall(db, queues, dialed.callId);
  return voice.calls[0]!.input.variables;
}

const anyTime = { callingWindowStart: "00:00", callingWindowEnd: "23:59" };
const fresh = { followUpPlan: null, followUpAt: null, dialAttempts: 0 } as const;

describe("scheduling after a call", () => {
  it("starts a plan only for interested buyers of agencies that turned it on", async () => {
    const on = await setup({ org: anyTime, lead: fresh });
    expect((await call(on.lead, "INTERESTED_FOLLOW_UP")).previous_call).toBe("");
    const lead = await reload(on.lead);
    expect(lead).toMatchObject({ status: "WARM_FOLLOW_UP", followUpPlan: "INTERESTED", followUpStep: 0 });
    expect(Math.abs(lead.followUpAt!.getTime() - Date.now() - DAY)).toBeLessThan(60_000);
    expect(nextFollowUp(on.org, lead)?.action).toBe("WHATSAPP");

    const off = await setup({ org: { ...anyTime, autoFollowUps: false }, lead: fresh });
    await call(off.lead, "INTERESTED_FOLLOW_UP");
    expect(await reload(off.lead)).toMatchObject({ status: "WARM_FOLLOW_UP", followUpPlan: null, followUpAt: null });
  });

  it("calls first when they asked for a callback", async () => {
    const { org, lead } = await setup({ org: anyTime, lead: fresh });
    await call(lead, "CALLBACK_REQUESTED");
    expect(nextFollowUp(org, await reload(lead))?.action).toBe("CALL");
  });

  it("carries on after a follow-up call, tells the agent what was said, and ends when they say no", async () => {
    const { lead } = await setup({ org: anyTime, lead: { followUpStep: 2, followUpAt: null, qualification: { callSummary: "Asked about parking" } } });
    expect((await call(lead, "INTERESTED_FOLLOW_UP")).previous_call).toBe("Asked about parking");
    expect(await reload(lead)).toMatchObject({ followUpPlan: "INTERESTED", followUpStep: 2 });
    await call(lead, "NOT_INTERESTED");
    expect(await reload(lead)).toMatchObject({ status: "NOT_INTERESTED", followUpPlan: null, followUpAt: null });
  });

  it("does not schedule anything once the plan is finished", async () => {
    const { lead } = await setup({ org: anyTime, lead: { followUpStep: 3, followUpAt: null } });
    await call(lead, "INTERESTED_FOLLOW_UP");
    expect(await reload(lead)).toMatchObject({ status: "WARM_FOLLOW_UP", followUpAt: null });
  });

  it("moves to the next step instead of redialing when a follow-up call is missed", async () => {
    for (const via of ["webhook", "watchdog", "silence"] as const) {
      const { lead } = await setup({ lead: { status: "DIALING", followUpStep: 2, followUpAt: null, dialAttempts: 2 } });
      const [row] = await insertRows(db, schema.calls, { orgId: lead.orgId, leadId: lead.id, status: "DIALING", attempt: 2, toPhone: PHONE, outputs: { call_length: "3", call_outcome: "NO_CONVERSATION" } });
      if (via === "webhook") await handleSarvamOutboundWebhook(db, queues, { callRef: row!.id, status: "no-answer" });
      else if (via === "watchdog") expect(await handleCallWatchdog(db, queues, { callId: row!.id, stage: "NO_ANSWER_CHECK" })).toEqual({ action: "NO_ANSWER_FOLLOW_UP" });
      else await processPostCall(db, queues, row!.id);
      const after = await reload(lead);
      expect(after).toMatchObject({ status: "WARM_FOLLOW_UP", followUpStep: 2 });
      expect(after.followUpAt).not.toBeNull();
    }
    expect(dial.jobs).toHaveLength(0);
  });
});

describe("running due follow-ups", () => {
  it("runs the whole plan: WhatsApp, call, WhatsApp, then nothing", async () => {
    const { org, lead } = await setup();
    expect(await run(org.id, days(-0.1))).toEqual([]); // not due yet
    expect(await run(org.id)).toEqual(["WHATSAPP_QUEUED"]);
    expect(await run(org.id)).toEqual([]); // claimed once
    expect(await reload(lead)).toMatchObject({ followUpStep: 1, followUpAt: days(2) });

    expect(await run(org.id, days(2))).toEqual(["CALL_QUEUED"]);
    expect(dial.jobs[0]!.data).toMatchObject({ leadId: lead.id, expectedDialAttempts: 1 });
    expect(await reload(lead)).toMatchObject({ status: "QUEUED", followUpStep: 2, followUpAt: null });

    await db.update(schema.leads).set({ status: "WARM_FOLLOW_UP", followUpAt: days(6), lastContactedAt: days(2) }).where(eq(schema.leads.id, lead.id));
    expect(await run(org.id, days(6))).toEqual(["WHATSAPP_QUEUED"]);
    expect(await reload(lead)).toMatchObject({ followUpStep: 3, followUpAt: null });
  });

  it("sends the message with its buttons without using minutes", async () => {
    const { org, lead } = await setup();
    await run(org.id);
    expect(await processQueuedWhatsappMessage(db, whatsapp, env, waQueue.jobs[0]!.data.messageId)).toEqual({ sent: true });
    const sent = whatsapp.sent[0]!.payload as SendTemplateMessageInput;
    expect(sent).toMatchObject({ templateName: TEMPLATE_NAMES.followUp, bodyParams: ["Sana", "Hilltop Towers", "Baner, Pune"] });
    expect(sent.buttonPayloads!.map((b) => b.payload)).toEqual([`CALL_ME:${lead.id}`, `NOT_INTERESTED:${lead.id}`]);
    const [wallet] = await db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, org.id));
    expect(wallet!.balancePaise).toBe(1_000_00);
  });

  it("claims a step once when two workers run together", async () => {
    const { org } = await setup();
    const results = (await Promise.all([run(org.id), run(org.id)])).flat();
    expect(results).toEqual(["WHATSAPP_QUEUED"]);
    expect(waQueue.jobs).toHaveLength(1);
  });

  it("places one call per run so new enquiries aren't crowded out", async () => {
    const { org, lead } = await setup({ lead: { followUpStep: 1 } });
    const { id: _id, ...copy } = lead;
    await db.insert(schema.leads).values({ ...copy, phone: "+910000000108" });
    expect((await run(org.id)).sort()).toEqual(["CALL_QUEUED", "WAITING"]);
    expect(await run(org.id)).toEqual(["CALL_QUEUED"]);
  });

  it("waits for calling hours, an empty wallet and Meta's approval", async () => {
    const night = await setup();
    expect(await run(night.org.id, istDateTime(2090, 0, 10, 23, 0))).toEqual(["POSTPONED"]);
    expect((await reload(night.lead)).followUpAt).toEqual(istDateTime(2090, 0, 11, 9, 0));

    for (const opts of [{ balance: 0 }, { balance: 0, lead: { followUpStep: 1 } }, { template: "PENDING" as const }]) {
      const { org, lead } = await setup(opts);
      expect(await run(org.id)).toEqual(["POSTPONED"]);
      expect(await reload(lead)).toMatchObject({ followUpStep: opts.lead?.followUpStep ?? 0, followUpAt: days(1) });
    }
  });

  it("skips the message, not the call, when it can't be sent", async () => {
    const rejected = await setup({ template: "REJECTED" });
    const sold = await setup();
    await db.update(schema.listings).set({ active: false, soldAt: new Date() }).where(eq(schema.listings.id, sold.listing.id));
    for (const { org, lead } of [rejected, sold]) {
      expect(await run(org.id)).toEqual(["SKIPPED_STEP"]);
      expect(await reload(lead)).toMatchObject({ followUpStep: 1, followUpAt: days(2) });
    }
    expect(waQueue.jobs).toHaveLength(0);
  });

  it("leaves alone do-not-contact buyers, old leads, booked visits and switched-off agencies", async () => {
    const dnd = await setup();
    await db.insert(schema.dndNumbers).values({ orgId: dnd.org.id, phone: PHONE });
    expect(await run(dnd.org.id)).toEqual(["ENDED"]);
    expect((await reload(dnd.lead)).status).toBe("DO_NOT_CALL");
    expect(await run((await setup({ lead: { lastContactedAt: days(-15) } })).org.id)).toEqual(["ENDED"]);
    expect(await run((await setup({ lead: { status: "HOT_SITE_VISIT_BOOKED" } })).org.id)).toEqual([]);
    expect(await run((await setup({ org: { autoFollowUps: false } })).org.id)).toEqual([]);
    expect(waQueue.jobs).toHaveLength(0);
  });
});

describe("when the buyer replies", () => {
  const text = async (orgId: string, body: string) => {
    const account = (await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) }))!;
    await handleInboundTextMessage(db, queues, whatsapp, env, account.phoneNumberId, { id: randomUUID(), from: PHONE, type: "text", text: { body } });
  };

  it("calls straight away on 'Call me' and ends on 'Not interested'", async () => {
    const a = await setup();
    expect(await handleInboundButtonReply(db, queues, whatsapp, env, `CALL_ME:${a.lead.id}`)).toEqual({ handled: true });
    expect(dial.jobs).toHaveLength(1);
    expect(await reload(a.lead)).toMatchObject({ status: "QUEUED", followUpPlan: null, followUpAt: null });

    const b = await setup();
    await handleInboundButtonReply(db, queues, whatsapp, env, `NOT_INTERESTED:${b.lead.id}`);
    expect(await reload(b.lead)).toMatchObject({ status: "NOT_INTERESTED", followUpAt: null });

    const booked = await setup({ lead: { status: "HOT_SITE_VISIT_BOOKED" } });
    await handleInboundButtonReply(db, queues, whatsapp, env, `NOT_INTERESTED:${booked.lead.id}`);
    expect((await reload(booked.lead)).status).toBe("HOT_SITE_VISIT_BOOKED");
  });

  it("postpones while they are chatting", async () => {
    const { org, lead } = await setup();
    await db.insert(schema.leadEvents).values({ orgId: org.id, leadId: lead.id, type: "WHATSAPP_INBOUND", source: "WHATSAPP", sourceRef: randomUUID() });
    expect(await run(org.id)).toEqual(["POSTPONED"]);
  });

  it("starts afresh when they enquire again", async () => {
    // ingestLead only accepts real mobile numbers. Follow-ups are off here so nothing can be scheduled for it.
    const { org, lead } = await setup({ org: { autoFollowUps: false }, lead: { phone: "+919876500077", followUpStep: 3, followUpAt: null, lastContactedAt: days(-1, new Date()) } });
    await ingestLead(db, queues, { orgId: org.id, rawPhone: lead.phone, source: "MICROSITE", sourceRef: randomUUID(), listingId: lead.listingId });
    expect(await reload(lead)).toMatchObject({ status: "QUEUED", followUpPlan: null, followUpStep: 0 });
  });

  it("blocks the number on STOP, without answering", async () => {
    const { org, lead } = await setup();
    await text(org.id, "STOP");
    expect(await reload(lead)).toMatchObject({ status: "DO_NOT_CALL", followUpAt: null });
    expect(await db.query.dndNumbers.findFirst({ where: (d, { eq: eqc }) => eqc(d.orgId, org.id) })).toBeTruthy();
    expect(whatsapp.sent).toHaveLength(0);
    expect(dial.jobs).toHaveLength(0);
  });
});

it("submits the message to Meta and keeps the other templates", async () => {
  const { org } = await setup();
  await db.update(schema.whatsappAccounts).set({ templates: { property_pack_v1: { status: "APPROVED", category: "UTILITY" } } }).where(eq(schema.whatsappAccounts.orgId, org.id));
  expect(await ensureFollowUpTemplate(db, whatsapp, env, org.id)).toBe("APPROVED");
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, org.id) });
  expect(Object.keys(account!.templates).sort()).toEqual(["follow_up_v1", "property_pack_v1"]);
});
