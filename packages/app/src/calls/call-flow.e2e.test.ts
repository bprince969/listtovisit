import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { encryptSecret, istDateTime } from "@pt/core";
import { FakeVoiceProvider, FakeWhatsAppProvider, type SendTemplateMessageInput } from "@pt/integrations";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type {
  CallWatchdogJobData,
  DialJobData,
  MetaFetchLeadJobData,
  PostCallJobData,
  WhatsappSendJobData
} from "../queues/jobs.ts";
import type { AppQueues } from "../queues/ports.ts";
import { credit, newLedgerRef } from "../wallet/ledger.ts";
import { dialLead } from "./dial-service.ts";
import {
  handleBookSiteVisit,
  handleGetListingDetails,
  handleListNearbyListings,
  handleOnEnd,
  handleOnStart,
  handleSendPropertyPack
} from "./sarvam-handlers.ts";
import { processPostCall } from "./post-call.ts";
import { handleCallWatchdog } from "./watchdog-service.ts";

const visitDay = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
const VISIT_DATE = visitDay.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const VISIT_DATE_SPOKEN = `${visitDay.toLocaleDateString("en-US", { timeZone: "Asia/Kolkata", day: "numeric" })} ${visitDay.toLocaleDateString("en-US", { timeZone: "Asia/Kolkata", month: "short" })}`;

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";

const env = {
  CALL_HOLD_MINUTES: 5,
  SARVAM_LIVE_MODE: false,
  TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
  WA_TEMPLATE_LANGUAGE: "en",
  PUBLIC_BASE_URL: "http://localhost:4000",
  WA_UTILITY_PRICE_PAISE: 35,
  WA_MARKETING_PRICE_PAISE: 88
};

let db: Database;
let voice: FakeVoiceProvider;
let fakeWhatsapp: FakeWhatsAppProvider;
let dialQueue: InMemoryQueue<DialJobData>;
let metaFetchLeadQueue: InMemoryQueue<MetaFetchLeadJobData>;
let callWatchdogQueue: InMemoryQueue<CallWatchdogJobData>;
let postCallQueue: InMemoryQueue<PostCallJobData>;
let whatsappQueue: InMemoryQueue<WhatsappSendJobData>;
let queues: AppQueues;

beforeAll(async () => {
  db = createDb(DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  voice = new FakeVoiceProvider();
  fakeWhatsapp = new FakeWhatsAppProvider();
  dialQueue = new InMemoryQueue();
  metaFetchLeadQueue = new InMemoryQueue();
  callWatchdogQueue = new InMemoryQueue();
  postCallQueue = new InMemoryQueue();
  whatsappQueue = new InMemoryQueue();
  queues = {
    dial: dialQueue,
    metaFetchLead: metaFetchLeadQueue,
    callWatchdog: callWatchdogQueue,
    postCall: postCallQueue,
    whatsapp: whatsappQueue,
    generatePostAssets: new InMemoryQueue(),
    publishPostChannel: new InMemoryQueue()
  };
});

async function setupOrgAndListing(overrides: Partial<typeof schema.organizations.$inferInsert> = {}) {
  const [org] = await insertRows(db, schema.organizations, {
    name: `E2E Org ${randomUUID()}`,
    slug: `e2e-org-${randomUUID()}`,
    inboundEmailToken: randomUUID(),
    // Wide open by default so DIALED-path tests aren't flaky around the actual wall-clock
    // time; the deferral test below overrides this with a narrow window instead.
    callingWindowStart: "00:00",
    callingWindowEnd: "23:59",
    visitWindowStart: "09:00",
    visitWindowEnd: "19:00",
    voicePricePaisePerMin: 600,
    closingManagerPhone: "+919800011122",
    ...overrides
  });

  const [listing] = await insertRows(db, schema.listings, {
    orgId: org!.id,
    slug: `listing-${randomUUID()}`,
    projectName: "Lakeview Residences",
    city: "Pune",
    locality: "Hinjewadi",
    configurations: ["2 BHK", "3 BHK"],
    priceMinPaise: 850_000_00,
    priceMaxPaise: 1_200_000_00,
    address: "Hinjewadi Phase 2, Pune"
  });

  await db.insert(schema.whatsappAccounts).values({
    orgId: org!.id,
    wabaId: `waba-${randomUUID()}`,
    phoneNumberId: `phone-${randomUUID()}`,
    displayPhone: "+919800000000",
    encryptedAccessToken: encryptSecret("fake-access-token", TOKEN_KEY)
  });

  await credit(db, org!.id, 1_000_00, "TOPUP", newLedgerRef("e2e-topup"));

  return { org: org!, listing: listing! };
}

async function createQueuedLead(orgId: string, listingId: string, localPhone: string) {
  const [lead] = await insertRows(db, schema.leads, { orgId, listingId, phone: `+91${localPhone}`, name: "Rahul Sharma", source: "MICROSITE", status: "QUEUED" });
  return lead!;
}

describe("Milestone 2 call flow (fake voice + WhatsApp providers)", () => {
  it(
    "runs the full happy path: dial -> on-start -> pack -> invalid visit -> valid visit -> on-end -> HOT, " +
      "correct charge, hold released, idempotent re-processing",
    async () => {
      const { org, listing } = await setupOrgAndListing();
      const lead = await createQueuedLead(org.id, listing.id, "9876500001");

      const dialResult = await dialLead(db, queues, voice, env, lead.id);
      expect(dialResult.status).toBe("DIALED");
      if (dialResult.status !== "DIALED") throw new Error("unreachable");
      const callId = dialResult.callId;

      expect(voice.calls).toHaveLength(1);
      expect(voice.calls[0]!.input.toE164).toBe("+919876500001");
      expect(callWatchdogQueue.jobs).toHaveLength(1);
      expect(callWatchdogQueue.jobs[0]!.data.stage).toBe("NO_ANSWER_CHECK");

      const [callBeforeStart] = await db.select().from(schema.calls).where(eq(schema.calls.id, callId));
      expect(callBeforeStart!.status).toBe("DIALING");
      expect(callBeforeStart!.holdId).not.toBeNull();

      const onStart = await handleOnStart(db, queues, { callRef: callId });
      expect(onStart).not.toBeNull();
      expect(onStart!.variables.lead_name).toBe("Rahul");
      expect(onStart!.variables.project_name).toBe("Lakeview Residences");
      expect(callWatchdogQueue.jobs).toHaveLength(2);
      expect(callWatchdogQueue.jobs[1]!.data.stage).toBe("NO_ON_END_CHECK");

      const [leadInCall] = await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id));
      expect(leadInCall!.status).toBe("IN_CALL");

      const packResult = await handleSendPropertyPack(db, fakeWhatsapp, env, { callRef: callId });
      expect(packResult.ok).toBe(true);
      expect(fakeWhatsapp.sent).toHaveLength(1);
      const [packMessage] = await db.select().from(schema.whatsappMessages).where(eq(schema.whatsappMessages.callId, callId));
      expect(packMessage!.kind).toBe("PROPERTY_PACK");
      expect(packMessage!.status).toBe("SENT");

      const pastVisit = await handleBookSiteVisit(db, queues, { callRef: callId }, "2020-01-01T11:00");
      expect(pastVisit.ok).toBe(false);
      if (pastVisit.ok) throw new Error("unreachable");
      expect(pastVisit.reason).toBe("IN_PAST");

      const outsideHours = await handleBookSiteVisit(db, queues, { callRef: callId }, `${VISIT_DATE}T22:00`);
      expect(outsideHours.ok).toBe(false);
      if (outsideHours.ok) throw new Error("unreachable");
      expect(outsideHours.reason).toBe("OUTSIDE_HOURS");

      const validVisit = await handleBookSiteVisit(db, queues, { callRef: callId }, `${VISIT_DATE}T11:00`);
      expect(validVisit.ok).toBe(true);
      if (!validVisit.ok) throw new Error("unreachable");
      expect(validVisit.message_for_agent).toContain(VISIT_DATE_SPOKEN);
      expect(whatsappQueue.jobs).toHaveLength(1); // visit confirmation queued

      const [leadHot] = await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id));
      expect(leadHot!.status).toBe("HOT_SITE_VISIT_BOOKED");

      const onEnd = await handleOnEnd(db, queues, { callRef: callId }, { callLength: "125", callOutcome: "SITE_VISIT_BOOKED" });
      expect(onEnd).toEqual({ callId });
      expect(postCallQueue.jobs).toHaveLength(1);

      const result = await processPostCall(db, queues, callId);
      expect(result.leadStatus).toBe("HOT_SITE_VISIT_BOOKED");
      expect(result.chargePaise).toBe(3 * 600); // 125s -> 3 pulses x 600 paise/min

      const [walletAfter] = await db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, org.id));
      expect(walletAfter!.balancePaise).toBe(1_000_00 - 3 * 600);
      expect(walletAfter!.heldPaise).toBe(0);

      const [callAfter] = await db.select().from(schema.calls).where(eq(schema.calls.id, callId));
      expect(callAfter!.durationSeconds).toBe(125);
      expect(callAfter!.chargePaise).toBe(3 * 600);

      const [holdAfter] = await db.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, callAfter!.holdId!));
      expect(holdAfter!.status).toBe("SETTLED");

      // Manager alert queued since a visit was booked and closingManagerPhone is set.
      const managerAlerts = whatsappQueue.jobs.length;
      expect(managerAlerts).toBe(2); // visit confirmation + manager alert

      // Idempotent re-processing: calling processPostCall again must not double-charge.
      const secondResult = await processPostCall(db, queues, callId);
      expect(secondResult).toEqual({ skipped: "ALREADY_PROCESSED" });
      const [walletAfterRetry] = await db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, org.id));
      expect(walletAfterRetry!.balancePaise).toBe(walletAfter!.balancePaise);
    }
  );

  it("list_nearby_listings returns other active listings in the same locality, excluding the current one and inactive/other-org ones", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500010");
    const dialResult = await dialLead(db, queues, voice, env, lead.id);
    if (dialResult.status !== "DIALED") throw new Error("unreachable");
    await handleOnStart(db, queues, { callRef: dialResult.callId });

    const [sameLocalityActive] = await insertRows(db, schema.listings, {
      orgId: org.id,
      slug: `listing-${randomUUID()}`,
      projectName: "Skyline Towers",
      city: "Pune",
      locality: "Hinjewadi",
      configurations: ["3 BHK"],
      priceMinPaise: 900_000_00,
      priceMaxPaise: 1_100_000_00,
      address: "Hinjewadi Phase 1, Pune"
    });

    await db.insert(schema.listings).values({
      orgId: org.id,
      slug: `listing-${randomUUID()}`,
      projectName: "Inactive Heights",
      city: "Pune",
      locality: "Hinjewadi",
      configurations: ["2 BHK"],
      priceMinPaise: 700_000_00,
      priceMaxPaise: 800_000_00,
      address: "Hinjewadi, Pune",
      active: false
    });

    const { org: otherOrg } = await setupOrgAndListing();
    await db.insert(schema.listings).values({
      orgId: otherOrg.id,
      slug: `listing-${randomUUID()}`,
      projectName: "Other Org Hinjewadi Project",
      city: "Pune",
      locality: "Hinjewadi",
      configurations: ["3 BHK"],
      priceMinPaise: 800_000_00,
      priceMaxPaise: 900_000_00,
      address: "Hinjewadi, Pune"
    });

    const result = await handleListNearbyListings(db, { callRef: dialResult.callId });
    expect(result.ok).toBe(true);
    expect(result.count).toBe(1);
    expect(result.message_for_agent).toContain(sameLocalityActive!.projectName);
    expect(result.message_for_agent).not.toContain("Inactive Heights");
    expect(result.message_for_agent).not.toContain("Other Org Hinjewadi Project");
    expect(result.listings).toEqual([{ projectName: sameLocalityActive!.projectName }]);
  });

  it("list_nearby_listings says there's nothing else when no other active listing exists in the locality", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500011");
    const dialResult = await dialLead(db, queues, voice, env, lead.id);
    if (dialResult.status !== "DIALED") throw new Error("unreachable");
    await handleOnStart(db, queues, { callRef: dialResult.callId });

    const result = await handleListNearbyListings(db, { callRef: dialResult.callId });
    expect(result.ok).toBe(true);
    expect(result.count).toBe(0);
    expect(result.message_for_agent).toContain(listing.projectName);
  });

  it("get_listing_details fuzzy-matches a project name and speaks back its full details", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500012");
    const dialResult = await dialLead(db, queues, voice, env, lead.id);
    if (dialResult.status !== "DIALED") throw new Error("unreachable");
    await handleOnStart(db, queues, { callRef: dialResult.callId });

    await db.insert(schema.listings).values({
      orgId: org.id,
      slug: `listing-${randomUUID()}`,
      projectName: "Skyline Towers",
      city: "Pune",
      locality: "Hinjewadi",
      configurations: ["3 BHK", "4 BHK"],
      priceMinPaise: 900_000_00,
      priceMaxPaise: 1_500_000_00,
      carpetAreaMinSqft: 1000,
      carpetAreaMaxSqft: 1400,
      address: "Hinjewadi Phase 1, Pune",
      highlights: ["Rooftop pool", "EV charging"]
    });

    // Buyer says it slightly differently ("skyline") and in a different case than stored.
    const found = await handleGetListingDetails(db, { callRef: dialResult.callId }, "skyline");
    expect(found.ok).toBe(true);
    expect(found.message_for_agent).toContain("Skyline Towers");
    expect(found.message_for_agent).toContain("3 BHK/4 BHK");
    expect(found.message_for_agent).toContain("1000-1400 sqft");
    expect(found.message_for_agent).toContain("Rooftop pool");

    const notFound = await handleGetListingDetails(db, { callRef: dialResult.callId }, "Some Random Project");
    expect(notFound.ok).toBe(false);
  });

  it("send_property_pack sends a different org listing's pack when project_name is given, and leaves the original lead/call pack untouched", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500013");
    const dialResult = await dialLead(db, queues, voice, env, lead.id);
    if (dialResult.status !== "DIALED") throw new Error("unreachable");
    await handleOnStart(db, queues, { callRef: dialResult.callId });

    const [otherListing] = await insertRows(db, schema.listings, {
      orgId: org.id,
      slug: `listing-${randomUUID()}`,
      projectName: "Skyline Towers",
      city: "Pune",
      locality: "Hinjewadi",
      configurations: ["3 BHK"],
      priceMinPaise: 900_000_00,
      priceMaxPaise: 1_100_000_00,
      address: "Hinjewadi Phase 1, Pune"
    });

    const result = await handleSendPropertyPack(db, fakeWhatsapp, env, { callRef: dialResult.callId }, undefined, "skyline");
    expect(result.ok).toBe(true);
    expect(fakeWhatsapp.sent).toHaveLength(1);
    expect((fakeWhatsapp.sent[0]!.payload as SendTemplateMessageInput).bodyParams[1]).toBe(otherListing!.projectName);

    const [otherPackRow] = await db
      .select()
      .from(schema.whatsappMessages)
      .where(eq(schema.whatsappMessages.waMessageId, fakeWhatsapp.sent[0]!.waMessageId));
    expect(otherPackRow!.listingId).toBe(otherListing!.id);

    const notFound = await handleSendPropertyPack(db, fakeWhatsapp, env, { callRef: dialResult.callId }, undefined, "Nonexistent Project");
    expect(notFound.ok).toBe(false);
    expect(fakeWhatsapp.sent).toHaveLength(1); // no second send attempted

    // Calling without project_name still falls back to the lead's own listing.
    const ownPack = await handleSendPropertyPack(db, fakeWhatsapp, env, { callRef: dialResult.callId });
    expect(ownPack.ok).toBe(true);
    expect(fakeWhatsapp.sent).toHaveLength(2);
    expect((fakeWhatsapp.sent[1]!.payload as SendTemplateMessageInput).bodyParams[1]).toBe(listing.projectName);

    const [ownPackRow] = await db
      .select()
      .from(schema.whatsappMessages)
      .where(eq(schema.whatsappMessages.waMessageId, fakeWhatsapp.sent[1]!.waMessageId));
    expect(ownPackRow!.listingId).toBe(listing.id);
  });

  it(
    "demo-simulator sequence: own pack -> list_nearby_listings -> cross-sell pack -> visit -> on-end " +
      "leaves both packs and the visit recorded against the right listings",
    async () => {
      const { org, listing } = await setupOrgAndListing();
      const lead = await createQueuedLead(org.id, listing.id, "9876500014");
      const dialResult = await dialLead(db, queues, voice, env, lead.id);
      if (dialResult.status !== "DIALED") throw new Error("unreachable");
      await handleOnStart(db, queues, { callRef: dialResult.callId });

      const [otherListing] = await insertRows(db, schema.listings, {
        orgId: org.id,
        slug: `listing-${randomUUID()}`,
        projectName: "Riverside Greens",
        city: "Pune",
        locality: "Hinjewadi",
        configurations: ["2 BHK"],
        priceMinPaise: 700_000_00,
        priceMaxPaise: 850_000_00,
        address: "Hinjewadi, Pune"
      });

      await handleSendPropertyPack(db, fakeWhatsapp, env, { callRef: dialResult.callId });

      const nearby = await handleListNearbyListings(db, { callRef: dialResult.callId });
      expect(nearby.listings[0]?.projectName).toBe(otherListing!.projectName);

      await handleSendPropertyPack(db, fakeWhatsapp, env, { callRef: dialResult.callId }, undefined, nearby.listings[0]!.projectName);

      const visitDatetime = `${VISIT_DATE}T11:00`;
      const visit = await handleBookSiteVisit(db, queues, { callRef: dialResult.callId }, visitDatetime);
      expect(visit.ok).toBe(true);

      const onEnd = await handleOnEnd(db, queues, { callRef: dialResult.callId }, { callLength: "182", callOutcome: "SITE_VISIT_BOOKED" });
      expect(onEnd).toEqual({ callId: dialResult.callId });

      const packs = await db
        .select()
        .from(schema.whatsappMessages)
        .where(eq(schema.whatsappMessages.callId, dialResult.callId));
      const packListingIds = packs.filter((m) => m.kind === "PROPERTY_PACK").map((m) => m.listingId);
      expect(packListingIds).toHaveLength(2);
      expect(packListingIds).toContain(listing.id);
      expect(packListingIds).toContain(otherListing!.id);
    }
  );

  it("defers a night-time dial to the next calling-window open and does not place a call", async () => {
    // Pick a 1-minute calling window that (overwhelmingly likely) excludes "now".
    const { org, listing } = await setupOrgAndListing({ callingWindowStart: "03:17", callingWindowEnd: "03:18" });
    const lead = await createQueuedLead(org.id, listing.id, "9876500002");

    const result = await dialLead(db, queues, voice, env, lead.id);
    expect(result.status).toBe("DEFERRED");
    expect(voice.calls).toHaveLength(0);
    expect(dialQueue.jobs).toHaveLength(1);
    expect(dialQueue.jobs[0]!.opts?.delay).toBeGreaterThan(0);

    const [leadAfter] = await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id));
    expect(leadAfter!.status).toBe("QUEUED"); // unchanged — still waiting for its window
  });

  it("retries an unanswered call (on_start never fires) up to the attempt limit, then marks UNREACHABLE", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500003");

    for (let attempt = 1; attempt <= 4; attempt++) {
      await db.update(schema.leads).set({ status: "QUEUED" }).where(eq(schema.leads.id, lead.id));
      const dialResult = await dialLead(db, queues, voice, env, lead.id);
      expect(dialResult.status).toBe("DIALED");
      if (dialResult.status !== "DIALED") throw new Error("unreachable");

      const watchdogOutcome = await handleCallWatchdog(db, queues, { callId: dialResult.callId, stage: "NO_ANSWER_CHECK" });

      const [leadAfter] = await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id));
      if (attempt < 4) {
        expect(watchdogOutcome.action).toBe("NO_ANSWER_RETRY_SCHEDULED");
        expect(leadAfter!.status).toBe("QUEUED");
      } else {
        expect(watchdogOutcome.action).toBe("NO_ANSWER_EXHAUSTED");
        expect(leadAfter!.status).toBe("UNREACHABLE");
      }

      const [callAfter] = await db.select().from(schema.calls).where(eq(schema.calls.id, dialResult.callId));
      expect(callAfter!.status).toBe("NO_ANSWER");
      const [holdAfter] = await db.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, callAfter!.holdId!));
      expect(holdAfter!.status).toBe("RELEASED");
    }

    expect(voice.calls).toHaveLength(4);
  });

  it("marks a call FAILED and never redials when on_end never arrives after on_start, but still alerts the manager if a visit was already booked", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500004");

    const dialResult = await dialLead(db, queues, voice, env, lead.id);
    if (dialResult.status !== "DIALED") throw new Error("unreachable");
    await handleOnStart(db, queues, { callRef: dialResult.callId });
    const visit = await handleBookSiteVisit(db, queues, { callRef: dialResult.callId }, `${VISIT_DATE}T11:00`);
    if (!visit.ok) throw new Error("unreachable");

    const outcome = await handleCallWatchdog(db, queues, { callId: dialResult.callId, stage: "NO_ON_END_CHECK" });
    expect(outcome.action).toBe("CALL_FAILED_AFTER_ANSWER");

    const [leadAfter] = await db.select().from(schema.leads).where(eq(schema.leads.id, lead.id));
    expect(leadAfter!.status).toBe("WARM_FOLLOW_UP"); // never redials someone who already spoke to the agent
    expect(leadAfter!.nextActionAt).not.toBeNull();

    const [callAfter] = await db.select().from(schema.calls).where(eq(schema.calls.id, dialResult.callId));
    expect(callAfter!.status).toBe("FAILED");
    const [holdAfter] = await db.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, callAfter!.holdId!));
    expect(holdAfter!.status).toBe("RELEASED");

    // Manager alert still queued even though the call ultimately "failed".
    const managerJob = whatsappQueue.jobs.find((j) => j.opts?.jobId?.startsWith("wa_manager_alert_"));
    expect(managerJob).toBeDefined();
  });

  it("rejects book-site-visit requests more than 45 days out", async () => {
    const { org, listing } = await setupOrgAndListing();
    const lead = await createQueuedLead(org.id, listing.id, "9876500005");
    const dialResult = await dialLead(db, queues, voice, env, lead.id);
    if (dialResult.status !== "DIALED") throw new Error("unreachable");
    await handleOnStart(db, queues, { callRef: dialResult.callId });

    const farFuture = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
    const raw = istDateTime(farFuture.getFullYear(), farFuture.getMonth(), farFuture.getDate(), 11, 0);
    const isoLike = `${raw.toISOString().slice(0, 10)}T11:00`;

    const result = await handleBookSiteVisit(db, queues, { callRef: dialResult.callId }, isoLike);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.reason).toBe("TOO_FAR");
  });
});
