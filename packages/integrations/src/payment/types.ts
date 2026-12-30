export interface RemoteSubscription {
  id: string;
  status: "created" | "authenticated" | "active" | "pending" | "halted" | "cancelled" | "completed" | "expired" | "paused";
  /** Months charged so far. */
  paidCount: number;
  currentEnd: Date | null;
}

export interface CreateSubscriptionInput {
  planId: string;
  /** Omit to charge the first month straight away. */
  startAt?: Date;
  /** The customer can't authorise it after this. */
  expireBy: Date;
  upfront?: { name: string; amountPaise: number };
  notes: Record<string, string>;
}

/** Razorpay. The browser and webhooks only ever tell us to look something up here; they are never trusted for amounts or status. */
export interface PaymentProvider {
  readonly name: string;
  /** Public key the browser checkout needs. */
  readonly keyId: string;
  createMonthlyPlan(input: { name: string; amountPaise: number }): Promise<{ id: string }>;
  createSubscription(input: CreateSubscriptionInput): Promise<RemoteSubscription>;
  getSubscription(id: string): Promise<RemoteSubscription>;
  /** `atPeriodEnd` only works once a month has been paid for. */
  cancelSubscription(id: string, atPeriodEnd: boolean): Promise<void>;
  createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<{ id: string }>;
  getOrder(id: string): Promise<{ id: string; paid: boolean; amountPaise: number }>;
}

export class PaymentError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "PaymentError";
  }
}
