import type { Job } from "bullmq";
import { processQueuedWhatsappMessage, type WhatsappSendJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";
import { env } from "../env.ts";

export async function processWhatsappSendJob(ctx: WorkerContext, job: Job<WhatsappSendJobData>): Promise<void> {
  const result = await processQueuedWhatsappMessage(ctx.db, ctx.providers.whatsapp, env, job.data.messageId);
  job.log(JSON.stringify(result));
}
