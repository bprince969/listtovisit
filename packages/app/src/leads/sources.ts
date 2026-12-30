import type { MetaLeadgenDetails } from "@pt/integrations";
import { pickFieldValue, type ParsedPortalLead } from "@pt/integrations";
import type { LeadAttribution } from "@pt/db";
import type { IngestLeadInput } from "./ingest-lead.ts";

export const MICROSITE_CONSENT_TEXT =
  "I agree to receive a call (which may be from an AI assistant and recorded) and WhatsApp messages about this property.";

/** Shown instead when the buyer asks for a call from the agent's site, not from one property. */
export const AGENT_SITE_CONSENT_TEXT =
  "I agree to receive a call (which may be from an AI assistant and recorded) and WhatsApp messages about properties.";

export interface MicrositeFormInput {
  orgId: string;
  listingId: string | null;
  /** The exact wording the buyer ticked. */
  consentText?: string;
  name: string;
  phone: string;
  email?: string;
  consentGiven: boolean;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

export function buildMicrositeIngestInput(input: MicrositeFormInput, sourceRef: string): IngestLeadInput {
  const attribution: LeadAttribution = {
    utmSource: input.utmSource ?? null,
    utmMedium: input.utmMedium ?? null,
    utmCampaign: input.utmCampaign ?? null
  };
  return {
    orgId: input.orgId,
    rawPhone: input.phone,
    name: input.name,
    email: input.email ?? null,
    source: "MICROSITE",
    sourceRef,
    listingId: input.listingId,
    attribution,
    consentText: input.consentText ?? MICROSITE_CONSENT_TEXT,
    consentAt: new Date()
  };
}

export function buildMetaLeadIngestInput(
  orgId: string,
  listingId: string | null,
  details: MetaLeadgenDetails
): IngestLeadInput {
  const name = pickFieldValue(details.fieldData, ["full_name", "name"]);
  const phone = pickFieldValue(details.fieldData, ["phone_number", "phone"]);
  const email = pickFieldValue(details.fieldData, ["email"]);

  const attribution: LeadAttribution = {
    campaignId: details.campaignId ?? null,
    adsetId: details.adsetId ?? null,
    adId: details.adId ?? null,
    formId: details.formId
  };

  return {
    orgId,
    rawPhone: phone ?? "",
    name: name ?? null,
    email: email ?? null,
    source: "META_LEAD_AD",
    sourceRef: details.leadgenId,
    listingId,
    attribution,
    consentText: "Lead consented via Meta Lead Ad form.",
    consentAt: new Date(details.createdTime)
  };
}

const PORTAL_TO_SOURCE = {
  "99ACRES": "PORTAL_99ACRES",
  MAGICBRICKS: "PORTAL_MAGICBRICKS",
  HOUSING: "PORTAL_HOUSING",
  OTHER: "PORTAL_OTHER"
} as const;

export function buildPortalEmailIngestInput(
  orgId: string,
  listingId: string | null,
  parsed: ParsedPortalLead,
  messageId: string
): IngestLeadInput {
  return {
    orgId,
    rawPhone: parsed.phoneE164 ?? "",
    name: parsed.name ?? null,
    email: parsed.email ?? null,
    source: PORTAL_TO_SOURCE[parsed.portal],
    sourceRef: messageId,
    listingId,
    attribution: { portalRef: messageId },
    consentText: "Lead consented via the listing portal's own enquiry form.",
    consentAt: new Date()
  };
}

export const WHATSAPP_CHAT_CONSENT_TEXT = "Lead opened a WhatsApp chat with our business number (user-initiated contact).";

export interface WhatsAppChatInput {
  listingId?: string | null;
  dialDelayMs?: number;
  orgId: string;
  fromPhone: string;
  contactName?: string | null;
  messageId: string;
  referral?: { adId?: string; headline?: string; sourceType?: string } | null;
}

/** spec decision: a cold inbound WhatsApp message (no existing lead matches the phone) creates
 * a new lead instead of being dropped, since the phone number itself is reliable consent-grade
 * identity here (unlike an Instagram/Facebook DM, which never exposes one). */
export function buildWhatsAppChatIngestInput(input: WhatsAppChatInput): IngestLeadInput {
  const attribution: LeadAttribution = {
    adId: input.referral?.adId ?? null
  };
  return {
    orgId: input.orgId,
    rawPhone: input.fromPhone,
    name: input.contactName ?? null,
    email: null,
    source: "WHATSAPP",
    sourceRef: input.messageId,
    listingId: input.listingId ?? null,
    attribution,
    consentText: WHATSAPP_CHAT_CONSENT_TEXT,
    consentAt: new Date(),
    dialDelayMs: input.dialDelayMs
  };
}

export interface ManualLeadInput {
  orgId: string;
  name?: string;
  phone: string;
  email?: string;
  listingId?: string | null;
}

export function buildManualIngestInput(input: ManualLeadInput, sourceRef: string): IngestLeadInput {
  return {
    orgId: input.orgId,
    rawPhone: input.phone,
    name: input.name ?? null,
    email: input.email ?? null,
    source: "MANUAL",
    sourceRef,
    listingId: input.listingId ?? null,
    attribution: {},
    consentText: "Entered manually by broker staff; verbal consent obtained offline.",
    consentAt: new Date()
  };
}
