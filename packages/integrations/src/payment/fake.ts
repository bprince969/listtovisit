import { randomUUID } from "node:crypto";
import type { CreateSubscriptionInput, PaymentProvider, RemoteSubscription } from "./types.ts";

/** For tests only: never used by the app, so a missing key can't turn into free minutes. */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = "fake";
  readonly keyId = `fake_${randomUUID()}`;
  readonly plans: Array<{ name: string; amountPaise: number }> = [];
  readonly subscriptions = new Map<string, RemoteSubscription & { input: CreateSubscriptionInput; cancelledAtPeriodEnd?: boolean }>();
  readonly orders = new Map<string, { id: string; paid: boolean; amountPaise: number }>();

  async createMonthlyPlan(input: { name: string; amountPaise: number }) {
    this.plans.push(input);
    return { id: `plan_${randomUUID()}` };
  }

  async createSubscription(input: CreateSubscriptionInput) {
    const subscription = { id: `sub_${randomUUID()}`, status: "created" as const, paidCount: 0, currentEnd: null, input };
    this.subscriptions.set(subscription.id, subscription);
    return subscription;
  }

  async getSubscription(id: string) {
    return this.subscriptions.get(id)!;
  }

  async cancelSubscription(id: string, atPeriodEnd: boolean) {
    const subscription = this.subscriptions.get(id)!;
    if (atPeriodEnd) subscription.cancelledAtPeriodEnd = true;
    else subscription.status = "cancelled";
  }

  async createOrder(input: { amountPaise: number }) {
    const order = { id: `order_${randomUUID()}`, paid: false, amountPaise: input.amountPaise };
    this.orders.set(order.id, order);
    return order;
  }

  async getOrder(id: string) {
    return this.orders.get(id)!;
  }
}
