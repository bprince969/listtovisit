import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RazorpayPaymentProvider, parseRazorpayWebhook, verifyRazorpayWebhook } from "./razorpay.ts";

afterEach(() => vi.unstubAllGlobals());

describe("Razorpay webhooks", () => {
  const body = Buffer.from(JSON.stringify({ event: "subscription.charged", payload: { subscription: { entity: { id: "sub_1" } }, payment: { entity: { id: "pay_1", order_id: "order_1" } } } }));
  const sign = (secret: string) => createHmac("sha256", secret).update(body).digest("hex");

  it("accepts only the right signature, and nothing when no secret is set", () => {
    expect(verifyRazorpayWebhook(body, sign("s"), "s")).toBe(true);
    expect(verifyRazorpayWebhook(body, sign("other"), "s")).toBe(false);
    expect(verifyRazorpayWebhook(Buffer.concat([body, Buffer.from(" ")]), sign("s"), "s")).toBe(false);
    expect(verifyRazorpayWebhook(body, undefined, "s")).toBe(false);
    expect(verifyRazorpayWebhook(body, sign(""), "")).toBe(false);
  });

  it("finds what the event is about", () => {
    expect(parseRazorpayWebhook(JSON.parse(body.toString()))).toEqual({ subscriptionId: "sub_1", orderId: "order_1" });
    expect(parseRazorpayWebhook({})).toEqual({ subscriptionId: undefined, orderId: undefined });
  });
});

describe("Razorpay requests", () => {
  function stub(response: unknown, ok = true) {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok, status: ok ? 200 : 400, json: async () => response }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const provider = new RazorpayPaymentProvider({ keyId: "rzp_test_x", keySecret: "secret" });

  it("sends an upgrade as a later start with an upfront charge", async () => {
    const fetchMock = stub({ id: "sub_1", status: "created", paid_count: 0, current_end: null });
    const result = await provider.createSubscription({ planId: "plan_1", startAt: new Date(2_000_000), expireBy: new Date(1_000_000), upfront: { name: "Rest of month", amountPaise: 500 }, notes: {} });
    expect(result).toEqual({ id: "sub_1", status: "created", paidCount: 0, currentEnd: null });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.razorpay.com/v1/subscriptions");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("rzp_test_x:secret").toString("base64")}`);
    expect(JSON.parse(init.body as string)).toEqual({ plan_id: "plan_1", total_count: 120, start_at: 2000, expire_by: 1000, addons: [{ item: { name: "Rest of month", amount: 500, currency: "INR" } }], notes: {} });
  });

  it("reports Razorpay's own reason when it refuses", async () => {
    stub({ error: { description: "Bad plan" } }, false);
    await expect(provider.getSubscription("sub_1")).rejects.toMatchObject({ message: "Bad plan", status: 400 });
  });
});
