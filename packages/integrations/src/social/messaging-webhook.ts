import type { SocialInboundMessage, SocialMessagingPlatform } from "./types.ts";

// VERIFY: Messenger (object: "page") and Instagram (object: "instagram") deliver inbound DMs
// on the same webhook subscription used for WhatsApp/Lead Ads, but in this `messaging` shape
// rather than the `changes` shape `extractLeadgenChanges`/`parseWhatsAppWebhook` read. Built
// from Meta's public Messenger/Instagram Platform docs, not verified against a real delivery —
// see docs/verify.md.
interface RawMessagingEntry {
  id: string;
  messaging?: Array<{
    sender?: { id: string };
    message?: { mid: string; text?: string };
    referral?: { ad_id?: string; headline?: string; source_type?: string };
  }>;
}

interface RawMessagingBody {
  object: string;
  entry?: RawMessagingEntry[];
}

export function extractSocialMessagingEvents(body: RawMessagingBody): SocialInboundMessage[] {
  const platform: SocialMessagingPlatform | null =
    body.object === "page" ? "FACEBOOK" : body.object === "instagram" ? "INSTAGRAM" : null;
  if (!platform) return [];

  const events: SocialInboundMessage[] = [];
  for (const entry of body.entry ?? []) {
    for (const item of entry.messaging ?? []) {
      if (!item.sender?.id || !item.message) continue;
      events.push({
        platform,
        pageOrIgAccountId: entry.id,
        senderId: item.sender.id,
        text: item.message.text,
        referral: item.referral
          ? { adId: item.referral.ad_id, headline: item.referral.headline, sourceType: item.referral.source_type }
          : undefined
      });
    }
  }
  return events;
}
