import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { TOPUP_PACKS, type TopupPackId } from "@pt/core";
import type { PaymentProvider } from "@pt/integrations";
import type { AppQueues } from "../queues/ports.ts";
import { credit } from "../wallet/ledger.ts";
import { requeueWaitingLeads } from "./minutes.ts";
import { currentSubscription } from "./subscriptions.ts";

export type StartTopupResult = { ok: true; orderId: string; amountPaise: number; minutes: number } | { ok: false; reason: "NO_SUBSCRIPTION" };

export async function startTopup(db: Database, payment: PaymentProvider, orgId: string, packId: TopupPackId): Promise<StartTopupResult> {
  // Otherwise top-ups alone would be a way round the subscription.
  if (!(await currentSubscription(db, orgId))) return { ok: false, reason: "NO_SUBSCRIPTION" };
  const pack = TOPUP_PACKS.find((p) => p.id === packId)!;
  const amountPaise = pack.paise;
  const { id } = await payment.createOrder({ amountPaise, receipt: randomUUID(), notes: { org_id: orgId, minutes: String(pack.minutes) } });
  await db.insert(schema.topupOrders).values({ orgId, razorpayId: id, minutes: pack.minutes, amountPaise });
  return { ok: true, orderId: id, amountPaise, minutes: pack.minutes };
}

/** Adds the minutes once Razorpay says the order is paid. Safe to repeat. Null if the order isn't one of ours. */
export async function syncTopup(db: Database, queues: AppQueues, payment: PaymentProvider, orderId: string): Promise<{ paid: boolean } | null> {
  const order = await db.query.topupOrders.findFirst({ where: (o, { eq: eqc }) => eqc(o.razorpayId, orderId) });
  if (!order) return null;
  if (order.paidAt) return { paid: true };

  const remote = await payment.getOrder(orderId);
  if (!remote.paid || remote.amountPaise !== order.amountPaise) return { paid: false };

  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, order.orgId) });
  if (!org) return null;
  await credit(db, org.id, order.minutes * org.voicePricePaisePerMin, "TOPUP", `topup-${orderId}`, `${order.minutes} minute top-up`);
  await db.update(schema.topupOrders).set({ paidAt: new Date() }).where(eq(schema.topupOrders.id, order.id));
  await requeueWaitingLeads(db, queues, org.id);
  return { paid: true };
}
