import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, insertRows } from "@pt/db";
import { FakePaymentProvider, FakeVoiceProvider } from "@pt/integrations";
import type { PlanId } from "@pt/core";
import { createOrganizationForUser } from "../auth/create-organization.ts";
import { dialLead } from "../calls/dial-service.ts";
import { addTeammate, listTeam, removeTeammate } from "../auth/team.ts";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { AppQueues } from "../queues/ports.ts";
import { credit, newLedgerRef, placeHold, settleHold } from "../wallet/ledger.ts";
import { getMinutesLeft } from "./minutes.ts";
import { cancelSubscriptions, getSubscriptions, seatLimit, startSubscription, syncSubscription } from "./subscriptions.ts";
import { assignCallingNumber, agenciesWithoutNumber } from "./calling-numbers.ts";
import { assertWithinFreeLimit, getFreeUsage } from "./limits.ts";
import { startTopup, syncTopup } from "./topups.ts";

const DAY = 24 * 60 * 60 * 1000;
let db: Database;
let payment: FakePaymentProvider;
let queues: AppQueues;
let dial: InMemoryQueue<{ leadId: string; orgId: string }>;
const orgIds: string[] = [];
const userIds: string[] = [];

beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
});
afterAll(async () => {
  for (const id of orgIds) await db.delete(schema.organizations).where(eq(schema.organizations.id, id));
  for (const id of userIds) await db.delete(schema.users).where(eq(schema.users.id, id));
  await db.delete(schema.razorpayPlans).where(like(schema.razorpayPlans.key, "fake\\_%"));
  await closeDb();
});
beforeEach(() => {
  payment = new FakePaymentProvider();
  dial = new InMemoryQueue();
  queues = {
    dial,
    whatsapp: new InMemoryQueue(),
    metaFetchLead: new InMemoryQueue(),
    callWatchdog: new InMemoryQueue(),
    postCall: new InMemoryQueue(),
    generatePostAssets: new InMemoryQueue(),
    publishPostChannel: new InMemoryQueue()
  };
});

const email = () => `${randomUUID()}@test.invalid`;

async function newOrg() {
  const [org] = await insertRows(db, schema.organizations, { name: "Bill", slug: `bill-${randomUUID()}`, inboundEmailToken: randomUUID(), voicePricePaisePerMin: 600 });
  const [owner] = await insertRows(db, schema.users, { email: email() });
  orgIds.push(org!.id);
  userIds.push(owner!.id);
  await db.insert(schema.memberships).values({ orgId: org!.id, userId: owner!.id, role: "OWNER" });
  return { org: org!, owner: owner! };
}

async function start(orgId: string, plan: PlanId, users: number) {
  const result = await startSubscription(db, payment, orgId, plan, users);
  if (!result.ok) throw new Error(result.reason);
  return result;
}
/** What Razorpay would report, followed by its webhook. */
async function remote(id: string, change: Partial<{ status: "authenticated" | "active" | "pending" | "halted" | "cancelled"; paidCount: number; currentEnd: Date }>) {
  Object.assign(payment.subscriptions.get(id)!, change);
  return syncSubscription(db, queues, payment, id);
}
const inDays = (n: number) => new Date(Date.now() + n * DAY);
async function subscribed(plan: PlanId = "SOLO", users = 1, daysLeft = 15) {
  const made = await newOrg();
  const { subscriptionId } = await start(made.org.id, plan, users);
  await remote(subscriptionId, { status: "active", paidCount: 1, currentEnd: inDays(daysLeft) });
  return { ...made, subscriptionId };
}
async function useMinutes(orgId: string, minutes: number) {
  const hold = await placeHold(db, orgId, 600, newLedgerRef("h"));
  if (!hold.ok) throw new Error("no balance");
  await settleHold(db, hold.holdId, minutes * 600, newLedgerRef("c"));
}

describe("subscribing", () => {
  it("adds minutes only once the month is paid, however many times we hear about it", async () => {
    const { org } = await newOrg();
    const { subscriptionId, amountPaise, dueNowPaise } = await start(org.id, "SOLO", 1);
    expect([amountPaise, dueNowPaise]).toEqual([4_999_00, 4_999_00]);
    await syncSubscription(db, queues, payment, subscriptionId);
    expect((await getMinutesLeft(db, org)).total).toBe(0);
    expect((await getSubscriptions(db, org.id)).current).toBeNull();

    Object.assign(payment.subscriptions.get(subscriptionId)!, { status: "active", paidCount: 1, currentEnd: inDays(30) });
    await Promise.all([1, 2, 3].map(() => syncSubscription(db, queues, payment, subscriptionId)));
    expect(await getMinutesLeft(db, org)).toEqual({ total: 225, plan: 225, topUp: 0 });
  });

  it("replaces unused plan minutes each month and keeps top-ups", async () => {
    const { org, subscriptionId } = await subscribed();
    await credit(db, org.id, 100 * 600, "TOPUP", newLedgerRef("t"));
    await useMinutes(org.id, 25);
    expect(await getMinutesLeft(db, org)).toEqual({ total: 300, plan: 200, topUp: 100 });
    await remote(subscriptionId, { paidCount: 2, currentEnd: inDays(30) });
    expect(await getMinutesLeft(db, org)).toEqual({ total: 325, plan: 225, topUp: 100 });
    await useMinutes(org.id, 250); // plan minutes go first
    expect(await getMinutesLeft(db, org)).toEqual({ total: 75, plan: 0, topUp: 75 });
  });

  it("takes a call that ran past the last minute out of the next month", async () => {
    const { org, subscriptionId } = await subscribed();
    await useMinutes(org.id, 228);
    expect((await getMinutesLeft(db, org)).total).toBe(0);
    await remote(subscriptionId, { paidCount: 2 });
    expect(await getMinutesLeft(db, org)).toEqual({ total: 222, plan: 222, topUp: 0 });
  });

  it("keeps working while a failed renewal is retried, then drops plan minutes but not top-ups", async () => {
    const { org, subscriptionId } = await subscribed();
    await credit(db, org.id, 10 * 600, "TOPUP", newLedgerRef("t"));
    await remote(subscriptionId, { status: "pending" });
    expect((await getMinutesLeft(db, org)).total).toBe(235);
    await remote(subscriptionId, { status: "halted" });
    expect(await getMinutesLeft(db, org)).toEqual({ total: 10, plan: 0, topUp: 10 });
    expect((await getSubscriptions(db, org.id)).current).toBeNull();
  });

  it("calls buyers who were waiting for minutes", async () => {
    const { org } = await newOrg();
    await db.insert(schema.leads).values({ orgId: org.id, phone: "+910000000201", source: "MANUAL", status: "QUEUED" });
    await db.insert(schema.leads).values({ orgId: org.id, phone: "+910000000202", source: "MANUAL", status: "QUEUED", updatedAt: inDays(-20) });
    const { subscriptionId } = await start(org.id, "SOLO", 1);
    await remote(subscriptionId, { status: "active", paidCount: 1 });
    expect(dial.jobs).toHaveLength(1);
  });

  it("refuses impossible user counts and the plan they already have", async () => {
    const { org } = await subscribed();
    for (const [plan, users] of [["SOLO", 5], ["AGENCY", 4], ["AGENCY", 51]] as const) expect(await startSubscription(db, payment, org.id, plan, users)).toEqual({ ok: false, reason: "INVALID_USERS" });
    expect(await startSubscription(db, payment, org.id, "SOLO", 1)).toEqual({ ok: false, reason: "ALREADY_ON_PLAN" });
  });

  it("reuses the Razorpay plan for the same price", async () => {
    await start((await newOrg()).org.id, "AGENCY", 6);
    await start((await newOrg()).org.id, "AGENCY", 6);
    await start((await newOrg()).org.id, "AGENCY", 7);
    expect(payment.plans.map((p) => p.amountPaise)).toEqual([15_999_00, 16_999_00]);
  });
});

describe("changing plan", () => {
  it("moves up at once for the price of the days left, and stops the old plan renewing", async () => {
    const { org, subscriptionId: solo } = await subscribed();
    const up = await start(org.id, "AGENCY", 5);
    expect(up.dueNowPaise).toBeGreaterThan(4_990_00);
    expect(up.dueNowPaise).toBeLessThanOrEqual(5_000_00); // half of 14,999 - 4,999
    expect(payment.subscriptions.get(up.subscriptionId)!.input.upfront!.amountPaise).toBe(up.dueNowPaise);
    expect(await seatLimit(db, org.id)).toBe(1); // not paid yet

    await remote(up.subscriptionId, { status: "authenticated" });
    await remote(up.subscriptionId, {});
    expect(await seatLimit(db, org.id)).toBe(5);
    expect((await getMinutesLeft(db, org)).plan).toBe(225 + 224); // just under half of the 450 extra
    expect(payment.subscriptions.get(solo)!.cancelledAtPeriodEnd).toBe(true);

    await remote(solo, { status: "cancelled" });
    await remote(up.subscriptionId, { status: "active", paidCount: 1, currentEnd: inDays(45) });
    expect((await getMinutesLeft(db, org)).plan).toBe(675);
  });

  it("adds a user to Solo at once, for the days left", async () => {
    const { org } = await subscribed();
    const up = await start(org.id, "SOLO", 2);
    expect(up.amountPaise).toBe(6_998_00);
    expect(up.dueNowPaise).toBeGreaterThan(998_00);
    expect(up.dueNowPaise).toBeLessThanOrEqual(999_50);
    await remote(up.subscriptionId, { status: "authenticated" });
    expect(await seatLimit(db, org.id)).toBe(2);
    expect((await getMinutesLeft(db, org)).plan).toBe(225); // minutes are per plan, not per user
  });

  it("moves down when the month ends, without charging now", async () => {
    const { org } = await subscribed("AGENCY", 5);
    const down = await start(org.id, "SOLO", 1);
    expect(down.dueNowPaise).toBe(0);
    await remote(down.subscriptionId, { status: "authenticated" });
    const { current, scheduled } = await getSubscriptions(db, org.id);
    expect([current!.plan, scheduled!.plan]).toEqual(["AGENCY", "SOLO"]);
    expect((await getMinutesLeft(db, org)).plan).toBe(675);
    expect(await seatLimit(db, org.id)).toBe(1); // nobody new may join who would have to leave
  });

  it("cancels at the end of the month, and can be resumed", async () => {
    const { org, subscriptionId } = await subscribed();
    await cancelSubscriptions(db, payment, org.id);
    expect(payment.subscriptions.get(subscriptionId)!.cancelledAtPeriodEnd).toBe(true);
    expect((await getSubscriptions(db, org.id)).current).toMatchObject({ cancelAtPeriodEnd: true });
    expect((await start(org.id, "SOLO", 1)).dueNowPaise).toBe(0);
  });
});

describe("topping up", () => {
  it("needs a plan, and adds minutes once when Razorpay says it is paid", async () => {
    expect(await startTopup(db, payment, (await newOrg()).org.id, "MIN_250")).toEqual({ ok: false, reason: "NO_SUBSCRIPTION" });
    const { org } = await subscribed();
    const order = await startTopup(db, payment, org.id, "MIN_250");
    if (!order.ok) throw new Error("refused");
    expect(await syncTopup(db, queues, payment, order.orderId)).toEqual({ paid: false });

    payment.orders.get(order.orderId)!.paid = true;
    await syncTopup(db, queues, payment, order.orderId);
    await syncTopup(db, queues, payment, order.orderId);
    expect(await getMinutesLeft(db, org)).toEqual({ total: 475, plan: 225, topUp: 250 });
    expect(await syncTopup(db, queues, payment, "order_unknown")).toBeNull();
  });
});

describe("team", () => {
  const track = async (orgId: string) => userIds.push(...(await listTeam(db, orgId)).map((m) => m.userId));

  it("allows as many people as were paid for", async () => {
    const solo = await subscribed();
    expect(await addTeammate(db, solo.org.id, email(), "ADMIN")).toEqual({ ok: false, reason: "NO_SEATS" });

    const { org, owner } = await subscribed("AGENCY", 5);
    for (let i = 0; i < 3; i++) expect((await addTeammate(db, org.id, email(), "VIEWER")).ok).toBe(true);
    const added = await Promise.all([addTeammate(db, org.id, email(), "ADMIN"), addTeammate(db, org.id, email(), "VIEWER")]);
    expect(added.filter((r) => r.ok)).toHaveLength(1);
    await track(org.id);
    expect(await startSubscription(db, payment, org.id, "SOLO", 1)).toEqual({ ok: false, reason: "TOO_MANY_MEMBERS" });
    expect(await addTeammate(db, solo.org.id, owner.email, "ADMIN")).toEqual({ ok: false, reason: "IN_ANOTHER_AGENCY" });

    const mate = (await listTeam(db, org.id)).find((m) => m.role !== "OWNER")!;
    expect(await removeTeammate(db, org.id, owner.id)).toBe(false);
    expect(await removeTeammate(db, solo.org.id, mate.userId)).toBe(false);
    expect(await removeTeammate(db, org.id, mate.userId)).toBe(true);
  });
});

describe("without a plan", () => {
  const addListing = (orgId: string) =>
    db.insert(schema.listings).values({ orgId, slug: randomUUID(), projectName: "P", city: "Pune", locality: "Baner", address: "x", priceMinPaise: 1, priceMaxPaise: 1 });

  it("gives a new agency 10 minutes, all usable, and replaces them with the plan's", async () => {
    const [user] = await insertRows(db, schema.users, { email: email() });
    userIds.push(user!.id);
    const made = await createOrganizationForUser(db, { DEFAULT_VOICE_PRICE_PAISE_PER_MIN: 600 }, user!.id, { name: "Trial" });
    if (!made.ok) throw new Error(made.reason);
    const { org } = made;
    orgIds.push(org.id);
    expect((await getMinutesLeft(db, org)).total).toBe(10);

    await useMinutes(org.id, 8);
    await db.update(schema.organizations).set({ callingWindowStart: "00:00", callingWindowEnd: "23:59" }).where(eq(schema.organizations.id, org.id));
    const [lead] = await insertRows(db, schema.leads, { orgId: org.id, phone: "+910000000203", source: "MANUAL", status: "QUEUED" });
    expect((await dialLead(db, queues, new FakeVoiceProvider(), { CALL_HOLD_MINUTES: 5, SARVAM_LIVE_MODE: false }, lead!.id)).status).toBe("DIALED");
    const [second] = await insertRows(db, schema.leads, { orgId: org.id, phone: "+910000000204", source: "MANUAL", status: "QUEUED" });
    expect((await dialLead(db, queues, new FakeVoiceProvider(), { CALL_HOLD_MINUTES: 5, SARVAM_LIVE_MODE: false }, second!.id)).status).toBe("BLOCKED");

    const { subscriptionId } = await start(org.id, "SOLO", 1);
    await remote(subscriptionId, { status: "active", paidCount: 1 });
    expect((await getMinutesLeft(db, org)).total).toBe(225);
  });

  it("stops at the free limits until they subscribe, and again if it ends", async () => {
    const { org } = await newOrg();
    for (let i = 0; i < 4; i++) await addListing(org.id);
    await assertWithinFreeLimit(db, org.id, "listings");
    await addListing(org.id);
    await expect(assertWithinFreeLimit(db, org.id, "listings")).rejects.toThrow("5 properties");
    expect((await getFreeUsage(db, org.id))!.find((u) => u.kind === "listings")).toEqual({ kind: "listings", used: 5, limit: 5 });

    const { subscriptionId } = await start(org.id, "SOLO", 1);
    await expect(assertWithinFreeLimit(db, org.id, "listings")).rejects.toThrow(); // not paid yet
    await remote(subscriptionId, { status: "active", paidCount: 1 });
    await assertWithinFreeLimit(db, org.id, "listings");
    expect(await getFreeUsage(db, org.id)).toBeNull();
    await remote(subscriptionId, { status: "cancelled" });
    await expect(assertWithinFreeLimit(db, org.id, "listings")).rejects.toThrow();

    await db.update(schema.organizations).set({ fullAccess: true }).where(eq(schema.organizations.id, org.id));
    await assertWithinFreeLimit(db, org.id, "listings");
  });
});

it("calls from the agency's own number once it has one", async () => {
  const { org } = await subscribed();
  const [lead] = await insertRows(db, schema.leads, { orgId: org.id, phone: "+910000000205", source: "MANUAL", status: "QUEUED" });
  await db.update(schema.organizations).set({ callingWindowStart: "00:00", callingWindowEnd: "23:59" }).where(eq(schema.organizations.id, org.id));
  // Put directly on this agency, so a test number can't be handed to a real one.
  await db.delete(schema.callingNumbers).where(eq(schema.callingNumbers.phone, "+910000000301"));
  await db.update(schema.callingNumbers).set({ orgId: null }).where(eq(schema.callingNumbers.orgId, org.id));
  expect((await agenciesWithoutNumber(db)).map((a) => a.orgId)).toContain(org.id);
  await db.insert(schema.callingNumbers).values({ phone: "+910000000301", connectionId: "conn-1", orgId: org.id });
  try {
    expect((await assignCallingNumber(db, org.id))!.phone).toBe("+910000000301"); // keeps the one it has
    const voice = new FakeVoiceProvider();
    await dialLead(db, queues, voice, { CALL_HOLD_MINUTES: 5, SARVAM_LIVE_MODE: false }, lead!.id);
    expect(voice.calls[0]!.input.from).toEqual({ phone: "+910000000301", connectionId: "conn-1" });
  } finally {
    await db.delete(schema.callingNumbers).where(eq(schema.callingNumbers.phone, "+910000000301"));
  }
});
