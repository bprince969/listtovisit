import { eq } from "drizzle-orm";
import { schema, type Database, type Lead } from "@pt/db";
import { nextRetryDelayMinutes } from "@pt/core";
import { followUpAfterCall } from "../follow-ups/schedule.ts";
import type { AppQueues } from "../queues/ports.ts";
import { enqueueDial } from "./dial-service.ts";

export type UnansweredResult = { action: "RETRY"; delayMinutes: number } | { action: "EXHAUSTED" } | { action: "FOLLOW_UP" };

/** A new lead is retried a few times. A missed follow-up call isn't: the plan moves to its next step. */
export async function handleUnansweredCall(db: Database, queues: AppQueues, lead: Lead): Promise<UnansweredResult> {
  const set = (values: Partial<typeof schema.leads.$inferInsert>) =>
    db.update(schema.leads).set({ ...values, updatedAt: new Date() }).where(eq(schema.leads.id, lead.id));

  if (lead.followUpPlan) {
    const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, lead.orgId) });
    if (!org) throw new Error(`Organization ${lead.orgId} not found`);
    await set({ status: "WARM_FOLLOW_UP", ...followUpAfterCall(org, lead, null) });
    return { action: "FOLLOW_UP" };
  }

  const delayMinutes = nextRetryDelayMinutes(lead.dialAttempts);
  if (delayMinutes === null) {
    await set({ status: "UNREACHABLE" });
    return { action: "EXHAUSTED" };
  }
  await set({ status: "QUEUED" });
  await enqueueDial(queues, lead.id, lead.orgId, delayMinutes * 60 * 1000);
  return { action: "RETRY", delayMinutes };
}
