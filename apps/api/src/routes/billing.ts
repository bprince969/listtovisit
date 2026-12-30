import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
  addCallingNumber,
  addTeammate,
  agenciesWithoutNumber,
  cancelSubscriptions,
  getFreeUsage,
  getMinutesLeft,
  getSubscriptions,
  listTeam,
  removeTeammate,
  seatLimit,
  startSubscription,
  startTopup,
  syncSubscription,
  syncTopup
} from "@pt/app";
import { PLANS, PLAN_IDS, TOPUP_PACKS } from "@pt/core";
import type { Subscription } from "@pt/db";
import { PaymentError, parseRazorpayWebhook, verifyRazorpayWebhook, type PaymentProvider } from "@pt/integrations";
import { env } from "../env.ts";
import { requireAdminKey } from "../plugins/require-admin-key.ts";
import { requireOrgRole } from "../plugins/require-org-role.ts";
import type { AppContext } from "../context.ts";

const SubscribeSchema = z.object({ plan: z.enum(PLAN_IDS), users: z.number().int() });
const TopupSchema = z.object({ pack: z.enum(TOPUP_PACKS.map((p) => p.id) as ["MIN_250", "MIN_1000"]) });
const ConfirmSchema = z.object({ subscriptionId: z.string().max(64).optional(), orderId: z.string().max(64).optional() });
const TeammateSchema = z.object({ email: z.string().email().max(200), role: z.enum(["ADMIN", "VIEWER"]) });

const MESSAGES = {
  INVALID_USERS: "Choose a number of users this plan allows.",
  TOO_MANY_MEMBERS: "You have more teammates than that. Remove some first, or choose more users.",
  ALREADY_ON_PLAN: "You're already on this plan.",
  NO_SUBSCRIPTION: "Choose a plan first. Top-ups add to it.",
  NO_SEATS: "All your users are in use. Add users to your plan first.",
  ALREADY_MEMBER: "They're already on your team.",
  IN_ANOTHER_AGENCY: "That email already belongs to another agency."
} as const;

const planView = (s: Subscription | null) =>
  s && { plan: s.plan, name: PLANS[s.plan].name, users: s.seats, pricePaise: s.amountPaise, status: s.status, endsAt: s.currentEnd ?? s.startsAt, startsAt: s.startsAt, cancelled: s.cancelAtPeriodEnd };

export async function billingRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Runs `action` with Razorpay, turning its failures into something a customer can read. */
  async function withPayment(reply: FastifyReply, action: (payment: PaymentProvider) => Promise<unknown>) {
    const payment = ctx.providers.payment;
    if (!payment) return reply.code(503).send({ error: "Payments aren't set up yet." });
    try {
      return await action(payment);
    } catch (err) {
      if (!(err instanceof PaymentError)) throw err;
      app.log.error({ err }, "Razorpay request failed");
      return reply.code(502).send({ error: "The payment service didn't accept that. Please try again in a minute." });
    }
  }

  app.get("/api/orgs/:orgId/billing", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    let { current, scheduled } = await getSubscriptions(ctx.db, orgId);
    // Catches up if a renewal webhook was missed.
    if (ctx.providers.payment && current?.currentEnd && current.currentEnd < new Date()) {
      try {
        await syncSubscription(ctx.db, ctx.queues, ctx.providers.payment, current.razorpayId);
        ({ current, scheduled } = await getSubscriptions(ctx.db, orgId));
      } catch (err) {
        req.log.error({ err }, "Could not refresh subscription");
      }
    }
    const org = await ctx.db.query.organizations.findFirst({ where: (o, { eq }) => eq(o.id, orgId) });
    const number = await ctx.db.query.callingNumbers.findFirst({ where: (n, { eq }) => eq(n.orgId, orgId) });
    await reply.send({
      minutes: await getMinutesLeft(ctx.db, org!),
      freeUsage: await getFreeUsage(ctx.db, orgId),
      callingNumber: number?.phone ?? null,
      current: planView(current),
      scheduled: planView(scheduled),
      plans: PLAN_IDS.map((id) => {
        const p = PLANS[id];
        return { id, name: p.name, basePaise: p.basePaise, includedUsers: p.includedUsers, extraUserPaise: p.extraUserPaise, minUsers: p.minUsers, maxUsers: p.maxUsers, minutes: p.minutesPerMonth };
      }),
      packs: TOPUP_PACKS.map((p) => ({ id: p.id, minutes: p.minutes, pricePaise: p.paise })),
      paymentsReady: Boolean(ctx.providers.payment),
      team: await listTeam(ctx.db, orgId),
      seatLimit: await seatLimit(ctx.db, orgId)
    });
  });

  app.post("/api/orgs/:orgId/billing/subscribe", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "OWNER"))) return;
    const parsed = SubscribeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: MESSAGES.INVALID_USERS });
    return withPayment(reply, async (payment) => {
      const result = await startSubscription(ctx.db, payment, orgId, parsed.data.plan, parsed.data.users);
      if (!result.ok) return reply.code(409).send({ error: MESSAGES[result.reason] });
      return reply.send({ ...result, keyId: payment.keyId });
    });
  });

  app.post("/api/orgs/:orgId/billing/topup", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = TopupSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Choose a top-up." });
    return withPayment(reply, async (payment) => {
      const result = await startTopup(ctx.db, payment, orgId, parsed.data.pack);
      if (!result.ok) return reply.code(409).send({ error: MESSAGES[result.reason] });
      return reply.send({ ...result, keyId: payment.keyId });
    });
  });

  // The browser calls this after checkout so the page updates without waiting for the webhook. It
  // proves nothing by itself: Razorpay is asked whether the money arrived.
  app.post("/api/orgs/:orgId/billing/confirm", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = ConfirmSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid payload" });
    const { subscriptionId, orderId } = parsed.data;
    return withPayment(reply, async (payment) => {
      if (subscriptionId) {
        const row = await ctx.db.query.subscriptions.findFirst({ where: (s, { and, eq }) => and(eq(s.razorpayId, subscriptionId), eq(s.orgId, orgId)) });
        if (!row) return reply.code(404).send({ error: "Not found" });
        const synced = await syncSubscription(ctx.db, ctx.queues, payment, subscriptionId);
        const done = synced?.status === "active" || (synced?.status === "authenticated" && synced.startsAt !== null);
        return reply.send({ done });
      }
      const row = orderId && (await ctx.db.query.topupOrders.findFirst({ where: (o, { and, eq }) => and(eq(o.razorpayId, orderId), eq(o.orgId, orgId)) }));
      if (!row) return reply.code(404).send({ error: "Not found" });
      return reply.send({ done: (await syncTopup(ctx.db, ctx.queues, payment, row.razorpayId))?.paid ?? false });
    });
  });

  app.post("/api/orgs/:orgId/billing/cancel", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "OWNER"))) return;
    return withPayment(reply, async (payment) => {
      await cancelSubscriptions(ctx.db, payment, orgId);
      return reply.send({ ok: true });
    });
  });

  app.post("/api/orgs/:orgId/team", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "OWNER"))) return;
    const parsed = TeammateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter a valid email address." });
    const result = await addTeammate(ctx.db, orgId, parsed.data.email, parsed.data.role);
    if (!result.ok) return reply.code(409).send({ error: MESSAGES[result.reason] });
    return reply.send({ ok: true });
  });

  app.delete("/api/orgs/:orgId/team/:userId", async (req, reply) => {
    const { orgId, userId } = req.params as { orgId: string; userId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "OWNER"))) return;
    if (!z.string().uuid().safeParse(userId).success || !(await removeTeammate(ctx.db, orgId, userId))) return reply.code(404).send({ error: "Not found" });
    return reply.send({ ok: true });
  });

  // Numbers are rented by hand in Sarvam's dashboard (it has no API for that), then added here.
  const NumberSchema = z.object({ phone: z.string().regex(/^\+91\d{10}$/, "Use +91 and 10 digits"), connectionId: z.string().min(1).optional() });
  app.post("/admin/calling-numbers", { preHandler: requireAdminKey }, async (req, reply) => {
    const parsed = NumberSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    const result = await addCallingNumber(ctx.db, parsed.data.phone, parsed.data.connectionId ?? null);
    if (!result.ok) return reply.code(409).send({ error: "That number was already added" });
    return reply.send(result);
  });
  app.get("/admin/calling-numbers", { preHandler: requireAdminKey }, async (_req, reply) => {
    const numbers = await ctx.db.query.callingNumbers.findMany({ orderBy: (r, { asc: up }) => [up(r.createdAt)] });
    return reply.send({ free: numbers.filter((n) => !n.orgId).map((n) => n.phone), assigned: numbers.filter((n) => n.orgId).map((n) => ({ phone: n.phone, orgId: n.orgId })), waiting: await agenciesWithoutNumber(ctx.db) });
  });

  app.post("/webhooks/razorpay", { config: { rateLimit: false } }, async (req, reply) => {
    const signature = req.headers["x-razorpay-signature"];
    if (!req.rawBody || !verifyRazorpayWebhook(req.rawBody, typeof signature === "string" ? signature : undefined, env.RAZORPAY_WEBHOOK_SECRET)) {
      return reply.code(401).send({ error: "Invalid signature" });
    }
    const payment = ctx.providers.payment;
    if (!payment) return reply.code(503).send({ error: "Payments aren't set up yet." });
    // An error here answers 500, and Razorpay sends the event again.
    const { subscriptionId, orderId } = parseRazorpayWebhook(req.body);
    if (subscriptionId) await syncSubscription(ctx.db, ctx.queues, payment, subscriptionId);
    if (orderId) await syncTopup(ctx.db, ctx.queues, payment, orderId);
    return reply.send({ received: true });
  });
}
