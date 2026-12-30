import { Worker } from "bullmq";
import { QUEUE_NAMES } from "@pt/app";
import { buildWorkerContext } from "./context.ts";
import { processFollowUps } from "./jobs/follow-ups.ts";
import { processDialJob } from "./jobs/dial.ts";
import { processCallWatchdogJob } from "./jobs/call-watchdog.ts";
import { processPostCallJob } from "./jobs/post-call.ts";
import { processWhatsappSendJob } from "./jobs/whatsapp-send.ts";
import { processMetaFetchLeadJobHandler } from "./jobs/meta-fetch-lead.ts";
import { processGeneratePostAssetsJob } from "./jobs/generate-post-assets.ts";
import { processPublishPostChannelJob } from "./jobs/publish-post-channel.ts";

const ctx = buildWorkerContext();
const connection = ctx.redis;

const workers = [
  new Worker(QUEUE_NAMES.dial, (job) => processDialJob(ctx, job), { connection }),
  new Worker(QUEUE_NAMES.callWatchdog, (job) => processCallWatchdogJob(ctx, job), { connection }),
  new Worker(QUEUE_NAMES.postCall, (job) => processPostCallJob(ctx, job), { connection }),
  new Worker(QUEUE_NAMES.whatsapp, (job) => processWhatsappSendJob(ctx, job), { connection }),
  new Worker(QUEUE_NAMES.metaFetchLead, (job) => processMetaFetchLeadJobHandler(ctx, job), { connection }),
  new Worker(QUEUE_NAMES.generatePostAssets, (job) => processGeneratePostAssetsJob(ctx, job), { connection, concurrency: 2 }),
  new Worker(QUEUE_NAMES.publishPostChannel, (job) => processPublishPostChannelJob(ctx, job), { connection })
];

const FOLLOW_UP_INTERVAL_MS = 60 * 1000;
const followUpTimer = setInterval(() => void processFollowUps(ctx), FOLLOW_UP_INTERVAL_MS);

for (const worker of workers) {
  worker.on("failed", (job, err) => {
    console.error(`[worker:${worker.name}] job ${job?.id} failed:`, err);
  });
}

console.log(`Workers started: ${workers.map((w) => w.name).join(", ")}`);

// Hook point for a real error-tracking service (Sentry, etc.) — a BullMQ job's own failure
// already surfaces via the per-worker "failed" listener above; these two catch everything else
// (a bug outside a job handler, or a rejected promise nobody awaited).
process.on("unhandledRejection", (reason) => {
  console.error("[workers] Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[workers] Uncaught exception:", err);
});

async function shutdown() {
  console.log("Shutting down workers...");
  clearInterval(followUpTimer);
  await Promise.all(workers.map((w) => w.close()));
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
