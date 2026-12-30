import { eq } from "drizzle-orm";
import { schema, type Database, insertRows } from "@pt/db";
import { isWithinIstWindow, nextWindowOpen, type Env } from "@pt/core";
import type { VoiceProvider } from "@pt/integrations";
import type { AppQueues } from "../queues/ports.ts";
import { dialJobId } from "../queues/names.ts";
import { callHoldPaise, newLedgerRef, placeHold } from "../wallet/ledger.ts";
import { buildOutboundCallVariables } from "./call-variables.ts";

export type DialOutcome =
  | { status: "SKIPPED"; reason: "NOT_QUEUED" | "DND" | "ALREADY_DIALED" }
  | { status: "DEFERRED"; untilMs: number }
  | { status: "BLOCKED"; reason: "INSUFFICIENT_BALANCE" }
  | { status: "DIALED"; callId: string };

/**
 * The dial worker's core logic (spec 7.2). Call this from the BullMQ processor for the
 * `dial-lead` queue; it returns what happened so the worker can decide whether to
 * re-enqueue (deferred) and log appropriately.
 */
export async function dialLead(
  db: Database,
  queues: AppQueues,
  voice: VoiceProvider,
  env: Pick<Env, "CALL_HOLD_MINUTES" | "SARVAM_LIVE_MODE">,
  leadId: string,
  expectedDialAttempts?: number
): Promise<DialOutcome> {
  const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, leadId) });
  if (!lead || lead.status !== "QUEUED") {
    return { status: "SKIPPED", reason: "NOT_QUEUED" };
  }
  if (expectedDialAttempts !== undefined && lead.dialAttempts !== expectedDialAttempts) {
    return { status: "SKIPPED", reason: "ALREADY_DIALED" };
  }

  const dnd = await db.query.dndNumbers.findFirst({
    where: (d, { and, eq: eqc }) => and(eqc(d.orgId, lead.orgId), eqc(d.phone, lead.phone))
  });
  if (dnd) {
    await db.update(schema.leads).set({ status: "DO_NOT_CALL", updatedAt: new Date() }).where(eq(schema.leads.id, lead.id));
    return { status: "SKIPPED", reason: "DND" };
  }

  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, lead.orgId) });
  if (!org) throw new Error(`Organization ${lead.orgId} not found`);

  const now = new Date();
  if (!isWithinIstWindow(now, org.callingWindowStart, org.callingWindowEnd)) {
    const until = nextWindowOpen(now, org.callingWindowStart, org.callingWindowEnd);
    const delayMs = until.getTime() - now.getTime();
    await enqueueDial(queues, lead.id, lead.orgId, delayMs, expectedDialAttempts);
    return { status: "DEFERRED", untilMs: delayMs };
  }

  let listing = lead.listingId
    ? await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, lead.listingId!) })
    : null;
  if (listing?.soldAt) {
    // Sold while the call was waiting (e.g. overnight): the agent asks what they want instead of
    // pitching it, and nothing later in the call can book a visit there.
    await db.update(schema.leads).set({ listingId: null, updatedAt: now }).where(eq(schema.leads.id, lead.id));
    listing = null;
  }

  const attempt = lead.dialAttempts + 1;
  const holdAmount = await callHoldPaise(db, org, env);
  const hold = await placeHold(db, org.id, holdAmount, newLedgerRef(`call-hold-${lead.id}-${attempt}`));

  if (!hold.ok) {
    return { status: "BLOCKED", reason: "INSUFFICIENT_BALANCE" };
  }

  const [call] = await insertRows(db, schema.calls, {
    orgId: org.id,
    leadId: lead.id,
    status: "DIALING",
    attempt,
    toPhone: lead.phone,
    holdId: hold.holdId,
    dialedAt: now
  });
  if (!call) throw new Error("Failed to create call row");

  await db
    .update(schema.leads)
    .set({ status: "DIALING", dialAttempts: attempt, updatedAt: new Date() })
    .where(eq(schema.leads.id, lead.id));

  const variables = buildOutboundCallVariables(org, listing ?? null, lead);
  variables.call_ref = call.id;

  const ownNumber = await db.query.callingNumbers.findFirst({ where: (n, { eq: eqc }) => eqc(n.orgId, org.id) });
  const { providerCallId } = await voice.startOutboundCall({
    toE164: lead.phone,
    externalRef: call.id,
    variables,
    from: ownNumber && { phone: ownNumber.phone, connectionId: ownNumber.connectionId }
  });

  await db.update(schema.calls).set({ providerCallId, updatedAt: new Date() }).where(eq(schema.calls.id, call.id));

  // SARVAM_LIVE_MODE: the real apps.sarvam.ai outbound API never calls an "on_start" hook — it
  // sends one single webhook after the whole call ends (see /sarvam/webhook). A 3-minute
  // "no answer -> auto redial" watchdog built for the other (assumed) on_start/on_end model
  // would misfire on every real call still in progress past 3 minutes and place a second real
  // call to the same lead — it already did exactly that once. /sarvam/webhook resolves the call
  // directly instead; see watchdogNoOnEnd below for the long safety-net fallback.
  if (!env.SARVAM_LIVE_MODE) {
    await queues.callWatchdog.add(
      { callId: call.id, stage: "NO_ANSWER_CHECK" },
      { jobId: `watchdog_no_answer_${call.id}`, delay: 3 * 60 * 1000 }
    );
  } else {
    await queues.callWatchdog.add(
      { callId: call.id, stage: "NO_ON_END_CHECK" },
      { jobId: `watchdog_no_webhook_${call.id}`, delay: 30 * 60 * 1000 }
    );
  }

  return { status: "DIALED", callId: call.id };
}

/** Re-enqueues the dial job after the calling-hours deferral or a retry delay. */
export async function enqueueDial(
  queues: AppQueues,
  leadId: string,
  orgId: string,
  delayMs?: number,
  expectedDialAttempts?: number
): Promise<void> {
  await queues.dial.add({ leadId, orgId, expectedDialAttempts }, { jobId: dialJobId(`${leadId}_${Date.now()}`), delay: delayMs });
}
