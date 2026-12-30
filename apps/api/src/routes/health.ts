import type { FastifyInstance } from "fastify";
import { env } from "../env.ts";

export async function healthRoutes(app: FastifyInstance) {
  app.get("/healthz", async () => ({ ok: true, time: new Date().toISOString() }));

  // Non-sensitive server feature flags the dashboard needs to render correctly (e.g. whether a
  // generated post video is a real ffmpeg render or a fast demo stub) — not org data, so no auth.
  app.get("/api/config", async () => ({ demoMode: env.DEMO_MODE, videoLiveMode: env.VIDEO_LIVE_MODE }));
}
