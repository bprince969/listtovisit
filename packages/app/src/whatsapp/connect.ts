import { eq } from "drizzle-orm";
import { schema, type Database, type TemplateInfo, upsertRow } from "@pt/db";
import { derivePin, encryptSecret, type Env } from "@pt/core";
import { buildTemplateDefinitions, type EmbeddedSignupSessionInfo, type WhatsAppProvider } from "@pt/integrations";
import { ensureFollowUpTemplate } from "../follow-ups/template.ts";
import { ConnectionConflictError } from "../connection-conflict.ts";

export interface ConnectWhatsAppResult {
  orgId: string;
  displayPhone: string;
  templates: Record<string, TemplateInfo>;
}

interface ResolvedWhatsAppCredentials {
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string;
  accessToken: string;
}

async function finalizeWhatsAppConnection(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_TEMPLATE_LANGUAGE" | "PUBLIC_BASE_URL">,
  orgId: string,
  creds: ResolvedWhatsAppCredentials
): Promise<ConnectWhatsAppResult> {
  // Checked before touching Meta, so a rejected attempt can't disturb the other agency's number.
  const existing = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.phoneNumberId, creds.phoneNumberId) });
  if (existing && existing.orgId !== orgId) {
    throw new ConnectionConflictError("This WhatsApp number is already connected to another agency.");
  }

  await whatsapp.subscribeToWebhooks({ wabaId: creds.wabaId, accessToken: creds.accessToken });
  await whatsapp.registerPhoneNumber(
    { phoneNumberId: creds.phoneNumberId, accessToken: creds.accessToken },
    derivePin(creds.phoneNumberId, env.TOKEN_ENCRYPTION_KEY)
  );

  const templateDefs = buildTemplateDefinitions(env.WA_TEMPLATE_LANGUAGE, env.PUBLIC_BASE_URL);
  const created = await whatsapp.createTemplates({ wabaId: creds.wabaId, accessToken: creds.accessToken }, templateDefs);

  const templates: Record<string, TemplateInfo> = {};
  for (const t of created) templates[t.name] = { status: t.status, category: t.category };

  await upsertRow(db, schema.whatsappAccounts, {
      orgId,
      wabaId: creds.wabaId,
      phoneNumberId: creds.phoneNumberId,
      displayPhone: creds.displayPhone,
      encryptedAccessToken: encryptSecret(creds.accessToken, env.TOKEN_ENCRYPTION_KEY),
      templates
    }, { match: ["orgId"], set: {
        wabaId: creds.wabaId,
        phoneNumberId: creds.phoneNumberId,
        displayPhone: creds.displayPhone,
        encryptedAccessToken: encryptSecret(creds.accessToken, env.TOKEN_ENCRYPTION_KEY),
        templates,
        updatedAt: new Date()
  } });

  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, orgId) });
  if (org?.autoFollowUps) await ensureFollowUpTemplate(db, whatsapp, env, orgId);

  return { orgId, displayPhone: creds.displayPhone, templates };
}

/** spec 7.5 "Connect": exchanges the Embedded Signup code, then creates the 3 templates. */
export async function connectWhatsAppAccount(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_TEMPLATE_LANGUAGE" | "PUBLIC_BASE_URL">,
  orgId: string,
  embeddedSignupCode: string,
  sessionInfo?: EmbeddedSignupSessionInfo,
  redirectUri?: string
): Promise<ConnectWhatsAppResult> {
  const exchange = await whatsapp.exchangeEmbeddedSignupCode(embeddedSignupCode, sessionInfo, redirectUri);
  return finalizeWhatsAppConnection(db, whatsapp, env, orgId, exchange);
}

/**
 * Manual fallback alongside the Embedded Signup flow: connects using a WABA ID, phone number
 * ID and access token copied directly from Meta's WhatsApp > API Setup page, skipping the
 * code-exchange step entirely (useful when Embedded Signup itself is unavailable — e.g. it
 * requires Tech Provider / Solution Partner status that a given app doesn't have yet).
 */
export async function connectWhatsAppAccountWithToken(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY" | "WA_TEMPLATE_LANGUAGE" | "PUBLIC_BASE_URL">,
  orgId: string,
  creds: { wabaId: string; phoneNumberId: string; accessToken: string }
): Promise<ConnectWhatsAppResult> {
  const displayPhone = await whatsapp.getPhoneNumberDisplay({ phoneNumberId: creds.phoneNumberId, accessToken: creds.accessToken });
  return finalizeWhatsAppConnection(db, whatsapp, env, orgId, { ...creds, displayPhone });
}

export async function updateTemplateStatus(
  db: Database,
  orgId: string,
  templateName: string,
  status: TemplateInfo["status"],
  category: TemplateInfo["category"]
): Promise<void> {
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) });
  if (!account) return;
  const templates = { ...account.templates, [templateName]: { status, category } };
  await db.update(schema.whatsappAccounts).set({ templates, updatedAt: new Date() }).where(eq(schema.whatsappAccounts.orgId, orgId));
}
