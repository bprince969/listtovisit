import type { Job } from "bullmq";
import { generatePostAssets, type GeneratePostAssetsJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";

export async function processGeneratePostAssetsJob(ctx: WorkerContext, job: Job<GeneratePostAssetsJobData>): Promise<void> {
  await generatePostAssets(ctx.db, ctx.providers.storage, ctx.providers.videoCompose, job.data.postId);
}
