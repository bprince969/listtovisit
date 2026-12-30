import { schema, type Database, upsertRow } from "@pt/db";
import { decryptSecret, type Env } from "@pt/core";
import type { SocialInboundMessage, SocialMessagingProvider } from "@pt/integrations";

const PROMPT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Instagram and Facebook Messenger never hand us the DM sender's phone number, so a lead
 * captured there can't be auto-dialed directly. Instead we send a one-time "continue on
 * WhatsApp" prompt — if they tap it and message the business's WhatsApp number, the WhatsApp
 * cold-inbound path (handleInboundTextMessage) picks it up as a real, dialable lead.
 */
export async function handleInboundSocialMessage(
  db: Database,
  social: SocialMessagingProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY">,
  event: SocialInboundMessage
): Promise<{ handled: boolean }> {
  if (!event.text) return { handled: false };

  let orgId: string;
  let encryptedAccessToken: string;
  if (event.platform === "FACEBOOK") {
    const page = await db.query.metaPages.findFirst({ where: (p, { eq: eqc }) => eqc(p.pageId, event.pageOrIgAccountId) });
    if (!page) return { handled: false };
    orgId = page.orgId;
    encryptedAccessToken = page.encryptedPageToken;
  } else {
    const account = await db.query.socialAccounts.findFirst({
      where: (a, { and: andc, eq: eqc }) => andc(eqc(a.provider, "INSTAGRAM"), eqc(a.externalAccountId, event.pageOrIgAccountId))
    });
    if (!account) return { handled: false };
    orgId = account.orgId;
    encryptedAccessToken = account.encryptedAccessToken;
  }

  const whatsappAccount = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) });
  if (!whatsappAccount) return { handled: false };

  const existingPrompt = await db.query.socialDmPrompts.findFirst({
    where: (p, { and: andc, eq: eqc }) => andc(eqc(p.orgId, orgId), eqc(p.platform, event.platform), eqc(p.senderId, event.senderId))
  });
  if (existingPrompt && Date.now() - existingPrompt.lastPromptedAt.getTime() < PROMPT_COOLDOWN_MS) {
    return { handled: false };
  }

  const accessToken = decryptSecret(encryptedAccessToken, env.TOKEN_ENCRYPTION_KEY);
  const whatsappDeepLink = `https://wa.me/${whatsappAccount.displayPhone.replace(/\D/g, "")}?text=${encodeURIComponent("Hi, I'm interested in your property")}`;

  await social.sendWhatsAppHandoff({
    accessToken,
    pageOrIgAccountId: event.pageOrIgAccountId,
    recipientId: event.senderId,
    bodyText: "Thanks for reaching out! Tap below to continue on WhatsApp and we'll send you the property details right away.",
    buttonTitle: "Continue on WhatsApp",
    whatsappDeepLink
  });

  await upsertRow(db, schema.socialDmPrompts, { orgId, platform: event.platform, senderId: event.senderId }, { match: ["orgId", "platform", "senderId"], set: { lastPromptedAt: new Date() } });

  return { handled: true };
}
