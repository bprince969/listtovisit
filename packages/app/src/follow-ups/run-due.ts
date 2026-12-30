import { randomUUID } from "node:crypto";
import { and, asc, eq, lte } from "drizzle-orm";
import { schema, type Database, type Executor, type Lead, type Organization, updateRows, insertRows } from "@pt/db";
import { FOLLOW_UP_PLANS, followUpStepAt, isWithinIstWindow, nextWindowOpen, type Env } from "@pt/core";
import { TEMPLATE_NAMES } from "@pt/integrations";
import { enqueueDial } from "../calls/dial-service.ts";
import type { AppQueues } from "../queues/ports.ts";
import { hasBalance, hasBalanceForCall } from "../wallet/ledger.ts";
import { hasOpenServiceWindow } from "../whatsapp/service-window.ts";
import { FOLLOW_UP_CLEARED } from "./schedule.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Don't suddenly contact someone we last spoke to weeks ago, e.g. after an empty wallet is topped up. */
const STALE_AFTER_MS = 14 * DAY_MS;
const BATCH_SIZE = 200;
/**
 * New enquiries share the voice provider's few simultaneous calls (4 on Sarvam pay-as-you-go), so
 * follow-up calls go out one per run (the worker runs this every minute) instead of all at once.
 */
const MAX_CALLS_PER_RUN = 1;

type FollowUpEnv = Pick<Env, "WA_MARKETING_PRICE_PAISE">;
export type FollowUpResult = "CALL_QUEUED" | "WHATSAPP_QUEUED" | "SKIPPED_STEP" | "POSTPONED" | "ENDED" | "WAITING";

/** Performs every follow-up that is due. Safe to run from several workers: each step is claimed once. */
export async function runDueFollowUps(
  db: Database,
  queues: AppQueues,
  env: FollowUpEnv,
  opts: { now?: Date; orgId?: string } = {}
): Promise<Array<{ leadId: string; result: FollowUpResult }>> {
  const now = opts.now ?? new Date();
  const due = await db
    .select({ lead: schema.leads, org: schema.organizations })
    .from(schema.leads)
    .innerJoin(schema.organizations, eq(schema.leads.orgId, schema.organizations.id))
    .where(
      and(
        eq(schema.organizations.autoFollowUps, true),
        eq(schema.leads.status, "WARM_FOLLOW_UP"),
        lte(schema.leads.followUpAt, now),
        opts.orgId ? eq(schema.leads.orgId, opts.orgId) : undefined
      )
    )
    .orderBy(asc(schema.leads.followUpAt))
    .limit(BATCH_SIZE);

  const results: Array<{ leadId: string; result: FollowUpResult }> = [];
  let calls = 0;
  for (const { lead, org } of due) {
    try {
      const result = await runOne(db, queues, env, org, lead, now, calls < MAX_CALLS_PER_RUN);
      if (result === "CALL_QUEUED") calls++;
      if (result) results.push({ leadId: lead.id, result });
    } catch (err) {
      console.error(`[follow-ups] lead ${lead.id} failed:`, err);
    }
  }
  return results;
}

/** Returns null if something else changed the lead first. */
async function runOne(db: Database, queues: AppQueues, env: FollowUpEnv, org: Organization, lead: Lead, now: Date, mayCall: boolean): Promise<FollowUpResult | null> {
  const claim = async (set: Partial<typeof schema.leads.$inferInsert>, executor: Executor = db): Promise<boolean> => {
    const claimed = await updateRows(executor, schema.leads, { ...set, updatedAt: new Date() }, and(eq(schema.leads.id, lead.id), eq(schema.leads.status, "WARM_FOLLOW_UP"), eq(schema.leads.followUpAt, lead.followUpAt!)));
    return claimed.length > 0;
  };
  const postponeTo = async (at: Date) => ((await claim({ followUpAt: at })) ? ("POSTPONED" as const) : null);
  const tomorrow = new Date(now.getTime() + DAY_MS);

  const step = lead.followUpPlan ? FOLLOW_UP_PLANS[lead.followUpPlan][lead.followUpStep] : undefined;
  if (!lead.followUpPlan || !step || !lead.lastContactedAt || now.getTime() - lead.lastContactedAt.getTime() > STALE_AFTER_MS) {
    return (await claim({ followUpAt: null })) ? "ENDED" : null;
  }

  const dnd = await db.query.dndNumbers.findFirst({ where: (d, { and: andc, eq: eqc }) => andc(eqc(d.orgId, org.id), eqc(d.phone, lead.phone)) });
  if (dnd) return (await claim({ status: "DO_NOT_CALL", ...FOLLOW_UP_CLEARED })) ? "ENDED" : null;

  if (!isWithinIstWindow(now, org.callingWindowStart, org.callingWindowEnd)) {
    return postponeTo(nextWindowOpen(now, org.callingWindowStart, org.callingWindowEnd));
  }
  // They wrote to us in the last day, so "are you still looking?" would be out of place.
  if (await hasOpenServiceWindow(db, lead, lead.phone)) return postponeTo(tomorrow);

  const following = { followUpStep: lead.followUpStep + 1, followUpAt: followUpStepAt(lead.followUpPlan, lead.followUpStep + 1, now) };

  if (step.action === "CALL") {
    if (!mayCall) return "WAITING";
    if (!(await hasBalanceForCall(db, org))) return postponeTo(tomorrow);
    // The step after a call is scheduled when the call ends.
    if (!(await claim({ status: "QUEUED", followUpStep: following.followUpStep, followUpAt: null }))) return null;
    await enqueueDial(queues, lead.id, lead.orgId, undefined, lead.dialAttempts);
    await db.insert(schema.leadEvents).values({ orgId: org.id, leadId: lead.id, type: "FOLLOW_UP_CALL", source: "SYSTEM", sourceRef: `follow_up_${randomUUID()}` });
    return "CALL_QUEUED";
  }

  const listing = lead.listingId ? await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, lead.listingId!) }) : null;
  const account = await db.query.whatsappAccounts.findFirst({ where: (a, { eq: eqc }) => eqc(a.orgId, org.id) });
  const template = account?.templates[TEMPLATE_NAMES.followUp];
  const listingAvailable = Boolean(listing?.active && !listing.soldAt);
  if (listingAvailable && template?.status === "PENDING") return postponeTo(tomorrow);
  if (!listingAvailable || template?.status !== "APPROVED") return (await claim(following)) ? "SKIPPED_STEP" : null;
  if (!(await hasBalance(db, org.id, env.WA_MARKETING_PRICE_PAISE))) return postponeTo(tomorrow);

  const messageId = await db.transaction(async (tx) => {
    if (!(await claim(following, tx))) return null;
    const [message] = await insertRows(tx, schema.whatsappMessages, {
      orgId: org.id,
      leadId: lead.id,
      listingId: listing!.id,
      toPhone: lead.phone,
      kind: "FOLLOW_UP",
      template: TEMPLATE_NAMES.followUp,
      category: template.category,
      status: "QUEUED"
    });
    await tx.insert(schema.leadEvents).values({ orgId: org.id, leadId: lead.id, type: "FOLLOW_UP_WHATSAPP", source: "SYSTEM", sourceRef: `follow_up_${message!.id}` });
    return message!.id;
  });
  if (!messageId) return null;
  await queues.whatsapp.add({ messageId }, { jobId: `wa_follow_up_${messageId}` });
  return "WHATSAPP_QUEUED";
}
