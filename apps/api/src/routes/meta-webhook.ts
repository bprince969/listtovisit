import type { FastifyInstance } from "fastify";
import { extractLeadgenChanges, extractSocialMessagingEvents, verifyMetaWebhookSignature, type MetaWebhookBody } from "@pt/integrations";
import { handleInboundSocialMessage } from "@pt/app";
import { env } from "../env.ts";
import type { AppContext } from "../context.ts";

export async function metaWebhookRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/webhooks/meta", async (req, reply) => {
    const query = req.query as Record<string, string>;
    if (query["hub.mode"] === "subscribe" && query["hub.verify_token"] === env.META_WEBHOOK_VERIFY_TOKEN) {
      await reply.send(query["hub.challenge"]);
      return;
    }
    await reply.code(403).send({ error: "Verification failed" });
  });

  app.post("/webhooks/meta", async (req, reply) => {
    const signatureOk = verifyMetaWebhookSignature(
      req.rawBody ?? Buffer.from(JSON.stringify(req.body)),
      req.headers["x-hub-signature-256"] as string | undefined,
      env.META_APP_SECRET
    );
    if (!signatureOk) {
      await reply.code(401).send({ error: "Invalid signature" });
      return;
    }

    const body = req.body as MetaWebhookBody;
    const changes = extractLeadgenChanges(body);

    for (const change of changes) {
      const metaPage = await ctx.db.query.metaPages.findFirst({
        where: (p, { eq }) => eq(p.pageId, change.pageId)
      });
      if (!metaPage) {
        req.log.warn({ change }, "Meta leadgen change for unknown page, skipping");
        continue;
      }
      await ctx.queues.metaFetchLead.add(
        { orgId: metaPage.orgId, leadgenId: change.leadgenId, pageId: change.pageId },
        { jobId: `meta_lead_${change.leadgenId}` }
      );
    }

    // Instagram/Facebook DM webhooks arrive on the same callback URL, in a distinct
    // `messaging` shape rather than `changes` — see extractSocialMessagingEvents.
    const socialEvents = extractSocialMessagingEvents(req.body as Parameters<typeof extractSocialMessagingEvents>[0]);
    for (const socialEvent of socialEvents) {
      await handleInboundSocialMessage(ctx.db, ctx.providers.socialMessaging, env, socialEvent);
    }

    await reply.send({ received: true });
  });
}
