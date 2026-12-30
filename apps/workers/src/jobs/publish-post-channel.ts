import type { Job } from "bullmq";
import { publishPostChannel, type PublishPostChannelJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";
import { env } from "../env.ts";

export async function processPublishPostChannelJob(ctx: WorkerContext, job: Job<PublishPostChannelJobData>): Promise<void> {
  await publishPostChannel(
    ctx.db,
    ctx.providers.socialPublish,
    ctx.providers.youtubeOAuth,
    ctx.providers.youtubePublish,
    env.TOKEN_ENCRYPTION_KEY,
    job.data.postChannelId
  );
}
