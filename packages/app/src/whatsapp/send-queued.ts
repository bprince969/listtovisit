import { eq } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { decryptSecret, formatIstSpoken, formatPaiseAsRupees, type Env } from "@pt/core";
import {
  TEMPLATE_NAMES,
  WhatsAppSendError,
  sanitizeTemplateParam,
  type ButtonPayloadOverride,
  type UrlButtonParam,
  type WhatsAppProvider
} from "@pt/integrations";
import { assertWithinFreeLimit } from "../billing/limits.ts";
import { buildPropertyPack, type PropertyPackEnv } from "./property-pack.ts";
import { hasOpenServiceWindow } from "./service-window.ts";

export interface SendQueuedResult {
  skipped?: "NOT_FOUND" | "NOT_QUEUED";
  sent?: boolean;
  error?: string;
}

/**
 * Consumes a `whatsapp-send` queue job: looks up the message row, rebuilds the template's
 * body params from the related lead/call/visit/listing context, and sends it. Used for
 * VISIT_CONFIRMATION, MANAGER_ALERT, and property details the agent didn't send during the call
 * (when it does, sarvam-handlers.ts sends them straight away), and automatic follow-ups.
 */
export async function processQueuedWhatsappMessage(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: PropertyPackEnv & Pick<Env, "WA_MARKETING_PRICE_PAISE">,
  messageId: string
): Promise<SendQueuedResult> {
  const message = await db.query.whatsappMessages.findFirst({ where: (m, { eq: eqc }) => eqc(m.id, messageId) });
  if (!message) return { skipped: "NOT_FOUND" };
  if (message.status !== "QUEUED") return { skipped: "NOT_QUEUED" };

  const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, message.leadId) });
  if (!lead) throw new Error(`Lead ${message.leadId} not found for whatsapp message ${message.id}`);
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, message.orgId) });
  if (!account) {
    await db.update(schema.whatsappMessages).set({ status: "FAILED", error: "No WhatsApp account connected" }).where(eq(schema.whatsappMessages.id, message.id));
    return { sent: false, error: "NO_ACCOUNT" };
  }

  const built = await buildBodyParams(db, env, message, lead);
  if (!built) {
    await db.update(schema.whatsappMessages).set({ status: "FAILED", error: "Missing context to build template params" }).where(eq(schema.whatsappMessages.id, message.id));
    return { sent: false, error: "MISSING_CONTEXT" };
  }

  try {
    await assertWithinFreeLimit(db, message.orgId, "whatsappMessages");
    const creds = { phoneNumberId: account.phoneNumberId, accessToken: decryptSecret(account.encryptedAccessToken, env.TOKEN_ENCRYPTION_KEY) };
    const freeForm = built.freeForm && (await hasOpenServiceWindow(db, lead, message.toPhone)) ? built.freeForm : null;
    const result = freeForm
      ? await whatsapp.sendTextMessage(creds, { toE164: message.toPhone, ...freeForm })
      : await whatsapp.sendTemplateMessage(creds, {
          toE164: message.toPhone,
          templateName: message.template ?? "",
          languageCode: env.WA_TEMPLATE_LANGUAGE,
          bodyParams: built.bodyParams,
          buttonPayloads: built.buttonPayloads,
          urlButtonParams: built.urlButtonParams
        });

    const pricePaise = !freeForm && message.category === "MARKETING" ? env.WA_MARKETING_PRICE_PAISE : env.WA_UTILITY_PRICE_PAISE;
    await db
      .update(schema.whatsappMessages)
      .set({ waMessageId: result.waMessageId, status: "SENT", ...(freeForm ? { template: null, category: null } : {}), chargePaise: pricePaise, updatedAt: new Date() })
      .where(eq(schema.whatsappMessages.id, message.id));

    return { sent: true };
  } catch (err) {
    const errorMessage = err instanceof WhatsAppSendError ? `${err.code}: ${err.message}` : (err as Error).message;
    await db.update(schema.whatsappMessages).set({ status: "FAILED", error: errorMessage, updatedAt: new Date() }).where(eq(schema.whatsappMessages.id, message.id));
    return { sent: false, error: errorMessage };
  }
}

interface BuiltTemplateParams {
  bodyParams: string[];
  buttonPayloads?: ButtonPayloadOverride[];
  urlButtonParams?: UrlButtonParam[];
  /** The same message without a template, for buyers whose 24-hour window is open. */
  freeForm?: { body: string; buttons: Array<{ id: string; title: string }> };
}

async function buildBodyParams(
  db: Database,
  env: PropertyPackEnv,
  message: typeof schema.whatsappMessages.$inferSelect,
  lead: typeof schema.leads.$inferSelect
): Promise<BuiltTemplateParams | null> {
  const name = sanitizeTemplateParam((lead.name ?? "Sir/Ma'am").split(/\s+/)[0] ?? "Sir/Ma'am");

  if (message.template === TEMPLATE_NAMES.propertyPack) {
    const listing = message.listingId ? await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, message.listingId!) }) : null;
    return listing ? buildPropertyPack(env, lead, listing) : null;
  }

  if (message.template === TEMPLATE_NAMES.followUp) {
    const listing = message.listingId ? await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, message.listingId!) }) : null;
    if (!listing) return null;
    return {
      bodyParams: [name, sanitizeTemplateParam(listing.projectName), sanitizeTemplateParam(`${listing.locality}, ${listing.city}`)],
      buttonPayloads: [
        { index: 0, payload: `CALL_ME:${lead.id}` },
        { index: 1, payload: `NOT_INTERESTED:${lead.id}` }
      ]
    };
  }

  if (message.template === TEMPLATE_NAMES.siteVisitConfirmed) {
    const visit = message.callId
      ? await db.query.siteVisits.findFirst({ where: (v, { eq: eqc }) => eqc(v.callId, message.callId!) })
      : null;
    if (!visit) return null;
    const listing = await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, visit.listingId) });
    if (!listing) return null;
    const hasLocation = listing.lat != null && listing.lng != null;
    return {
      freeForm: {
        body: `Hi ${name}, your site visit for ${listing.projectName} is confirmed on ${formatIstSpoken(visit.scheduledAt)}.\n\nAddress: ${listing.address}`,
        buttons: hasLocation ? [{ id: `SEND_LOCATION:${lead.id}`, title: "Send location pin" }] : []
      },
      bodyParams: [name, sanitizeTemplateParam(listing.projectName), sanitizeTemplateParam(formatIstSpoken(visit.scheduledAt)), sanitizeTemplateParam(listing.address)],
      // site_visit_confirmed_v1 has 1 button at index 0: the "Send location pin" quick reply.
      buttonPayloads: [{ index: 0, payload: `SEND_LOCATION:${lead.id}` }]
    };
  }

  if (message.template === TEMPLATE_NAMES.managerVisitBooked) {
    const visit = message.callId
      ? await db.query.siteVisits.findFirst({ where: (v, { eq: eqc }) => eqc(v.callId, message.callId!) })
      : null;
    if (!visit) return null;
    const listing = await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, visit.listingId) });
    if (!listing) return null;
    const q = lead.qualification;
    return {
      bodyParams: [
        sanitizeTemplateParam(lead.name ?? "Unknown"),
        sanitizeTemplateParam(lead.phone),
        sanitizeTemplateParam(listing.projectName),
        sanitizeTemplateParam(formatIstSpoken(visit.scheduledAt)),
        sanitizeTemplateParam(q.bhkPreference ?? "N/A"),
        sanitizeTemplateParam(q.budget ?? formatPaiseAsRupees(listing.priceMinPaise)),
        sanitizeTemplateParam(q.timeline ?? "N/A"),
        sanitizeTemplateParam(q.loanNeeded === null || q.loanNeeded === undefined ? "N/A" : q.loanNeeded ? "Yes" : "No"),
        sanitizeTemplateParam(q.callSummary ?? "N/A")
      ]
    };
  }

  return null;
}
