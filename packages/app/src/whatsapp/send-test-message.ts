import { schema, type Database } from "@pt/db";
import { TEMPLATE_NAMES, WhatsAppSendError, type WhatsAppProvider } from "@pt/integrations";
import { sendPropertyPack, type PropertyPackEnv } from "./property-pack.ts";

export interface SendTestMessageResult {
  ok: boolean;
  reason?: "NO_ACCOUNT" | "NO_LISTING" | "SEND_FAILED";
  error?: string;
}

/**
 * Sends a real property-details WhatsApp message for a lead on demand, outside the normal
 * dial -> call -> post-call flow — so a broker can check real delivery against their own
 * WhatsApp number without running a full fake call first.
 */
export async function sendTestWhatsAppMessage(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: PropertyPackEnv,
  orgId: string,
  lead: typeof schema.leads.$inferSelect,
  toPhoneOverride?: string
): Promise<SendTestMessageResult> {
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) });
  if (!account) return { ok: false, reason: "NO_ACCOUNT" };

  const listing = lead.listingId
    ? await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, lead.listingId!) })
    : await db.query.listings.findFirst({ where: (l, { and, eq: eqc }) => and(eqc(l.orgId, orgId), eqc(l.active, true)) });
  if (!listing) return { ok: false, reason: "NO_LISTING" };

  const toPhone = toPhoneOverride ?? lead.phone;

  try {
    await sendPropertyPack(db, whatsapp, env, { account, lead, listing, toPhone, personalLink: toPhone === lead.phone });
    return { ok: true };
  } catch (err) {
    const errorMessage = err instanceof WhatsAppSendError ? `${err.code}: ${err.message}` : (err as Error).message;
    await db.insert(schema.whatsappMessages).values({
      orgId,
      leadId: lead.id,
      listingId: listing.id,
      toPhone,
      kind: "PROPERTY_PACK",
      template: TEMPLATE_NAMES.propertyPack,
      category: "UTILITY",
      status: "FAILED",
      error: errorMessage
    });
    return { ok: false, reason: "SEND_FAILED", error: errorMessage };
  }
}
