import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ConnectionConflictError,
  PendingMetaPagesError,
  createMetaOAuthState,
  finalizePendingMetaPage,
  handleMetaOAuthCallback,
  listPendingPages,
  verifyMetaOAuthState
} from "@pt/app";
import { MetaPageSubscribeError } from "@pt/integrations";
import { env } from "../env.ts";
import { requireOrgRole } from "../plugins/require-org-role.ts";
import type { AppContext } from "../context.ts";

/**
 * The real Facebook/Instagram "Connect with Facebook" OAuth flow, replacing the paste-a-token
 * forms (POST /admin/meta/pages, POST /api/orgs/:orgId/social-accounts) for anyone able to go
 * through Meta's own consent screen. Those paste-token routes are left in place as a manual
 * fallback — useful before Meta's App Review finishes, or for scripted/admin setup.
 */
export async function metaOAuthConnectRoutes(app: FastifyInstance, ctx: AppContext) {
  // Step 1: the dashboard's "Connect with Facebook" button navigates here (a normal top-level
  // GET, not a fetch) and gets redirected straight on to Facebook's consent screen.
  app.get("/api/orgs/:orgId/meta/oauth/start", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    const userId = await requireOrgRole(req, reply, ctx, orgId, "ADMIN");
    if (!userId) return;
    const state = createMetaOAuthState({ orgId, userId }, env.TOKEN_ENCRYPTION_KEY);
    await reply.redirect(ctx.providers.metaOAuth.buildAuthorizeUrl(state));
  });

  // Step 2: Facebook redirects the browser here directly (this is PUBLIC_BASE_URL, the API's own
  // public origin — it must exactly match a "Valid OAuth Redirect URI" configured on the Meta
  // app). Often another domain than the dashboard's, so there is no session here, and nothing is
  // saved: the dashboard finishes in step 3, as the person who started.
  app.get("/meta/oauth/callback", async (req, reply) => {
    const query = req.query as { code?: string; state?: string; error?: string; error_description?: string };
    const redirectBase = `${env.WEB_PUBLIC_BASE_URL}/integrations`;

    if (query.error) {
      req.log.warn({ error: query.error, description: query.error_description }, "Meta OAuth denied/failed");
      await reply.redirect(`${redirectBase}?metaError=${encodeURIComponent(query.error)}`);
      return;
    }

    const owner = query.state ? verifyMetaOAuthState(query.state, env.TOKEN_ENCRYPTION_KEY) : null;
    if (!owner || !query.code) {
      await reply.redirect(`${redirectBase}?metaError=invalid_state`);
      return;
    }

    try {
      const result = await handleMetaOAuthCallback(ctx.providers.metaOAuth, env.TOKEN_ENCRYPTION_KEY, owner, query.code);
      await reply.redirect(
        result.status === "PENDING" ? `${redirectBase}?metaPending=${encodeURIComponent(result.pendingToken)}` : `${redirectBase}?metaError=no_pages`
      );
    } catch (err) {
      req.log.error({ err }, "Meta OAuth callback failed");
      await reply.redirect(`${redirectBase}?metaError=connect_failed`);
    }
  });

  // Step 3: the dashboard lists the Pages, then connects the only one or the one they pick.
  app.get("/api/orgs/:orgId/meta/oauth/pending", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    const userId = await requireOrgRole(req, reply, ctx, orgId, "ADMIN");
    if (!userId) return;
    const { token } = req.query as { token?: string };
    try {
      await reply.send({ pages: listPendingPages(token ?? "", env.TOKEN_ENCRYPTION_KEY, { orgId, userId }) });
    } catch (err) {
      if (!(err instanceof PendingMetaPagesError)) throw err;
      await reply.code(400).send({ error: err.message });
    }
  });

  const FinalizeSchema = z.object({ token: z.string().min(1), pageId: z.string().min(1) });
  app.post("/api/orgs/:orgId/meta/oauth/finalize", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    const userId = await requireOrgRole(req, reply, ctx, orgId, "ADMIN");
    if (!userId) return;
    const parsed = FinalizeSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    try {
      const { token, pageId } = parsed.data;
      const result = await finalizePendingMetaPage(ctx.db, ctx.providers.metaOAuth, env.TOKEN_ENCRYPTION_KEY, { orgId, userId }, token, pageId);
      await reply.send({ ok: true, ...result });
    } catch (err) {
      req.log.error({ err }, "Meta Page connect failed");
      if (err instanceof ConnectionConflictError) return reply.code(409).send({ error: err.message });
      if (err instanceof PendingMetaPagesError) return reply.code(400).send({ error: err.message });
      if (err instanceof MetaPageSubscribeError) {
        return reply.code(502).send({ error: "Facebook didn't let us receive leads and messages for that page. Connect again and allow everything it asks for." });
      }
      return reply.code(502).send({ error: "Something went wrong with Facebook. Please try again." });
    }
  });
}
