import { createHmac, timingSafeEqual } from "node:crypto";
import { PaymentError, type CreateSubscriptionInput, type PaymentProvider, type RemoteSubscription } from "./types.ts";

const API = "https://api.razorpay.com/v1";
// Ten years: the longest Razorpay's integration guide allows.
const TOTAL_MONTHS = 120;

const toUnix = (date: Date) => Math.floor(date.getTime() / 1000);

interface RawSubscription {
  id: string;
  status: RemoteSubscription["status"];
  paid_count?: number;
  current_end?: number | null;
}

function parseSubscription(raw: RawSubscription): RemoteSubscription {
  return { id: raw.id, status: raw.status, paidCount: raw.paid_count ?? 0, currentEnd: raw.current_end ? new Date(raw.current_end * 1000) : null };
}

export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = "razorpay";
  readonly keyId: string;
  private readonly auth: string;

  constructor(config: { keyId: string; keySecret: string }) {
    this.keyId = config.keyId;
    this.auth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: this.auth, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000)
    });
    const data = (await response.json().catch(() => ({}))) as T & { error?: { description?: string } };
    if (!response.ok) throw new PaymentError(data.error?.description ?? `Razorpay request failed (${response.status})`, response.status);
    return data;
  }

  async createMonthlyPlan(input: { name: string; amountPaise: number }) {
    return this.request<{ id: string }>("/plans", { period: "monthly", interval: 1, item: { name: input.name, amount: input.amountPaise, currency: "INR" } });
  }

  async createSubscription(input: CreateSubscriptionInput) {
    return parseSubscription(
      await this.request<RawSubscription>("/subscriptions", {
        plan_id: input.planId,
        total_count: TOTAL_MONTHS,
        expire_by: toUnix(input.expireBy),
        ...(input.startAt ? { start_at: toUnix(input.startAt) } : {}),
        ...(input.upfront ? { addons: [{ item: { name: input.upfront.name, amount: input.upfront.amountPaise, currency: "INR" } }] } : {}),
        notes: input.notes
      })
    );
  }

  async getSubscription(id: string) {
    return parseSubscription(await this.request<RawSubscription>(`/subscriptions/${encodeURIComponent(id)}`));
  }

  async cancelSubscription(id: string, atPeriodEnd: boolean) {
    await this.request(`/subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: atPeriodEnd });
  }

  async createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string> }) {
    return this.request<{ id: string }>("/orders", { amount: input.amountPaise, currency: "INR", receipt: input.receipt, notes: input.notes });
  }

  async getOrder(id: string) {
    const order = await this.request<{ id: string; status: string; amount: number }>(`/orders/${encodeURIComponent(id)}`);
    return { id: order.id, paid: order.status === "paid", amountPaise: order.amount };
  }
}

export function verifyRazorpayWebhook(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Which subscription and/or order an event is about. Everything else in it is looked up again. */
export function parseRazorpayWebhook(body: unknown): { subscriptionId?: string; orderId?: string } {
  type Entity = { entity?: { id?: string; order_id?: string | null } };
  const payload = (body as { payload?: { subscription?: Entity; order?: Entity; payment?: Entity } } | null)?.payload;
  return {
    subscriptionId: payload?.subscription?.entity?.id,
    orderId: payload?.order?.entity?.id ?? payload?.payment?.entity?.order_id ?? undefined
  };
}
