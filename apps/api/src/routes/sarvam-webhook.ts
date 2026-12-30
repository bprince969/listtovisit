import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { handleSarvamOutboundWebhook } from "@pt/app";
import { env } from "../env.ts";
import type { AppContext } from "../context.ts";

// Real apps.sarvam.ai outbound-call webhook payload, confirmed by inspecting an actual
// delivery during a live test call — see docs/verify.md. Auth is a `token` query param, not a
// header, because webhook_config (the request we send to trigger the call) has no header field.
const WebhookBodySchema = z.object({
  status: z.string(),
  interaction_id: z.string().nullish(),
  duration: z.number().nullish(),
  recording_url: z.string().nullish(),
  output_agent_variables: z.object({ call_summary: z.string().nullish() }).nullish(),
  final_agent_variables: z.object({ call_summary: z.string().nullish() }).nullish(),
  interaction_transcript: z.array(z.object({ role: z.string(), en_text: z.string().nullish() })).nullish(),
  webhook_config: z.object({ metadata: z.object({ call_ref: z.string().nullish() }).nullish() }).nullish()
});

export async function sarvamWebhookRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/sarvam/webhook", async (req, reply) => {
    const token = (req.query as Record<string, string | undefined>)?.token;
    if (token !== env.SARVAM_TOOL_TOKEN) {
      await reply.code(401).send({ error: "Unauthorized" });
      return;
    }

    const body = WebhookBodySchema.parse(req.body);
    req.log.info({ status: body.status, interactionId: body.interaction_id }, "sarvam outbound webhook received");

    const result = await handleSarvamOutboundWebhook(ctx.db, ctx.queues, {
      interactionId: body.interaction_id,
      callRef: body.webhook_config?.metadata?.call_ref,
      status: body.status,
      durationSeconds: body.duration,
      transcript: body.interaction_transcript,
      callSummary: body.output_agent_variables?.call_summary ?? body.final_agent_variables?.call_summary,
      recordingUrl: body.recording_url
    });

    if (!result) {
      await reply.code(404).send({ error: "Call not found" });
      return;
    }
    await reply.send({ ok: true });
  });
}
