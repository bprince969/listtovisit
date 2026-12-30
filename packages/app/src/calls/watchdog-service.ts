import { eq } from "drizzle-orm";
import { schema, type Database, insertRows } from "@pt/db";
import { TEMPLATE_NAMES } from "@pt/integrations";
import type { AppQueues } from "../queues/ports.ts";
import type { CallWatchdogJobData } from "../queues/jobs.ts";
import { releaseHold } from "../wallet/ledger.ts";
import { FOLLOW_UP_CLEARED } from "../follow-ups/schedule.ts";
import { handleUnansweredCall } from "./unanswered.ts";

export type WatchdogOutcome =
  | { action: "NONE" }
  | { action: "NO_ANSWER_RETRY_SCHEDULED"; delayMinutes: number }
  | { action: "NO_ANSWER_EXHAUSTED" }
  | { action: "NO_ANSWER_FOLLOW_UP" }
  | { action: "CALL_FAILED_AFTER_ANSWER" };

/**
 * spec 7.2: "if on_start hasn't fired in 3 min -> NO_ANSWER, release the hold, schedule a
 * retry" and "if answered but on_end hasn't arrived in 30 min -> FAILED, release the hold,
 * set the lead to WARM_FOLLOW_UP for a human (never redial someone who already spoke to the
 * agent), and still alert the manager if a visit was booked."
 */
export async function handleCallWatchdog(db: Database, queues: AppQueues, job: CallWatchdogJobData): Promise<WatchdogOutcome> {
  const call = await db.query.calls.findFirst({ where: (c, { eq: eqc }) => eqc(c.id, job.callId) });
  if (!call) return { action: "NONE" };

  if (job.stage === "NO_ANSWER_CHECK") {
    if (call.status !== "DIALING") return { action: "NONE" }; // on_start already fired, nothing to do

    await db.update(schema.calls).set({ status: "NO_ANSWER", updatedAt: new Date() }).where(eq(schema.calls.id, call.id));
    if (call.holdId) await releaseHold(db, call.holdId);

    const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, call.leadId) });
    if (!lead) return { action: "NONE" };

    const result = await handleUnansweredCall(db, queues, lead);
    if (result.action === "RETRY") return { action: "NO_ANSWER_RETRY_SCHEDULED", delayMinutes: result.delayMinutes };
    return { action: result.action === "EXHAUSTED" ? "NO_ANSWER_EXHAUSTED" : "NO_ANSWER_FOLLOW_UP" };
  }

  // NO_ON_END_CHECK. In the assumed on_start/on_end model this only ever sees "IN_PROGRESS"
  // (set by on_start) before on_end resolves it. In SARVAM_LIVE_MODE there's no on_start, so
  // the call can still be sitting in "DIALING" here too — only a terminal status means the
  // real /sarvam/webhook already resolved it.
  if (call.status === "COMPLETED" || call.status === "FAILED" || call.status === "NO_ANSWER") {
    return { action: "NONE" };
  }

  await db.update(schema.calls).set({ status: "FAILED", updatedAt: new Date() }).where(eq(schema.calls.id, call.id));
  if (call.holdId) await releaseHold(db, call.holdId);

  await db
    .update(schema.leads)
    // We don't know how that call went, so leave it to a person: no automatic follow-ups.
    .set({ status: "WARM_FOLLOW_UP", ...FOLLOW_UP_CLEARED, nextActionAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), updatedAt: new Date() })
    .where(eq(schema.leads.id, call.leadId));

  const visit = await db.query.siteVisits.findFirst({
    where: (v, { eq: eqc, and: andc }) => andc(eqc(v.callId, call.id), eqc(v.status, "SCHEDULED"))
  });
  if (visit) {
    const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, call.orgId) });
    const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, call.leadId) });
    if (org?.closingManagerPhone && lead) {
      const [managerAlert] = await insertRows(db, schema.whatsappMessages, {
        orgId: org.id,
        leadId: lead.id,
        callId: call.id,
        listingId: visit.listingId,
        toPhone: org.closingManagerPhone,
        kind: "MANAGER_ALERT",
        template: TEMPLATE_NAMES.managerVisitBooked,
        category: "UTILITY",
        status: "QUEUED"
      });
      await queues.whatsapp.add({ messageId: managerAlert!.id }, { jobId: `wa_manager_alert_${visit.id}` });
    }
  }

  return { action: "CALL_FAILED_AFTER_ANSWER" };
}
