import { runDueFollowUps } from "@pt/app";
import type { WorkerContext } from "../context.ts";
import { env } from "../env.ts";

let running = false;

/** Runs every minute; skips a turn if the last one is still going. */
export async function processFollowUps(ctx: WorkerContext): Promise<void> {
  if (running) return;
  running = true;
  try {
    const results = await runDueFollowUps(ctx.db, ctx.queues, env);
    for (const { leadId, result } of results) if (result !== "WAITING") console.log(`[follow-ups] lead ${leadId}: ${result}`);
  } catch (err) {
    console.error("[follow-ups] run failed:", err);
  } finally {
    running = false;
  }
}
