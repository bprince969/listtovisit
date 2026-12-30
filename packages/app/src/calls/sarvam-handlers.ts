import { and, eq, ne } from "drizzle-orm";
import { schema, type Database, insertRows, insertIfNew } from "@pt/db";
import {
  decryptSecret,
  formatIstSpoken,
  formatSpokenPriceRange,
  formatSpokenTimeRange,
  istDateTime,
  isWithinIstWindow,
  parseHHMM,
  type Env
} from "@pt/core";
import {
  WhatsAppSendError,
  TEMPLATE_NAMES,
  sanitizeTemplateParam,
  type WhatsAppProvider
} from "@pt/integrations";
import type { AppQueues } from "../queues/ports.ts";
import { buildOutboundCallVariables } from "./call-variables.ts";
import { findListingByName } from "../listings/match-listing.ts";
import { searchListings, type ListingSearchCriteria, type ListingSearchMatch } from "../listings/search-listings.ts";
import { sendPropertyPack } from "../whatsapp/property-pack.ts";
import { resolveCall, type SarvamCallIdentifiers } from "./resolve-call.ts";

async function activeListings(db: Database, orgId: string) {
  return db.query.listings.findMany({ where: and(eq(schema.listings.orgId, orgId), eq(schema.listings.active, true)), orderBy: (r, { asc: up }) => [up(r.createdAt)] });
}

/** Fuzzy-matches a buyer-spoken project name against the org's active listings. */
async function findOrgListingByName(db: Database, orgId: string, nameRaw: string) {
  return nameRaw.trim() ? findListingByName(nameRaw, await activeListings(db, orgId)) : null;
}

async function attachListing(db: Database, leadId: string, listingId: string) {
  await db.update(schema.leads).set({ listingId, updatedAt: new Date() }).where(eq(schema.leads.id, leadId));
}

async function loadCallContext(db: Database, callId: string) {
  const call = await db.query.calls.findFirst({ where: (c, { eq: eqc }) => eqc(c.id, callId) });
  if (!call) return null;
  const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, call.leadId) });
  if (!lead) return null;
  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, call.orgId) });
  if (!org) return null;
  const listing = lead.listingId
    ? ((await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, lead.listingId!) })) ?? null)
    : null;
  return { call, lead, org, listing };
}

export interface OnStartResult {
  variables: ReturnType<typeof buildOutboundCallVariables>;
}

/** spec 7.3 on-start: mark IN_PROGRESS, schedule the on_end watchdog, return the agent's variables. */
export async function handleOnStart(db: Database, queues: AppQueues, ids: SarvamCallIdentifiers): Promise<OnStartResult | null> {
  const call = await resolveCall(db, ids);
  if (!call) return null;

  await db
    .update(schema.calls)
    .set({ status: "IN_PROGRESS", answeredAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.calls.id, call.id));
  await db.update(schema.leads).set({ status: "IN_CALL", updatedAt: new Date() }).where(eq(schema.leads.id, call.leadId));

  await queues.callWatchdog.add(
    { callId: call.id, stage: "NO_ON_END_CHECK" },
    { jobId: `watchdog_no_end_${call.id}`, delay: 30 * 60 * 1000 }
  );

  const ctx = await loadCallContext(db, call.id);
  if (!ctx) return null;
  const variables = buildOutboundCallVariables(ctx.org, ctx.listing, ctx.lead);
  variables.call_ref = call.id;
  return { variables };
}

export interface SendPropertyPackResult {
  ok: boolean;
  message_for_agent: string;
}

/**
 * spec 7.3 send-property-pack tool: sends synchronously so the agent only confirms once WhatsApp
 * has accepted it. `projectName`, when given, fuzzy-matches one of the org's other active
 * listings (e.g. one surfaced by list_nearby_listings) instead of the lead's own listing.
 */
export async function handleSendPropertyPack(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_TEMPLATE_LANGUAGE" | "PUBLIC_BASE_URL" | "WA_UTILITY_PRICE_PAISE">,
  ids: SarvamCallIdentifiers,
  alternatePhone?: string,
  projectName?: string
): Promise<SendPropertyPackResult> {
  const call = await resolveCall(db, ids);
  if (!call) return { ok: false, message_for_agent: "Call record nahi mila, thoda ruk ke try karein." };

  const ctx = await loadCallContext(db, call.id);
  if (!ctx) return { ok: false, message_for_agent: "Lead details nahi mili." };

  const listing = projectName?.trim() ? await findOrgListingByName(db, ctx.org.id, projectName) : ctx.listing;
  if (!listing) {
    return projectName?.trim()
      ? { ok: false, message_for_agent: "Mujhe yeh project nahi mila, kripya naam phir se bataiye." }
      : { ok: false, message_for_agent: "Kis project ki details bhejni hain? Project ka naam bataiye." };
  }
  if (!ctx.listing) await attachListing(db, ctx.lead.id, listing.id);

  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, ctx.org.id) });
  if (!account) {
    return { ok: false, message_for_agent: "Broker ka WhatsApp connect nahi hai, main abhi pack nahi bhej sakta." };
  }

  try {
    await sendPropertyPack(db, whatsapp, env, { account, lead: ctx.lead, listing, toPhone: alternatePhone, callId: call.id });

    return { ok: true, message_for_agent: "Bhej diya! Aapke WhatsApp par property ke photos, tour aur brochure aa gaye honge." };
  } catch (err) {
    if (err instanceof WhatsAppSendError && err.code === "131026") {
      return {
        ok: false,
        message_for_agent: "Yeh number WhatsApp par nahi hai. Kya aap koi doosra WhatsApp number de sakte hain?"
      };
    }
    console.error(`[whatsapp] property details for call ${call.id} failed:`, err);
    return { ok: false, message_for_agent: "Abhi pack bhejne mein dikkat aa rahi hai, thodi der mein try karte hain." };
  }
}

export interface ListNearbyListingsResult {
  ok: boolean;
  count: number;
  message_for_agent: string;
  /** Not read by Sarvam (which only templates message_for_agent) — for our own callers, e.g. the demo simulator. */
  listings: Array<{ projectName: string }>;
}

/** spec 7.3 list-nearby-listings tool: up to 3 other active listings in the same locality, for "what else do you have here" questions. */
export async function handleListNearbyListings(db: Database, ids: SarvamCallIdentifiers): Promise<ListNearbyListingsResult> {
  const call = await resolveCall(db, ids);
  if (!call) return { ok: false, count: 0, message_for_agent: "Call record nahi mila.", listings: [] };

  const ctx = await loadCallContext(db, call.id);
  if (!ctx || !ctx.listing) {
    return { ok: false, count: 0, message_for_agent: "Is area ke liye abhi koi aur listing nahi hai.", listings: [] };
  }
  const listing = ctx.listing;

  const others = await db.query.listings.findMany({
    where: and(
      eq(schema.listings.orgId, ctx.org.id),
      eq(schema.listings.locality, listing.locality),
      eq(schema.listings.active, true),
      ne(schema.listings.id, listing.id)
    ),
    orderBy: (r, { asc: up }) => [up(r.createdAt)],
    limit: 3
  });

  if (others.length === 0) {
    return {
      ok: true,
      count: 0,
      message_for_agent: `Abhi ${listing.locality} mein hamare paas ${listing.projectName} ke alawa koi aur listing nahi hai.`,
      listings: []
    };
  }

  const spoken = others
    .map((l) => `${l.projectName} (${l.configurations.join("/")}, ${formatSpokenPriceRange(l.priceMinPaise, l.priceMaxPaise)})`)
    .join(", ");

  return {
    ok: true,
    count: others.length,
    message_for_agent: `${listing.locality} mein hamare paas ${spoken} bhi hai. Kisi mein interested hain?`,
    listings: others.map((l) => ({ projectName: l.projectName }))
  };
}

const SEARCH_INTRO: Record<Exclude<ListingSearchMatch, "NONE">, string> = {
  EXACT: "Aapki requirement ke hisaab se hamare paas yeh options hain",
  OVER_BUDGET: "Is budget mein abhi nahi hai, lekin usi location mein thode zyada budget par yeh options hain",
  SAME_LOCATION: "Bilkul waisi property abhi nahi hai, lekin usi location mein yeh options hain",
  OTHER_LOCATION: "Us location mein abhi nahi hai, lekin aapke budget mein doosri jagah yeh options hain"
};

/** Voice tool for buyers with no property attached: turns type, budget and location into real listings. */
export async function handleSearchListings(
  db: Database,
  ids: SarvamCallIdentifiers,
  criteria: ListingSearchCriteria
): Promise<ListNearbyListingsResult> {
  const call = await resolveCall(db, ids);
  if (!call) return { ok: false, count: 0, message_for_agent: "Call record nahi mila.", listings: [] };

  const { match, listings } = searchListings(await activeListings(db, call.orgId), criteria);
  if (match === "NONE") {
    return {
      ok: true,
      count: 0,
      message_for_agent: "Abhi aisi property hamare paas nahi hai. Aapki requirement note kar li hai, milte hi team aapse sampark karegi.",
      listings: []
    };
  }

  const spoken = listings
    .map((l) => `${l.projectName}, ${l.locality} ${l.city} mein (${[l.configurations.join("/"), formatSpokenPriceRange(l.priceMinPaise, l.priceMaxPaise)].filter(Boolean).join(", ")})`)
    .join("; ");
  return {
    ok: true,
    count: listings.length,
    message_for_agent: `${SEARCH_INTRO[match]}: ${spoken}. Inmein se kaunsa pasand aaya?`,
    listings: listings.map((l) => ({ projectName: l.projectName }))
  };
}

export interface GetListingDetailsResult {
  ok: boolean;
  message_for_agent: string;
}

/**
 * spec 7.3 get-listing-details tool: fuzzy-matches a project name the buyer mentioned (typically
 * one surfaced by list_nearby_listings) against the org's active listings and speaks back its
 * full details, so the agent can answer follow-up questions about properties beyond the one it
 * was dialing about.
 */
export async function handleGetListingDetails(
  db: Database,
  ids: SarvamCallIdentifiers,
  projectNameRaw: string
): Promise<GetListingDetailsResult> {
  const call = await resolveCall(db, ids);
  if (!call) return { ok: false, message_for_agent: "Call record nahi mila." };

  const ctx = await loadCallContext(db, call.id);
  if (!ctx) return { ok: false, message_for_agent: "Lead details nahi mili." };

  if (!projectNameRaw.trim()) {
    return { ok: false, message_for_agent: "Project ka naam samajh nahi aaya, kripya phir se bataiye." };
  }

  const listing = await findOrgListingByName(db, ctx.org.id, projectNameRaw);
  if (!listing) {
    return { ok: false, message_for_agent: "Mujhe yeh project nahi mila, kripya naam phir se bataiye." };
  }

  const carpetArea =
    listing.carpetAreaMinSqft && listing.carpetAreaMaxSqft ? `${listing.carpetAreaMinSqft}-${listing.carpetAreaMaxSqft} sqft` : "abhi nahi pata";

  const parts = [
    `${listing.projectName} ${listing.locality}, ${listing.city} mein hai`,
    `configuration ${listing.configurations.join("/")} hai`,
    `price range ${formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise)} hai`,
    `carpet area ${carpetArea} hai`
  ];
  if (listing.highlights.length > 0) parts.push(`highlights mein ${listing.highlights.join(", ")} shaamil hai`);
  parts.push(`site visit ${formatSpokenTimeRange(ctx.org.visitWindowStart, ctx.org.visitWindowEnd)} ke beech ho sakti hai`);

  return { ok: true, message_for_agent: `${parts.join(", ")}.` };
}

export type BookSiteVisitFailureReason = "NO_LISTING" | "UNPARSEABLE" | "IN_PAST" | "OUTSIDE_HOURS" | "TOO_FAR";

export type BookSiteVisitResult =
  | { ok: true; message_for_agent: string; visitId: string }
  | { ok: false; reason: BookSiteVisitFailureReason; message_for_agent: string };

const MAX_VISIT_DAYS_AHEAD = 45;
const MIN_MINUTES_AHEAD = 30;
const MIN_MINUTES_BEFORE_CLOSING = 30;

function parseVisitDatetime(raw: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number) as unknown as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  return istDateTime(y, mo - 1, d, h, mi);
}

/** spec 7.3 book-site-visit tool. */
export async function handleBookSiteVisit(
  db: Database,
  queues: AppQueues,
  ids: SarvamCallIdentifiers,
  visitDatetimeRaw: string,
  projectName?: string
): Promise<BookSiteVisitResult> {
  const call = await resolveCall(db, ids);
  if (!call) return { ok: false, reason: "UNPARSEABLE", message_for_agent: "Call record nahi mila." };

  const ctx = await loadCallContext(db, call.id);
  if (!ctx) return { ok: false, reason: "UNPARSEABLE", message_for_agent: "Lead details nahi mili." };
  const listing = projectName?.trim() ? await findOrgListingByName(db, ctx.org.id, projectName) : ctx.listing;
  if (!listing) {
    return { ok: false, reason: "NO_LISTING", message_for_agent: "Kis project ki visit book karni hai? Project ka naam bataiye." };
  }

  const visitDate = parseVisitDatetime(visitDatetimeRaw);
  if (!visitDate) {
    return {
      ok: false,
      reason: "UNPARSEABLE",
      message_for_agent: "Mujhe date aur time samajh nahi aaya, kripya phir se bataiye — jaise 'Saturday 11 baje'."
    };
  }

  const now = new Date();
  const minutesAhead = (visitDate.getTime() - now.getTime()) / 60_000;
  if (minutesAhead < MIN_MINUTES_AHEAD) {
    return {
      ok: false,
      reason: "IN_PAST",
      message_for_agent: "Yeh time ya toh beet chuka hai ya bahut jaldi hai. Kam se kam aadhe ghante baad ka time bataiye."
    };
  }

  const daysAhead = minutesAhead / (60 * 24);
  if (daysAhead > MAX_VISIT_DAYS_AHEAD) {
    return {
      ok: false,
      reason: "TOO_FAR",
      message_for_agent: `Yeh bahut door ki date hai, agle ${MAX_VISIT_DAYS_AHEAD} dino ke andar ka time bataiye.`
    };
  }

  const closing = parseHHMM(ctx.org.visitWindowEnd);
  const closingMinutesIst = closing.hour * 60 + closing.minute;
  const withinHours = isWithinIstWindow(visitDate, ctx.org.visitWindowStart, ctx.org.visitWindowEnd);
  const minutesBeforeClosing = closingMinutesIst - istMinutesOfVisit(visitDate);
  if (!withinHours || minutesBeforeClosing < MIN_MINUTES_BEFORE_CLOSING) {
    return {
      ok: false,
      reason: "OUTSIDE_HOURS",
      message_for_agent: `Visit sirf ${ctx.org.visitWindowStart} se ${ctx.org.visitWindowEnd} ke beech ho sakti hai. Koi aur time bataiye.`
    };
  }

  await db
    .update(schema.siteVisits)
    .set({ status: "CANCELLED", updatedAt: new Date() })
    .where(and(eq(schema.siteVisits.leadId, ctx.lead.id), eq(schema.siteVisits.status, "SCHEDULED")));

  const [visit] = await insertRows(db, schema.siteVisits, {
    orgId: ctx.org.id,
    leadId: ctx.lead.id,
    listingId: listing.id,
    callId: call.id,
    scheduledAt: visitDate,
    status: "SCHEDULED",
    bookedVia: "AI_CALL"
  });
  if (!visit) throw new Error("Failed to create site visit");

  await db.update(schema.leads).set({ status: "HOT_SITE_VISIT_BOOKED", listingId: listing.id, updatedAt: new Date() }).where(eq(schema.leads.id, ctx.lead.id));

  const [confirmationMessage] = await insertRows(db, schema.whatsappMessages, {
    orgId: ctx.org.id,
    leadId: ctx.lead.id,
    callId: call.id,
    listingId: visit.listingId,
    toPhone: ctx.lead.phone,
    kind: "VISIT_CONFIRMATION",
    template: TEMPLATE_NAMES.siteVisitConfirmed,
    category: "UTILITY",
    status: "QUEUED"
  });
  await queues.whatsapp.add({ messageId: confirmationMessage!.id }, { jobId: `wa_visit_confirm_${visit.id}` });

  return { ok: true, message_for_agent: `Confirmed! ${formatIstSpoken(visitDate)} ko aapki visit set ho gayi hai.`, visitId: visit.id };
}

function istMinutesOfVisit(date: Date): number {
  // visitDate was built via istDateTime() from IST wall-clock parts, so reading back the
  // IST hour/minute requires re-shifting by the same fixed offset.
  const istMs = date.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/** spec 7.3 mark-do-not-call tool. */
export async function handleMarkDoNotCall(db: Database, ids: SarvamCallIdentifiers): Promise<{ ok: boolean }> {
  const call = await resolveCall(db, ids);
  if (!call) return { ok: false };

  const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, call.leadId) });
  if (!lead) return { ok: false };

  await insertIfNew(db, schema.dndNumbers, { orgId: lead.orgId, phone: lead.phone, reason: "Requested during AI call" });
  await db.update(schema.leads).set({ status: "DO_NOT_CALL", updatedAt: new Date() }).where(eq(schema.leads.id, lead.id));

  return { ok: true };
}

export interface OnEndInput {
  callLength?: string | number | null;
  callOutcome?: string | null;
  outputs?: Record<string, unknown>;
  transcript?: string | null;
  recordingUrl?: string | null;
}

/** spec 7.3 on-end: resolve the call, stash raw fields, enqueue post-call, return fast. */
export async function handleOnEnd(db: Database, queues: AppQueues, ids: SarvamCallIdentifiers, input: OnEndInput): Promise<{ callId: string } | null> {
  const call = await resolveCall(db, ids);
  if (!call) return null;

  await db
    .update(schema.calls)
    .set({
      status: "COMPLETED",
      endedAt: new Date(),
      outputs: { ...((call.outputs as Record<string, unknown>) ?? {}), ...(input.outputs ?? {}), call_length: input.callLength, call_outcome: input.callOutcome },
      transcript: input.transcript ?? call.transcript,
      recordingUrl: input.recordingUrl ?? call.recordingUrl,
      updatedAt: new Date()
    })
    .where(eq(schema.calls.id, call.id));

  await queues.postCall.add({ callId: call.id }, { jobId: `post_call_${call.id}` });

  return { callId: call.id };
}
