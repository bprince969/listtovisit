import Fastify, { type FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import formbody from "@fastify/formbody";
import multipart from "@fastify/multipart";
import { env } from "./env.ts";
import { buildContext } from "./context.ts";
import { registerRawBodyCapture } from "./plugins/raw-body.ts";
import { SESSION_COOKIE_NAME } from "./plugins/session.ts";
import { registerErrorHandler } from "./plugins/error-handler.ts";
import { billingRoutes } from "./routes/billing.ts";
import { healthRoutes } from "./routes/health.ts";
import { metaWebhookRoutes } from "./routes/meta-webhook.ts";
import { micrositeRoutes } from "./routes/microsite.ts";
import { inboundEmailRoutes } from "./routes/inbound-email.ts";
import { manualLeadRoutes } from "./routes/manual-lead.ts";
import { sarvamRoutes } from "./routes/sarvam.ts";
import { sarvamWebhookRoutes } from "./routes/sarvam-webhook.ts";
import { walletRoutes } from "./routes/wallet.ts";
import { metaConnectRoutes } from "./routes/meta-connect.ts";
import { metaOAuthConnectRoutes } from "./routes/meta-oauth-connect.ts";
import { metaPublicConfigRoutes } from "./routes/meta-public-config.ts";
import { whatsappConnectRoutes } from "./routes/whatsapp-connect.ts";
import { whatsappWebhookRoutes } from "./routes/whatsapp-webhook.ts";
import { authRoutes } from "./routes/auth.ts";
import { dashboardLeadRoutes } from "./routes/dashboard-leads.ts";
import { dashboardOrgRoutes } from "./routes/dashboard-org.ts";
import { dashboardListingRoutes } from "./routes/dashboard-listings.ts";
import { dashboardPostRoutes } from "./routes/dashboard-posts.ts";

export async function buildServer() {
  // Trust forwarded addresses only from this machine (the tunnel and the dashboard proxy), so rate
  // limits count each buyer separately instead of everyone behind the tunnel together.
  const app = Fastify({ logger: true, genReqId: () => crypto.randomUUID(), trustProxy: "loopback" });
  const ctx = buildContext();

  registerErrorHandler(app);
  await registerRawBodyCapture(app);
  await app.register(formbody);
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
  // Dashboard pages refresh themselves, and a whole agency can share one office connection. A made-up
  // cookie only gets this higher limit too; sign-in and public forms set their own, stricter ones.
  // Counted apart from signed-out visitors, or a busy office would block its own people from signing in.
  const hasSession = (req: FastifyRequest) => req.headers.cookie?.includes(`${SESSION_COOKIE_NAME}=`) ?? false;
  await app.register(rateLimit, {
    max: (req) => (hasSession(req) ? 1000 : 100),
    keyGenerator: (req) => `${hasSession(req) ? "session" : "visitor"}:${req.ip}`,
    timeWindow: "1 minute"
  });

  await app.register(healthRoutes);
  await app.register((instance) => metaWebhookRoutes(instance, ctx));
  await app.register((instance) => micrositeRoutes(instance, ctx));
  await app.register((instance) => inboundEmailRoutes(instance, ctx));
  await app.register((instance) => manualLeadRoutes(instance, ctx));
  await app.register((instance) => sarvamRoutes(instance, ctx));
  await app.register((instance) => sarvamWebhookRoutes(instance, ctx));
  await app.register((instance) => walletRoutes(instance, ctx));
  await app.register((instance) => billingRoutes(instance, ctx));
  await app.register((instance) => whatsappConnectRoutes(instance, ctx));
  await app.register((instance) => metaConnectRoutes(instance, ctx));
  await app.register((instance) => metaOAuthConnectRoutes(instance, ctx));
  await app.register((instance) => metaPublicConfigRoutes(instance, ctx));
  await app.register((instance) => whatsappWebhookRoutes(instance, ctx));
  await app.register((instance) => authRoutes(instance, ctx));
  await app.register((instance) => dashboardLeadRoutes(instance, ctx));
  await app.register((instance) => dashboardOrgRoutes(instance, ctx));
  await app.register((instance) => dashboardListingRoutes(instance, ctx));
  await app.register((instance) => dashboardPostRoutes(instance, ctx));

  return app;
}

async function main() {
  const app = await buildServer();
  await app.listen({ port: env.PORT, host: env.HOST });
}

if (process.argv[1] && process.argv[1].endsWith("server.ts")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
