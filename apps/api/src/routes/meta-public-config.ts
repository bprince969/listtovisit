import type { FastifyInstance } from "fastify";
import { env } from "../env.ts";
import type { AppContext } from "../context.ts";

/**
 * App ID and Embedded Signup config ID are not secrets — the Facebook JS SDK needs them in the
 * browser regardless (they're visible in the page's own network traffic once the SDK runs). This
 * just lets the dashboard pick them up from the one root `.env` instead of needing its own
 * NEXT_PUBLIC_* build-time copies.
 */
export async function metaPublicConfigRoutes(app: FastifyInstance, _ctx: AppContext) {
  app.get("/api/meta/public-config", async (_req, reply) => {
    await reply.send({
      whatsappLiveMode: env.WHATSAPP_LIVE_MODE,
      appId: env.META_APP_ID,
      graphVersion: env.META_GRAPH_VERSION,
      embeddedSignupConfigId: env.META_EMBEDDED_SIGNUP_CONFIG_ID
    });
  });
}
