import type { Job } from "bullmq";
import { dialLead, type DialJobData } from "@pt/app";
import type { WorkerContext } from "../context.ts";
import { env } from "../env.ts";
import { maybeStartDemoSimulator } from "./demo-simulator.ts";

export async function processDialJob(ctx: WorkerContext, job: Job<DialJobData>): Promise<void> {
  const outcome = await dialLead(ctx.db, ctx.queues, ctx.providers.voice, env, job.data.leadId, job.data.expectedDialAttempts);

  switch (outcome.status) {
    case "SKIPPED":
      job.log(`Skipped: ${outcome.reason}`);
      break;
    case "DEFERRED":
      job.log(`Deferred ${Math.round(outcome.untilMs / 60000)} min for calling-hours window`);
      break;
    case "BLOCKED":
      job.log(`Blocked: ${outcome.reason} — will re-queue on wallet top-up`);
      break;
    case "DIALED":
      job.log(`Dialed, callId=${outcome.callId}`);
      await maybeStartDemoSimulator(ctx, outcome.callId);
      break;
  }
}
