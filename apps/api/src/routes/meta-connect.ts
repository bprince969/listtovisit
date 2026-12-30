import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ConnectionConflictError, connectMetaPage, mapLeadForm } from "@pt/app";
import { MetaPageSubscribeError } from "@pt/integrations";
import { env } from "../env.ts";
import { requireAdminKey } from "../plugins/require-admin-key.ts";
import type { AppContext } from "../context.ts";

const ConnectPageSchema = z.object({
  orgId: z.string().uuid(),
  pageId: z.string().min(1),
  pageAccessToken: z.string().min(1),
  /** Take the Page from the agency it is connected to now. */
  moveFromOtherOrg: z.boolean().optional()
});

const MapFormSchema = z.object({
  orgId: z.string().uuid(),
  formId: z.string().min(1),
  pageId: z.string().min(1),
  listingId: z.string().uuid()
});

/**
 * Admin-key-authed manual fallback: registers a Facebook Page's lead-access token directly,
 * for scripted setup or for use before Meta's App Review approves the real flow. The real,
 * self-serve path is the OAuth flow in routes/meta-oauth-connect.ts ("Connect with Facebook" on
 * the dashboard's Integrations page), which obtains this same token via Meta's standard Page
 * connect flow and calls the session-authed equivalent of this logic. See docs/verify.md.
 */
export async function metaConnectRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/admin/meta/pages", { preHandler: requireAdminKey }, async (req, reply) => {
    const parsed = ConnectPageSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const { orgId, pageId, pageAccessToken, moveFromOtherOrg } = parsed.data;
    try {
      await connectMetaPage(ctx.db, ctx.providers.metaOAuth, env.TOKEN_ENCRYPTION_KEY, { orgId, pageId, pageAccessToken, moveFromOtherOrg });
      await reply.send({ ok: true });
    } catch (err) {
      if (err instanceof ConnectionConflictError) await reply.code(409).send({ error: err.message });
      else if (err instanceof MetaPageSubscribeError) await reply.code(502).send({ error: err.message });
      else throw err;
    }
  });

  app.post("/admin/meta/lead-forms", { preHandler: requireAdminKey }, async (req, reply) => {
    const parsed = MapFormSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    if (!(await mapLeadForm(ctx.db, parsed.data))) {
      await reply.code(404).send({ error: "That listing wasn't found in this agency." });
      return;
    }
    await reply.send({ ok: true });
  });
}
