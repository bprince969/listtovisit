import type { Job } from "bullmq";
import { processPostCall, type PostCallJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";

export async function processPostCallJob(ctx: WorkerContext, job: Job<PostCallJobData>): Promise<void> {
  const result = await processPostCall(ctx.db, ctx.queues, job.data.callId);
  job.log(JSON.stringify(result));
}
