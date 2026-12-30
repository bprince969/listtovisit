// VERIFY: these shapes follow Meta's publicly documented WhatsApp Cloud API webhook payloads
// as of this build, but were not tested against a real WABA. Reconcile against real webhook
// deliveries before going live (docs/verify.md).

export interface WhatsAppInboundMessage {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  button?: { payload: string; text: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  /** Present only when the chat was opened from a Click-to-WhatsApp ad's "Send Message" CTA. */
  referral?: { source_type?: string; source_id?: string; headline?: string };
}

export interface WhatsAppStatusUpdate {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  recipient_id: string;
  errors?: Array<{ code: number; title: string }>;
}

export interface WhatsAppTemplateStatusUpdate {
  message_template_name: string;
  message_template_language: string;
  event: "APPROVED" | "REJECTED" | "PENDING" | "PAUSED" | "DISABLED";
  reason?: string;
}

export interface ParsedWhatsAppWebhook {
  phoneNumberId?: string;
  messages: WhatsAppInboundMessage[];
  statuses: WhatsAppStatusUpdate[];
  templateUpdates: Array<{ wabaId: string; update: WhatsAppTemplateStatusUpdate }>;
  /** wa_id (phone) -> the sender's WhatsApp profile display name, when Meta includes it. */
  contactNames: Record<string, string>;
}

interface RawWebhookBody {
  entry?: Array<{
    id: string;
    changes?: Array<{
      field: string;
      value: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: WhatsAppInboundMessage[];
        statuses?: WhatsAppStatusUpdate[];
        message_template_name?: string;
        message_template_language?: string;
        event?: WhatsAppTemplateStatusUpdate["event"];
        reason?: string;
      };
    }>;
  }>;
}

export function parseWhatsAppWebhook(body: RawWebhookBody): ParsedWhatsAppWebhook {
  const result: ParsedWhatsAppWebhook = { messages: [], statuses: [], templateUpdates: [], contactNames: {} };

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field === "messages") {
        result.phoneNumberId = change.value.metadata?.phone_number_id ?? result.phoneNumberId;
        result.messages.push(...(change.value.messages ?? []));
        result.statuses.push(...(change.value.statuses ?? []));
        for (const contact of change.value.contacts ?? []) {
          if (contact.wa_id && contact.profile?.name) result.contactNames[contact.wa_id] = contact.profile.name;
        }
      } else if (change.field === "message_template_status_update" && change.value.message_template_name && change.value.event) {
        result.templateUpdates.push({
          wabaId: entry.id,
          update: {
            message_template_name: change.value.message_template_name,
            message_template_language: change.value.message_template_language ?? "en",
            event: change.value.event,
            reason: change.value.reason
          }
        });
      }
    }
  }

  return result;
}

/** PACK_MORE, SEND_LOCATION, CALL_ME or NOT_INTERESTED, then :<leadId> */
export function parseButtonPayload(payload: string): { action: string; leadId: string } | null {
  const [action, leadId] = payload.split(":");
  if (!action || !leadId) return null;
  return { action, leadId };
}
