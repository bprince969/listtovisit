import { and, eq } from "drizzle-orm";
import { schema, type Database, type Subscription, insertIfNew, updateRows } from "@pt/db";
import { PLANS, isValidSeatCount, planPricePaise, prorateUpgrade, type PlanId } from "@pt/core";
import type { PaymentProvider } from "@pt/integrations";
import type { AppQueues } from "../queues/ports.ts";
import { addPlanMinutes, expirePlanMinutes, startPlanMonth } from "../wallet/ledger.ts";
import { assignCallingNumber } from "./calling-numbers.ts";
import { requeueWaitingLeads } from "./minutes.ts";

const CHECKOUT_EXPIRES_MS = 30 * 60 * 1000;
const MIN_START_DELAY_MS = 60 * 60 * 1000;

/** Paid for and usable now. An upgrade counts from the moment its upfront part is paid, before its own first month. */
function isUsable(s: Subscription): boolean {
  // "pending" is a failed renewal that Razorpay is still retrying.
  return s.status === "active" || s.status === "pending" || (s.status === "authenticated" && s.upfrontPaise > 0);
}

/** Authorised, but only takes over when the current month ends (a downgrade, or resuming after cancelling). */
function isScheduled(s: Subscription): boolean {
  return s.status === "authenticated" && s.upfrontPaise === 0 && s.startsAt !== null;
}

async function subscriptionsOf(db: Database, orgId: string) {
  return db.query.subscriptions.findMany({ where: (s, { eq: eqc }) => eqc(s.orgId, orgId), orderBy: (s, { desc }) => [desc(s.createdAt)] });
}

export async function currentSubscription(db: Database, orgId: string): Promise<Subscription | null> {
  return (await subscriptionsOf(db, orgId)).find(isUsable) ?? null;
}

export async function getSubscriptions(db: Database, orgId: string): Promise<{ current: Subscription | null; scheduled: Subscription | null }> {
  const all = await subscriptionsOf(db, orgId);
  return { current: all.find(isUsable) ?? null, scheduled: all.find(isScheduled) ?? null };
}

/** How many people the agency may have. Without a plan, just the owner. */
export async function seatLimit(db: Database, orgId: string): Promise<number> {
  const { current, scheduled } = await getSubscriptions(db, orgId);
  if (!current) return 1;
  return scheduled ? Math.min(current.seats, scheduled.seats) : current.seats;
}

async function razorpayPlanId(db: Database, payment: PaymentProvider, plan: PlanId, amountPaise: number): Promise<string> {
  const key = `${payment.keyId}:${plan}:${amountPaise}`;
  const known = await db.query.razorpayPlans.findFirst({ where: (p, { eq: eqc }) => eqc(p.key, key) });
  if (known) return known.razorpayId;
  const { id } = await payment.createMonthlyPlan({ name: `ListToVisit ${PLANS[plan].name}`, amountPaise });
  await insertIfNew(db, schema.razorpayPlans, { key, razorpayId: id });
  return id;
}

export type StartSubscriptionResult =
  | { ok: true; subscriptionId: string; amountPaise: number; dueNowPaise: number; startsAt: Date | null }
  | { ok: false; reason: "INVALID_USERS" | "TOO_MANY_MEMBERS" | "ALREADY_ON_PLAN" };

/**
 * Begins a checkout for a first subscription or a change of plan. A change is a new subscription
 * that takes over when the paid month ends, because Razorpay can't edit ones paid by UPI. Moving
 * up also charges the difference for the days left, and applies as soon as that is paid.
 */
export async function startSubscription(
  db: Database,
  payment: PaymentProvider,
  orgId: string,
  plan: PlanId,
  users: number
): Promise<StartSubscriptionResult> {
  if (!isValidSeatCount(plan, users)) return { ok: false, reason: "INVALID_USERS" };
  const members = await db.query.memberships.findMany({ where: (m, { eq: eqc }) => eqc(m.orgId, orgId) });
  if (members.length > users) return { ok: false, reason: "TOO_MANY_MEMBERS" };

  const { current, scheduled } = await getSubscriptions(db, orgId);
  if (current && !scheduled && !current.cancelAtPeriodEnd && current.plan === plan && current.seats === users) return { ok: false, reason: "ALREADY_ON_PLAN" };

  const now = new Date();
  const amountPaise = planPricePaise(plan, users);
  const minutesPerMonth = PLANS[plan].minutesPerMonth;
  const periodEnd = current && (current.currentEnd ?? current.startsAt);
  const startsAt = current ? new Date(Math.max(periodEnd?.getTime() ?? 0, now.getTime() + MIN_START_DELAY_MS)) : null;
  const { upfrontPaise, bonusMinutes } =
    current && startsAt
      ? prorateUpgrade({ amountPaise: current.amountPaise, minutes: current.minutesPerMonth }, { amountPaise, minutes: minutesPerMonth }, now, startsAt)
      : { upfrontPaise: 0, bonusMinutes: 0 };

  const remote = await payment.createSubscription({
    planId: await razorpayPlanId(db, payment, plan, amountPaise),
    startAt: startsAt ?? undefined,
    // An abandoned checkout must not be payable later, alongside another one.
    expireBy: new Date(now.getTime() + CHECKOUT_EXPIRES_MS),
    upfront: upfrontPaise > 0 ? { name: `${PLANS[plan].name} until the next renewal`, amountPaise: upfrontPaise } : undefined,
    notes: { org_id: orgId }
  });
  await db.insert(schema.subscriptions).values({ orgId, razorpayId: remote.id, plan, seats: users, amountPaise, minutesPerMonth, startsAt, upfrontPaise, bonusMinutes });
  return { ok: true, subscriptionId: remote.id, amountPaise, dueNowPaise: current ? upfrontPaise : amountPaise, startsAt };
}

/**
 * Brings our copy in line with Razorpay and adds any minutes that have been paid for. Safe to
 * repeat, and in any order: it reads the current state rather than trusting the event that
 * prompted it. Null if the subscription isn't one of ours.
 */
export async function syncSubscription(db: Database, queues: AppQueues, payment: PaymentProvider, razorpayId: string): Promise<Subscription | null> {
  const synced = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.subscriptions).where(eq(schema.subscriptions.razorpayId, razorpayId)).for("update");
    if (!row) return null;
    const org = await tx.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, row.orgId) });
    if (!org) return null;
    const remote = await payment.getSubscription(razorpayId);

    const [updated] = await updateRows(tx, schema.subscriptions, { status: remote.status, currentEnd: remote.currentEnd ?? row.currentEnd, monthsGranted: Math.max(row.monthsGranted, remote.paidCount), updatedAt: new Date() }, eq(schema.subscriptions.id, row.id));
    const subscription = updated!;

    let added = false;
    if (remote.paidCount > row.monthsGranted) {
      await startPlanMonth(tx, org.id, row.minutesPerMonth * org.voicePricePaisePerMin, `${razorpayId}:month:${remote.paidCount}`);
      added = true;
    } else if (row.status !== "authenticated" && remote.status === "authenticated" && row.bonusMinutes > 0) {
      await addPlanMinutes(tx, org.id, row.bonusMinutes * org.voicePricePaisePerMin, `${razorpayId}:upgrade`);
      added = true;
    }

    const all = await tx.query.subscriptions.findMany({ where: (s, { eq: eqc }) => eqc(s.orgId, org.id), orderBy: (r, { asc: up }) => [up(r.createdAt)] });
    if (!all.some(isUsable) && ["halted", "cancelled", "completed", "paused"].includes(remote.status)) {
      await expirePlanMinutes(tx, org.id, `${razorpayId}:ended:${subscription.monthsGranted}`);
    }
    return { subscription, added, older: all.filter((s) => s.id !== row.id && s.createdAt < row.createdAt) };
  });
  if (!synced) return null;

  // The newest authorised subscription replaces the others. If this fails, the webhook is retried.
  if (["authenticated", "active"].includes(synced.subscription.status)) {
    for (const old of synced.older) await endSubscription(db, payment, old);
  }
  if (synced.subscription.status === "active" && !(await assignCallingNumber(db, synced.subscription.orgId))) {
    console.warn(`[billing] no calling number is free for org ${synced.subscription.orgId}: rent one in Sarvam and add it (docs/razorpay-setup.md)`);
  }
  if (synced.added) await requeueWaitingLeads(db, queues, synced.subscription.orgId);
  return synced.subscription;
}

async function endSubscription(db: Database, payment: PaymentProvider, s: Subscription): Promise<void> {
  if (s.cancelAtPeriodEnd) return;
  if (s.status === "active" || s.status === "pending") {
    await payment.cancelSubscription(s.razorpayId, true);
    await db.update(schema.subscriptions).set({ cancelAtPeriodEnd: true, updatedAt: new Date() }).where(eq(schema.subscriptions.id, s.id));
  } else if (s.status === "authenticated") {
    // Its first month hasn't begun, so there is no period to wait for.
    await payment.cancelSubscription(s.razorpayId, false);
    await db.update(schema.subscriptions).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(schema.subscriptions.id, s.id), eq(schema.subscriptions.status, "authenticated")));
  }
}

/** Stops all future charges. What has been paid for keeps working until the month ends. */
export async function cancelSubscriptions(db: Database, payment: PaymentProvider, orgId: string): Promise<void> {
  for (const s of await subscriptionsOf(db, orgId)) await endSubscription(db, payment, s);
}
