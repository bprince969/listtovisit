import type { Job } from "bullmq";
import { processMetaFetchLeadJob, type MetaFetchLeadJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";
import { env } from "../env.ts";

export async function processMetaFetchLeadJobHandler(ctx: WorkerContext, job: Job<MetaFetchLeadJobData>): Promise<void> {
  const result = await processMetaFetchLeadJob(ctx.db, ctx.queues, ctx.providers.metaLeads, env.TOKEN_ENCRYPTION_KEY, job.data);
  job.log(JSON.stringify(result));
}
