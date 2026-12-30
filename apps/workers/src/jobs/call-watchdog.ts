import type { Job } from "bullmq";
import { handleCallWatchdog, type CallWatchdogJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";

export async function processCallWatchdogJob(ctx: WorkerContext, job: Job<CallWatchdogJobData>): Promise<void> {
  const outcome = await handleCallWatchdog(ctx.db, ctx.queues, job.data);
  job.log(`${job.data.stage}: ${outcome.action}`);
}
