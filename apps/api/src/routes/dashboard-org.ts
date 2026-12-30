import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@pt/db";
import { ANALYTICS_PERIODS, ConnectionConflictError, connectMetaPage, connectWhatsAppAccount, connectWhatsAppAccountWithToken, ensureFollowUpTemplate, getAnalytics, mapLeadForm, orgLogoSrc, removeOrgLogo, saveOrgLogo, updateOrgSettings, type FollowUpTemplateStatus } from "@pt/app";
import { MetaPageSubscribeError, TEMPLATE_NAMES, WhatsAppSendError } from "@pt/integrations";
import { env } from "../env.ts";
import { requireOrgRole } from "../plugins/require-org-role.ts";
import type { AppContext } from "../context.ts";

export async function dashboardOrgRoutes(app: FastifyInstance, ctx: AppContext) {
  // --- WhatsApp status / connect ---
  app.get("/api/orgs/:orgId/whatsapp", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const account = await ctx.db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) });
    await reply.send({
      connected: Boolean(account),
      displayPhone: account?.displayPhone ?? null,
      templates: account?.templates ?? {}
    });
  });

  const WhatsAppConnectSchema = z.object({
    code: z.string().min(1),
    wabaId: z.string().min(1).optional(),
    phoneNumberId: z.string().min(1).optional(),
    redirectUri: z.string().min(1).optional()
  });
  app.post("/api/orgs/:orgId/whatsapp/connect", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = WhatsAppConnectSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    const sessionInfo =
      parsed.data.wabaId && parsed.data.phoneNumberId ? { wabaId: parsed.data.wabaId, phoneNumberId: parsed.data.phoneNumberId } : undefined;
    try {
      await reply.send(await connectWhatsAppAccount(ctx.db, ctx.providers.whatsapp, env, orgId, parsed.data.code, sessionInfo, parsed.data.redirectUri));
    } catch (err) {
      if (err instanceof ConnectionConflictError) {
        await reply.code(409).send({ error: err.message });
        return;
      }
      if (!(err instanceof WhatsAppSendError)) throw err;
      req.log.error({ err }, "WhatsApp connect rejected by Meta");
      await reply.code(502).send({ error: `${err.message} (code ${err.code})` });
    }
  });

  const WhatsAppConnectTokenSchema = z.object({
    wabaId: z.string().min(1),
    phoneNumberId: z.string().min(1),
    accessToken: z.string().min(1)
  });
  app.post("/api/orgs/:orgId/whatsapp/connect-token", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = WhatsAppConnectTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    try {
      await reply.send(await connectWhatsAppAccountWithToken(ctx.db, ctx.providers.whatsapp, env, orgId, parsed.data));
    } catch (err) {
      if (err instanceof ConnectionConflictError) {
        await reply.code(409).send({ error: err.message });
        return;
      }
      if (!(err instanceof WhatsAppSendError)) throw err;
      req.log.error({ err }, "WhatsApp connect rejected by Meta");
      await reply.code(502).send({ error: `${err.message} (code ${err.code})` });
    }
  });

  // --- Meta Page / lead-form mapping ---
  const MetaPageSchema = z.object({ pageId: z.string().min(1), pageAccessToken: z.string().min(1) });
  app.post("/api/orgs/:orgId/meta/pages", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = MetaPageSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    try {
      await connectMetaPage(ctx.db, ctx.providers.metaOAuth, env.TOKEN_ENCRYPTION_KEY, { orgId, ...parsed.data });
      await reply.send({ ok: true });
    } catch (err) {
      if (err instanceof ConnectionConflictError) await reply.code(409).send({ error: err.message });
      else if (err instanceof MetaPageSubscribeError) await reply.code(502).send({ error: err.message });
      else throw err;
    }
  });

  /** Pages whose ad leads reach this agency, and which property each of their forms is about. */
  app.get("/api/orgs/:orgId/meta/lead-forms", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const { metaPages, metaLeadForms, listings } = schema;
    const [pages, forms] = await Promise.all([
      ctx.db.select({ pageId: metaPages.pageId }).from(metaPages).where(eq(metaPages.orgId, orgId)).orderBy(metaPages.createdAt),
      ctx.db
        .select({ formId: metaLeadForms.formId, pageId: metaLeadForms.pageId, projectName: listings.projectName })
        .from(metaLeadForms)
        .innerJoin(listings, eq(listings.id, metaLeadForms.listingId))
        .where(eq(metaLeadForms.orgId, orgId))
        .orderBy(metaLeadForms.createdAt)
    ]);
    await reply.send({ pageIds: pages.map((p) => p.pageId), forms });
  });

  app.delete("/api/orgs/:orgId/meta/lead-forms/:formId", async (req, reply) => {
    const { orgId, formId } = req.params as { orgId: string; formId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    await ctx.db.delete(schema.metaLeadForms).where(and(eq(schema.metaLeadForms.orgId, orgId), eq(schema.metaLeadForms.formId, formId)));
    await reply.send({ ok: true });
  });

  const MetaFormSchema = z.object({ formId: z.string().min(1), pageId: z.string().min(1), listingId: z.string().uuid() });
  app.post("/api/orgs/:orgId/meta/lead-forms", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = MetaFormSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    if (!(await mapLeadForm(ctx.db, { orgId, ...parsed.data }))) {
      await reply.code(404).send({ error: "That listing wasn't found in this agency." });
      return;
    }
    await reply.send({ ok: true });
  });

  // --- Org settings ---
  app.get("/api/orgs/:orgId", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const org = await ctx.db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, orgId) });
    if (!org) {
      await reply.code(404).send({ error: "Org not found" });
      return;
    }
    const inboundEmail = `${org.inboundEmailToken}@${env.INBOUND_EMAIL_DOMAIN}`;
    // What a minute costs us is not the customer's concern; they are sold minutes.
    const { voicePricePaisePerMin: _price, ...visible } = org;
    await reply.send({ org: { ...visible, logoUrl: orgLogoSrc(org) }, inboundEmail });
  });

  const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");
  const SettingsSchema = z.object({
    name: z.string().trim().min(2, "Enter your agency's name (2 to 80 characters).").max(80, "Enter your agency's name (2 to 80 characters).").optional(),
    callingWindowStart: Time.optional(),
    callingWindowEnd: Time.optional(),
    visitWindowStart: Time.optional(),
    visitWindowEnd: Time.optional(),
    closingManagerName: z.string().max(80).nullish(),
    closingManagerPhone: z.string().max(20).nullish(),
    agentPersonaName: z.string().trim().min(1, "Give the AI caller a name.").max(40).optional(),
    autoFollowUps: z.boolean().optional(),
    // Default branding for posts and the listing site; see @pt/app's posts/. The logo has its own route.
    brandColor: z.string().regex(/^#[0-9a-f]{6}$/i, "Choose a colour.").optional(),
    agentDisplayName: z.string().max(80).nullish(),
    agentPhone: z.string().max(20).nullish(),
    tagline: z.string().max(120).nullish()
  });
  app.patch("/api/orgs/:orgId", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = SettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const saved = await updateOrgSettings(ctx.db, orgId, parsed.data);
    if (!saved.ok) {
      await reply.code(400).send({ error: saved.error });
      return;
    }
    // Saving again also refreshes a template that Meta hadn't approved yet.
    let followUpTemplate: FollowUpTemplateStatus | undefined;
    if (parsed.data.autoFollowUps) {
      const account = await ctx.db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId) });
      const known = account?.templates[TEMPLATE_NAMES.followUp]?.status;
      followUpTemplate = known === "APPROVED" ? known : await ensureFollowUpTemplate(ctx.db, ctx.providers.whatsapp, env, orgId);
    }
    await reply.send({ ok: true, followUpTemplate });
  });

  app.post("/api/orgs/:orgId/logo", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "No file uploaded" });
    const body = await file.toBuffer();
    try {
      return await reply.send({ logoUrl: await saveOrgLogo(ctx.db, ctx.providers.storage, orgId, body) });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : "Couldn't save the logo." });
    }
  });

  app.delete("/api/orgs/:orgId/logo", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    await removeOrgLogo(ctx.db, orgId);
    await reply.send({ ok: true });
  });

  const AnalyticsQuerySchema = z.object({ period: z.enum(ANALYTICS_PERIODS).default("30d") });
  app.get("/api/orgs/:orgId/analytics", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const query = AnalyticsQuerySchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Unknown period" });
    await reply.send(await getAnalytics(ctx.db, orgId, query.data.period));
  });
}
