import { eq } from "drizzle-orm";
import { schema, type Database, type Lead, type Listing, insertIfNew } from "@pt/db";
import { decryptSecret, normalizeIndianMobile, parseOptOut, type Env } from "@pt/core";
import type { WhatsAppInboundMessage, WhatsAppProvider, WhatsAppStatusUpdate, WhatsAppTemplateStatusUpdate } from "@pt/integrations";
import { parseButtonPayload } from "@pt/integrations";
import { REPEAT_CONTACT_COOLDOWN_MS, ingestLead } from "../leads/ingest-lead.ts";
import { buildWhatsAppChatIngestInput } from "../leads/sources.ts";
import type { AppQueues } from "../queues/ports.ts";
import { enqueueDial } from "../calls/dial-service.ts";
import { FreeLimitError, assertWithinFreeLimit } from "../billing/limits.ts";
import { FOLLOW_UP_CLEARED } from "../follow-ups/schedule.ts";
import { matchListingInText } from "../listings/match-listing.ts";
import { updateTemplateStatus } from "./connect.ts";
import { sendPropertyPack, wasPackSentSince, type PropertyPackEnv } from "./property-pack.ts";
import {
  PROPERTY_ANSWER_WAIT_MS,
  askWhichProperty,
  canMessageLead,
  isAwaitingAnswer,
  parsePropertyChoice,
  queueCallForKnownLead,
  wasAskedRecently
} from "./property-question.ts";

const STATUS_MAP: Record<WhatsAppStatusUpdate["status"], (typeof schema.whatsappMessageStatusEnum.enumValues)[number]> = {
  sent: "SENT",
  delivered: "DELIVERED",
  read: "READ",
  failed: "FAILED"
};

export async function handleStatusUpdate(db: Database, status: WhatsAppStatusUpdate): Promise<void> {
  await db
    .update(schema.whatsappMessages)
    .set({
      status: STATUS_MAP[status.status],
      error: status.errors?.[0]?.title ?? null,
      updatedAt: new Date()
    })
    .where(eq(schema.whatsappMessages.waMessageId, status.id));
}

export async function handleTemplateStatusUpdate(db: Database, wabaId: string, update: WhatsAppTemplateStatusUpdate): Promise<void> {
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.wabaId, wabaId) });
  if (!account) return;
  await updateTemplateStatus(
    db,
    account.orgId,
    update.message_template_name,
    update.event === "APPROVED" ? "APPROVED" : update.event === "REJECTED" ? "REJECTED" : "PENDING",
    account.templates[update.message_template_name]?.category ?? "UTILITY"
  );
}

/**
 * spec 7.5: a buyer tapping a quick reply opens the 24h WhatsApp service window, so the
 * brochure (document) and location pin can be sent as free-form service messages.
 */
export async function handleInboundButtonReply(
  db: Database,
  queues: AppQueues,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_UTILITY_PRICE_PAISE">,
  payload: string
): Promise<{ handled: boolean }> {
  const parsed = parseButtonPayload(payload);
  if (!parsed) return { handled: false };

  const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, parsed.leadId) });
  if (!lead) return { handled: false };

  if (parsed.action === "CALL_ME") return { handled: await queueCallForKnownLead(db, queues, lead, { answering: true }) };
  if (parsed.action === "NOT_INTERESTED") {
    await optOut(db, lead, "NOT_INTERESTED");
    return { handled: true };
  }

  const listing = lead.listingId ? await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, lead.listingId!) }) : null;
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, lead.orgId) });
  if (!account) return { handled: false };

  const creds = { phoneNumberId: account.phoneNumberId, accessToken: decryptSecret(account.encryptedAccessToken, env.TOKEN_ENCRYPTION_KEY) };

  try {
    await assertWithinFreeLimit(db, lead.orgId, "whatsappMessages");
  } catch (err) {
    if (err instanceof FreeLimitError) return { handled: false };
    throw err;
  }

  if ((parsed.action === "PACK_MORE" || parsed.action === "SEND_LOCATION") && listing?.lat != null && listing?.lng != null) {
    const result = await whatsapp.sendLocationMessage(creds, {
      toE164: lead.phone,
      latitude: listing.lat,
      longitude: listing.lng,
      name: listing.projectName,
      address: listing.address
    });
    await recordFreeFormMessage(db, lead, "LOCATION_PIN", result.waMessageId, env.WA_UTILITY_PRICE_PAISE, listing.id);
  }

  if (parsed.action === "PACK_MORE" && listing?.brochureUrl) {
    const result = await whatsapp.sendDocumentMessage(creds, {
      toE164: lead.phone,
      documentUrl: listing.brochureUrl,
      filename: `${listing.projectName}-brochure.pdf`,
      caption: listing.projectName
    });
    await recordFreeFormMessage(db, lead, "BROCHURE_DOCUMENT", result.waMessageId, env.WA_UTILITY_PRICE_PAISE, listing.id);
  }

  return { handled: true };
}

async function recordFreeFormMessage(
  db: Database,
  lead: typeof schema.leads.$inferSelect,
  kind: (typeof schema.whatsappMessageKindEnum.enumValues)[number],
  waMessageId: string,
  chargePaise: number,
  listingId?: string
): Promise<void> {
  await db.insert(schema.whatsappMessages).values({
    orgId: lead.orgId,
    leadId: lead.id,
    listingId: listingId ?? null,
    toPhone: lead.phone,
    waMessageId,
    kind,
    status: "SENT",
    chargePaise
  });
}

/** STOP blocks all contact. "Not interested" only ends the follow-ups, unless a visit or call is already on. */
async function optOut(db: Database, lead: Lead, kind: "STOP" | "NOT_INTERESTED"): Promise<void> {
  if (kind === "STOP") {
    await insertIfNew(db, schema.dndNumbers, { orgId: lead.orgId, phone: lead.phone, reason: "Asked to stop on WhatsApp" });
  } else if (["HOT_SITE_VISIT_BOOKED", "DIALING", "IN_CALL", "DO_NOT_CALL", "INVALID_NUMBER"].includes(lead.status)) {
    return;
  }
  await db
    .update(schema.leads)
    .set({ status: kind === "STOP" ? "DO_NOT_CALL" : "NOT_INTERESTED", ...FOLLOW_UP_CLEARED, updatedAt: new Date() })
    .where(eq(schema.leads.id, lead.id));
}

const GREETING = /^\W*(h+i+|he+y+|hello+|hlo|namaste|good (morning|afternoon|evening))\b/i;

/**
 * A buyer messaging the business number directly (including via a Click-to-WhatsApp ad) becomes a
 * lead. The call is only useful once we know which property they mean, so unless the message
 * names one we ask, and call as soon as they answer or after PROPERTY_ANSWER_WAIT_MS.
 */
export async function handleInboundTextMessage(
  db: Database,
  queues: AppQueues,
  whatsapp: WhatsAppProvider,
  env: PropertyPackEnv,
  phoneNumberId: string,
  message: WhatsAppInboundMessage,
  contactName?: string | null
): Promise<void> {
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.phoneNumberId, phoneNumberId) });
  if (!account) return;

  const listings = await db.query.listings.findMany({
    where: (l, { and, eq: eqc }) => and(eqc(l.orgId, account.orgId), eqc(l.active, true)),
    orderBy: (l, { desc }) => [desc(l.createdAt)]
  });
  const choice = parsePropertyChoice(message);
  const listing =
    choice === undefined
      ? matchListingInText([message.text?.body, message.referral?.headline].filter(Boolean).join(" "), listings)
      : (listings.find((l) => l.id === choice) ?? null);
  const answered = choice !== undefined || listing !== null;

  const ask = async (lead: Lead, current?: Listing): Promise<boolean> => {
    try {
      const { waMessageId } = await askWhichProperty(db, whatsapp, env, account, lead, listings, message.id, current);
      await recordFreeFormMessage(db, lead, "OTHER", waMessageId, env.WA_UTILITY_PRICE_PAISE);
      return true;
    } catch (err) {
      console.error(`[whatsapp] property question to lead ${lead.id} failed:`, err);
      return false;
    }
  };

  // Meta's wa_id (message.from) is raw digits with no "+"; leads.phone is stored normalized
  // (+91...) by ingestLead, so the existing-lead lookup has to normalize the same way or it
  // never matches a real WhatsApp sender.
  const normalized = normalizeIndianMobile(message.from);
  const lookupPhone = normalized.ok ? normalized.e164 : message.from;
  const findLead = () =>
    db.query.leads.findFirst({ where: (l, { and, eq: eqc }) => and(eqc(l.orgId, account.orgId), eqc(l.phone, lookupPhone)) });

  const known = await findLead();
  const optOutKind = parseOptOut(message.text?.body);
  if (!known) {
    if (optOutKind) return;
    const shouldAsk = !answered && listings.length > 0;
    const result = await ingestLead(
      db,
      queues,
      buildWhatsAppChatIngestInput({
        orgId: account.orgId,
        fromPhone: message.from,
        contactName,
        messageId: message.id,
        listingId: listing?.id ?? null,
        dialDelayMs: shouldAsk ? PROPERTY_ANSWER_WAIT_MS : undefined,
        referral: message.referral
          ? { adId: message.referral.source_id, headline: message.referral.headline, sourceType: message.referral.source_type }
          : null
      })
    );
    if (result.outcome !== "INGESTED" || !result.dialed || !shouldAsk) return;
    const lead = await findLead();
    if (lead && !(await ask(lead))) await enqueueDial(queues, lead.id, lead.orgId, undefined, lead.dialAttempts);
    return;
  }

  // A call is under way or about to start; the agent will handle it.
  const busy = ["QUEUED", "DIALING", "IN_CALL"].includes(known.status);
  const answering = answered && (await isAwaitingAnswer(db, known.id));
  const isNew = await insertIfNew(db, schema.leadEvents, {
    orgId: account.orgId,
    leadId: known.id,
    type: answered ? "PROPERTY_CHOSEN" : "WHATSAPP_INBOUND",
    source: "WHATSAPP",
    sourceRef: message.id,
    payload: { text: message.text?.body ?? message.interactive?.list_reply?.title ?? null, type: message.type, listingId: listing?.id ?? null }
  });
  if (!isNew) return; // Meta redelivers webhooks

  if (optOutKind) {
    await optOut(db, known, optOutKind);
    return;
  }

  if (answered) {
    if (listing) {
      await db.update(schema.leads).set({ listingId: listing.id, updatedAt: new Date() }).where(eq(schema.leads.id, known.id));
    }
    const calling = await queueCallForKnownLead(db, queues, known, { answering });
    // Nobody is going to call them about it, so answer here instead.
    if (!calling && listing && !busy && (await canMessageLead(db, known))) {
      const since = new Date(Date.now() - REPEAT_CONTACT_COOLDOWN_MS);
      if (choice === undefined && (await wasPackSentSince(db, known.id, listing.id, since))) return;
      try {
        await sendPropertyPack(db, whatsapp, env, { account, lead: known, listing });
      } catch (err) {
        console.error(`[whatsapp] property details to lead ${known.id} failed:`, err);
      }
    }
    return;
  }

  if (message.type !== "text" || listings.length === 0 || !(await canMessageLead(db, known))) return;

  if (known.listingId) {
    // A greeting starts a new conversation. Anything else may just be "ok, thanks", so don't
    // answer that with the list if they've had it in the last few hours.
    const quietMs = GREETING.test(message.text?.body ?? "") ? PROPERTY_ANSWER_WAIT_MS : REPEAT_CONTACT_COOLDOWN_MS;
    if (busy || (await wasAskedRecently(db, known.id, quietMs))) return;
    await ask(known, listings.find((l) => l.id === known.listingId));
    return;
  }

  if (await wasAskedRecently(db, known.id)) return;
  const asked = await ask(known);
  await queueCallForKnownLead(db, queues, known, { answering: false, delayMs: asked ? PROPERTY_ANSWER_WAIT_MS : undefined });
}
