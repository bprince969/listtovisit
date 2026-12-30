import { eq } from "drizzle-orm";
import { schema, type Database, type TemplateInfo } from "@pt/db";
import { decryptSecret, type Env } from "@pt/core";
import { buildFollowUpTemplate, type WhatsAppProvider } from "@pt/integrations";

export type FollowUpTemplateStatus = TemplateInfo["status"] | "NO_ACCOUNT" | "FAILED";

/**
 * Submits the follow-up message to Meta for approval, or refreshes its status if it is already
 * there. Never throws: follow-up calls work without it.
 */
export async function ensureFollowUpTemplate(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_TEMPLATE_LANGUAGE">,
  orgId: string
): Promise<FollowUpTemplateStatus> {
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) });
  if (!account) return "NO_ACCOUNT";
  try {
    const [created] = await whatsapp.createTemplates(
      { wabaId: account.wabaId, accessToken: decryptSecret(account.encryptedAccessToken, env.TOKEN_ENCRYPTION_KEY) },
      [buildFollowUpTemplate(env.WA_TEMPLATE_LANGUAGE)]
    );
    if (!created) return "FAILED";
    await db
      .update(schema.whatsappAccounts)
      .set({ templates: { ...account.templates, [created.name]: { status: created.status, category: created.category } }, updatedAt: new Date() })
      .where(eq(schema.whatsappAccounts.id, account.id));
    return created.status;
  } catch (err) {
    console.error(`[follow-ups] template for org ${orgId} failed:`, err);
    return "FAILED";
  }
}
