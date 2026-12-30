import {
  handleBookSiteVisit,
  handleListNearbyListings,
  handleOnEnd,
  handleOnStart,
  handleSearchListings,
  handleSendPropertyPack
} from "@pt/app";
import type { WorkerContext } from "../context.ts";
import { env } from "../env.ts";

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * DEMO_MODE only, and only while voice itself is fake (not SARVAM_LIVE_MODE): since the fake
 * voice provider never calls our own /sarvam/* webhooks the way the real Sarvam platform would,
 * this plays the whole on-start -> pack -> nearby-listings -> visit -> on-end sequence itself a
 * few seconds after a dial, purely so the demo Kanban board and the lead's WhatsApp timeline
 * visibly move through the pipeline without anyone hand-curling webhook requests (spec section
 * 12). Skipped during a real test call so it doesn't fabricate an outcome on top of whatever
 * actually happens on the real phone call.
 */
export async function maybeStartDemoSimulator(ctx: WorkerContext, callId: string): Promise<void> {
  if (!env.DEMO_MODE || env.SARVAM_LIVE_MODE) return;
  void runDemoSimulation(ctx, callId).catch((err) => {
    console.error(`[demo-simulator] call ${callId} failed:`, err);
  });
}

async function runDemoSimulation(ctx: WorkerContext, callId: string): Promise<void> {
  await delay(1500);
  const started = await handleOnStart(ctx.db, ctx.queues, { callRef: callId });

  // No property on the lead: play a buyer who describes what they want and picks the first match.
  let project: string | undefined;
  if (started?.variables.has_listing === "false") {
    await delay(1500);
    const search = await handleSearchListings(ctx.db, { callRef: callId }, {});
    project = search.listings[0]?.projectName;
    if (!project) {
      await handleOnEnd(ctx.db, ctx.queues, { callRef: callId }, { callLength: "45", callOutcome: "INTERESTED_FOLLOW_UP" });
      return;
    }
  }

  await delay(1500);
  await handleSendPropertyPack(ctx.db, ctx.providers.whatsapp, env, { callRef: callId }, undefined, project);

  // If the org has another active listing nearby, demo the buyer asking "what else do you have
  // here?" too: surface it, then send its pack as well, so the WhatsApp timeline visibly shows
  // both the original listing and a cross-sell.
  await delay(1500);
  const nearby = await handleListNearbyListings(ctx.db, { callRef: callId });
  const otherProject = nearby.listings[0]?.projectName;
  if (otherProject) {
    await delay(1000);
    await handleSendPropertyPack(ctx.db, ctx.providers.whatsapp, env, { callRef: callId }, undefined, otherProject);
  }

  await delay(1500);
  const visitDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const istVisit = new Date(visitDate.getTime() + 5.5 * 60 * 60 * 1000);
  const visitDatetime = `${istVisit.toISOString().slice(0, 10)}T11:00`;
  await handleBookSiteVisit(ctx.db, ctx.queues, { callRef: callId }, visitDatetime, project);

  await delay(1500);
  await handleOnEnd(ctx.db, ctx.queues, { callRef: callId }, { callLength: "182", callOutcome: "SITE_VISIT_BOOKED" });
}
