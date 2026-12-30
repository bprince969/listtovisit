import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { encryptSecret } from "@pt/core";
import { FakeSocialMessagingProvider } from "@pt/integrations";
import { handleInboundSocialMessage } from "./dm-inbound.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";
const env = { TOKEN_ENCRYPTION_KEY: TOKEN_KEY };

let db: Database;
let social: FakeSocialMessagingProvider;

beforeAll(async () => {
  db = createDb(DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  social = new FakeSocialMessagingProvider();
});

async function setupOrgWithWhatsApp() {
  const [org] = await insertRows(db, schema.organizations, { name: `DM Org ${randomUUID()}`, slug: `dm-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
  await db.insert(schema.whatsappAccounts).values({
    orgId: org!.id,
    wabaId: `waba-${randomUUID()}`,
    phoneNumberId: `phone-${randomUUID()}`,
    displayPhone: "+919800000000",
    encryptedAccessToken: encryptSecret("wa-token", TOKEN_KEY)
  });
  return org!;
}

describe("handleInboundSocialMessage", () => {
  it("sends a 'continue on WhatsApp' handoff for a Facebook Page DM and records the prompt", async () => {
    const org = await setupOrgWithWhatsApp();
    const pageId = `page-${randomUUID()}`;
    await db.insert(schema.metaPages).values({ orgId: org.id, pageId, encryptedPageToken: encryptSecret("page-token", TOKEN_KEY) });

    const result = await handleInboundSocialMessage(db, social, env, {
      platform: "FACEBOOK",
      pageOrIgAccountId: pageId,
      senderId: "psid-1",
      text: "Is this still available?"
    });

    expect(result.handled).toBe(true);
    expect(social.sent).toHaveLength(1);
    expect(social.sent[0]!.whatsappDeepLink).toContain("919800000000");
    expect(social.sent[0]!.recipientId).toBe("psid-1");

    const [prompt] = await db.select().from(schema.socialDmPrompts).where(eq(schema.socialDmPrompts.orgId, org.id));
    expect(prompt!.platform).toBe("FACEBOOK");
    expect(prompt!.senderId).toBe("psid-1");
  });

  it("sends the handoff for an Instagram DM using the socialAccounts token", async () => {
    const org = await setupOrgWithWhatsApp();
    const igAccountId = `ig-${randomUUID()}`;
    await db.insert(schema.socialAccounts).values({
      orgId: org.id,
      provider: "INSTAGRAM",
      externalAccountId: igAccountId,
      encryptedAccessToken: encryptSecret("ig-token", TOKEN_KEY)
    });

    const result = await handleInboundSocialMessage(db, social, env, {
      platform: "INSTAGRAM",
      pageOrIgAccountId: igAccountId,
      senderId: "igsid-1",
      text: "Price for 2BHK?"
    });

    expect(result.handled).toBe(true);
    expect(social.sent).toHaveLength(1);
  });

  it("does not re-prompt the same sender twice within the cooldown window", async () => {
    const org = await setupOrgWithWhatsApp();
    const pageId = `page-${randomUUID()}`;
    await db.insert(schema.metaPages).values({ orgId: org.id, pageId, encryptedPageToken: encryptSecret("page-token", TOKEN_KEY) });

    const event = { platform: "FACEBOOK" as const, pageOrIgAccountId: pageId, senderId: "psid-repeat", text: "Hi" };
    await handleInboundSocialMessage(db, social, env, event);
    const second = await handleInboundSocialMessage(db, social, env, { ...event, text: "Hello again" });

    expect(second.handled).toBe(false);
    expect(social.sent).toHaveLength(1);
  });

  it("does nothing when the org has no WhatsApp number connected to hand off to", async () => {
    const [org] = await insertRows(db, schema.organizations, { name: `No WA Org ${randomUUID()}`, slug: `no-wa-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
    const pageId = `page-${randomUUID()}`;
    await db.insert(schema.metaPages).values({ orgId: org!.id, pageId, encryptedPageToken: encryptSecret("page-token", TOKEN_KEY) });

    const result = await handleInboundSocialMessage(db, social, env, {
      platform: "FACEBOOK",
      pageOrIgAccountId: pageId,
      senderId: "psid-2",
      text: "Hi"
    });

    expect(result.handled).toBe(false);
    expect(social.sent).toHaveLength(0);
  });
});
