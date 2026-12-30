import { and, eq, gt, ne } from "drizzle-orm";
import { schema, type Database, type Lead, type Listing, type WhatsappAccount, insertRows } from "@pt/db";
import { decryptSecret, formatSpokenPriceRange, type Env } from "@pt/core";
import { TEMPLATE_NAMES, sanitizeTemplateParam, type WhatsAppProvider } from "@pt/integrations";
import { assertWithinFreeLimit } from "../billing/limits.ts";
import { personalLinkPath } from "../listings/personal-link.ts";
import { hasOpenServiceWindow } from "./service-window.ts";

export type PropertyPackEnv = Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_TEMPLATE_LANGUAGE" | "PUBLIC_BASE_URL" | "WA_UTILITY_PRICE_PAISE">;

/**
 * One property's details, as both the approved template and a normal message. The page link names
 * the lead so their visit is recognised, unless `personal` is off (a test sent to someone else).
 */
export function buildPropertyPack(env: Pick<Env, "PUBLIC_BASE_URL">, lead: Lead, listing: Listing, personal = true) {
  const link = personal ? personalLinkPath(listing.slug, lead.id) : listing.slug;
  const name = sanitizeTemplateParam((lead.name ?? "Sir/Ma'am").split(/\s+/)[0] ?? "Sir/Ma'am");
  const place = `${listing.locality}, ${listing.city}`;
  const configurations = listing.configurations.join("/");
  const price = formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise);
  const hasLocation = listing.lat != null && listing.lng != null;
  const extras = [listing.brochureUrl && "Brochure", hasLocation && "Location"].filter(Boolean).join(" & ");
  return {
    bodyParams: [name, listing.projectName, place, configurations, price, listing.reraNumber ?? "N/A"].map(sanitizeTemplateParam),
    // property_pack_v1 has 2 buttons: index 0 is the URL button, index 1 is this quick reply.
    buttonPayloads: [{ index: 1, payload: `PACK_MORE:${lead.id}` }],
    urlButtonParams: [{ index: 0, text: link }],
    freeForm: {
      body: [
        `Hi ${name}, here are the details for ${listing.projectName} in ${place}.`,
        "",
        ...(configurations ? [`Configurations: ${configurations}`] : []),
        `Price: ${price}`,
        ...(listing.reraNumber ? [`RERA: ${listing.reraNumber}`] : []),
        "",
        `Photos & tour: ${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/t/${link}`
      ].join("\n"),
      buttons: extras ? [{ id: `PACK_MORE:${lead.id}`, title: extras }] : []
    }
  };
}

/**
 * Sends one property's details and records the message. Uses a normal message while the buyer's
 * 24-hour window is open (no Meta approval needed), and the approved template otherwise.
 * Throws if WhatsApp rejects it.
 */
export async function sendPropertyPack(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: PropertyPackEnv,
  input: { account: WhatsappAccount; lead: Lead; listing: Listing; toPhone?: string; callId?: string; personalLink?: boolean }
): Promise<{ messageId: string }> {
  const { account, lead, listing } = input;
  await assertWithinFreeLimit(db, lead.orgId, "whatsappMessages");
  const toPhone = input.toPhone ?? lead.phone;
  const creds = { phoneNumberId: account.phoneNumberId, accessToken: decryptSecret(account.encryptedAccessToken, env.TOKEN_ENCRYPTION_KEY) };
  const { freeForm: text, ...template } = buildPropertyPack(env, lead, listing, input.personalLink);
  const freeForm = await hasOpenServiceWindow(db, lead, toPhone);
  const { waMessageId } = freeForm
    ? await whatsapp.sendTextMessage(creds, { toE164: toPhone, ...text })
    : await whatsapp.sendTemplateMessage(creds, { toE164: toPhone, templateName: TEMPLATE_NAMES.propertyPack, languageCode: env.WA_TEMPLATE_LANGUAGE, ...template });

  const [row] = await insertRows(db, schema.whatsappMessages, {
    orgId: lead.orgId,
    leadId: lead.id,
    callId: input.callId,
    listingId: listing.id,
    toPhone,
    waMessageId,
    kind: "PROPERTY_PACK",
    template: freeForm ? null : TEMPLATE_NAMES.propertyPack,
    category: freeForm ? null : "UTILITY",
    status: "SENT",
    chargePaise: env.WA_UTILITY_PRICE_PAISE
  });
  return { messageId: row!.id };
}

/** With no listing given, true if details of any property were sent. */
export async function wasPackSentSince(db: Database, leadId: string, listingId: string | null, since: Date): Promise<boolean> {
  const [sent] = await db
    .select({ id: schema.whatsappMessages.id })
    .from(schema.whatsappMessages)
    .where(
      and(
        eq(schema.whatsappMessages.leadId, leadId),
        listingId ? eq(schema.whatsappMessages.listingId, listingId) : undefined,
        eq(schema.whatsappMessages.kind, "PROPERTY_PACK"),
        ne(schema.whatsappMessages.status, "FAILED"),
        gt(schema.whatsappMessages.createdAt, since)
      )
    )
    .limit(1);
  return Boolean(sent);
}
