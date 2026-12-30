export interface PublishPostInput {
  accessToken: string;
  /** A Facebook Page id (for publishFacebookPost) or an Instagram Business Account id
   * (for publishInstagramPost). */
  externalAccountId: string;
  /** Publicly fetchable URLs — Meta's Graph API fetches media by URL, it is never uploaded as
   * multipart bytes from this backend. */
  imageUrls: string[];
  caption: string;
}

export interface PublishVideoInput {
  accessToken: string;
  externalAccountId: string;
  /** Publicly fetchable, like imageUrls above. */
  videoUrl: string;
  caption: string;
}

export interface PublishResult {
  externalPostId: string;
}

export interface SocialPublishProvider {
  readonly name: string;
  publishFacebookPost(input: PublishPostInput): Promise<PublishResult>;
  /** 1 image -> a single photo post; 2-10 -> a carousel (Instagram's own carousel limit). */
  publishInstagramPost(input: PublishPostInput): Promise<PublishResult>;
  publishFacebookVideo(input: PublishVideoInput): Promise<PublishResult>;
  /** Instagram has no other kind of single-video post. */
  publishInstagramReel(input: PublishVideoInput): Promise<PublishResult>;
}

export type SocialMessagingPlatform = "FACEBOOK" | "INSTAGRAM";

export interface SocialInboundMessage {
  platform: SocialMessagingPlatform;
  /** The Facebook Page id, or Instagram Business Account id, the DM was sent to. */
  pageOrIgAccountId: string;
  senderId: string;
  text?: string;
  /** Present only when the conversation was opened from an ad's "Send Message" CTA. */
  referral?: { adId?: string; headline?: string; sourceType?: string };
}

export interface SendWhatsAppHandoffInput {
  accessToken: string;
  pageOrIgAccountId: string;
  recipientId: string;
  bodyText: string;
  buttonTitle: string;
  whatsappDeepLink: string;
}

/**
 * Instagram and Facebook Messenger never hand us the DM sender's phone number, so a lead
 * captured there can't be auto-dialed directly. This provider sends a one-time "continue on
 * WhatsApp" prompt instead, handing the lead off to the WhatsApp cold-inbound path (where the
 * phone number *is* the identity) rather than auto-dialing from the DM itself.
 */
export interface SocialMessagingProvider {
  readonly name: string;
  sendWhatsAppHandoff(input: SendWhatsAppHandoffInput): Promise<{ messageId: string }>;
}
