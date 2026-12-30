import type { FastifyInstance } from "fastify";
import {
  handleInboundButtonReply,
  handleInboundTextMessage,
  handleStatusUpdate,
  handleTemplateStatusUpdate
} from "@pt/app";
import { parseWhatsAppWebhook, verifyMetaWebhookSignature } from "@pt/integrations";
import { env } from "../env.ts";
import type { AppContext } from "../context.ts";

export async function whatsappWebhookRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/webhooks/whatsapp", async (req, reply) => {
    const query = req.query as Record<string, string>;
    if (query["hub.mode"] === "subscribe" && query["hub.verify_token"] === env.META_WEBHOOK_VERIFY_TOKEN) {
      await reply.send(query["hub.challenge"]);
      return;
    }
    await reply.code(403).send({ error: "Verification failed" });
  });

  app.post("/webhooks/whatsapp", async (req, reply) => {
    const signatureOk = verifyMetaWebhookSignature(
      req.rawBody ?? Buffer.from(JSON.stringify(req.body)),
      req.headers["x-hub-signature-256"] as string | undefined,
      env.META_APP_SECRET
    );
    if (!signatureOk) {
      await reply.code(401).send({ error: "Invalid signature" });
      return;
    }

    const parsed = parseWhatsAppWebhook(req.body as Parameters<typeof parseWhatsAppWebhook>[0]);

    for (const status of parsed.statuses) {
      await handleStatusUpdate(ctx.db, status);
    }

    for (const message of parsed.messages) {
      const buttonPayload = message.button?.payload ?? message.interactive?.button_reply?.id;
      if (buttonPayload) {
        await handleInboundButtonReply(ctx.db, ctx.queues, ctx.providers.whatsapp, env, buttonPayload);
      } else if (parsed.phoneNumberId) {
        await handleInboundTextMessage(ctx.db, ctx.queues, ctx.providers.whatsapp, env, parsed.phoneNumberId, message, parsed.contactNames[message.from]);
      }
    }

    for (const { wabaId, update } of parsed.templateUpdates) {
      await handleTemplateStatusUpdate(ctx.db, wabaId, update);
    }

    await reply.send({ received: true });
  });
}
