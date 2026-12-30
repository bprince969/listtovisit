import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, insertIfNew, updateRows } from "@pt/db";
import { FOLLOW_UPS_DONE, FOLLOW_UP_CLEARED, buildManualIngestInput, ingestLead, nextFollowUp, sendTestWhatsAppMessage } from "@pt/app";
import { env } from "../env.ts";
import { requireOrgRole } from "../plugins/require-org-role.ts";
import type { AppContext } from "../context.ts";

export async function dashboardLeadRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/orgs/:orgId/leads", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;

    const [org, leads, listings, visits] = await Promise.all([
      ctx.db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, orgId) }),
      ctx.db.query.leads.findMany({ where: (l, { eq: eqc }) => eqc(l.orgId, orgId), orderBy: (l, { desc: descc }) => [descc(l.updatedAt)] }),
      ctx.db.query.listings.findMany({ columns: { id: true, projectName: true }, where: (l, { eq: eqc }) => eqc(l.orgId, orgId) }),
      ctx.db.query.siteVisits.findMany({
        columns: { leadId: true, scheduledAt: true },
        where: (v, { and: andc, eq: eqc, gte, inArray }) => andc(eqc(v.orgId, orgId), inArray(v.status, ["SCHEDULED", "CONFIRMED"]), gte(v.scheduledAt, new Date())),
        // Latest first, so each lead ends up with its soonest visit in the map below.
        orderBy: (v, { desc: descc }) => [descc(v.scheduledAt)]
      })
    ]);
    const projectNames = new Map(listings.map((l) => [l.id, l.projectName]));
    const nextVisits = new Map(visits.map((v) => [v.leadId, v.scheduledAt]));
    await reply.send({
      leads: leads.map((lead) => ({
        ...lead,
        projectName: (lead.listingId && projectNames.get(lead.listingId)) || null,
        visitAt: nextVisits.get(lead.id) ?? null,
        nextFollowUp: org ? nextFollowUp(org, lead) : null
      }))
    });
  });

  const NewLeadSchema = z.object({
    name: z.string().min(1).optional(),
    phone: z.string().min(1),
    email: z.string().email().optional(),
    listingId: z.string().uuid().nullish()
  });
  app.post("/api/orgs/:orgId/leads", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = NewLeadSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const result = await ingestLead(ctx.db, ctx.queues, buildManualIngestInput({ orgId, ...parsed.data }, randomUUID()));
    if (result.outcome === "INVALID_PHONE") {
      await reply.code(400).send({ error: "Invalid phone number", reason: result.reason });
      return;
    }
    await reply.send(result);
  });

  app.get("/api/orgs/:orgId/leads/:leadId", async (req, reply) => {
    const { orgId, leadId } = req.params as { orgId: string; leadId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;

    const lead = await ctx.db.query.leads.findFirst({ where: (l, { and, eq: eqc }) => and(eqc(l.id, leadId), eqc(l.orgId, orgId)) });
    if (!lead) {
      await reply.code(404).send({ error: "Lead not found" });
      return;
    }
    const [org, events, calls, visits, whatsappMessages] = await Promise.all([
      ctx.db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, orgId) }),
      ctx.db.select().from(schema.leadEvents).where(eq(schema.leadEvents.leadId, leadId)).orderBy(desc(schema.leadEvents.createdAt)),
      ctx.db.select().from(schema.calls).where(eq(schema.calls.leadId, leadId)).orderBy(desc(schema.calls.createdAt)),
      ctx.db.select().from(schema.siteVisits).where(eq(schema.siteVisits.leadId, leadId)).orderBy(desc(schema.siteVisits.scheduledAt)),
      ctx.db
        .select({
          id: schema.whatsappMessages.id,
          kind: schema.whatsappMessages.kind,
          status: schema.whatsappMessages.status,
          template: schema.whatsappMessages.template,
          createdAt: schema.whatsappMessages.createdAt,
          projectName: schema.listings.projectName
        })
        .from(schema.whatsappMessages)
        .leftJoin(schema.listings, eq(schema.whatsappMessages.listingId, schema.listings.id))
        .where(eq(schema.whatsappMessages.leadId, leadId))
        .orderBy(desc(schema.whatsappMessages.createdAt))
    ]);

    await reply.send({ lead, nextFollowUp: org ? nextFollowUp(org, lead) : null, events, calls: calls.map(({ chargePaise: _charge, ...call }) => call), visits, whatsappMessages });
  });

  const DndSchema = z.object({ reason: z.string().optional() });
  app.post("/api/orgs/:orgId/leads/:leadId/dnd", async (req, reply) => {
    const { orgId, leadId } = req.params as { orgId: string; leadId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = DndSchema.safeParse(req.body ?? {});
    const lead = await ctx.db.query.leads.findFirst({ where: (l, { and, eq: eqc }) => and(eqc(l.id, leadId), eqc(l.orgId, orgId)) });
    if (!lead) {
      await reply.code(404).send({ error: "Lead not found" });
      return;
    }
    await insertIfNew(ctx.db, schema.dndNumbers, { orgId, phone: lead.phone, reason: parsed.success ? (parsed.data.reason ?? "Marked by broker") : "Marked by broker" });
    await ctx.db.update(schema.leads).set({ status: "DO_NOT_CALL", ...FOLLOW_UP_CLEARED, updatedAt: new Date() }).where(eq(schema.leads.id, leadId));
    await reply.send({ ok: true });
  });

  app.post("/api/orgs/:orgId/leads/:leadId/stop-follow-ups", async (req, reply) => {
    const { orgId, leadId } = req.params as { orgId: string; leadId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    // The plan itself is kept, so a later call doesn't start it again.
    await ctx.db
      .update(schema.leads)
      .set({ followUpAt: null, followUpStep: FOLLOW_UPS_DONE, updatedAt: new Date() })
      .where(and(eq(schema.leads.id, leadId), eq(schema.leads.orgId, orgId)));
    await reply.send({ ok: true });
  });

  app.post("/api/orgs/:orgId/leads/:leadId/redial", async (req, reply) => {
    const { orgId, leadId } = req.params as { orgId: string; leadId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const lead = await ctx.db.query.leads.findFirst({ where: (l, { and, eq: eqc }) => and(eqc(l.id, leadId), eqc(l.orgId, orgId)) });
    if (!lead) {
      await reply.code(404).send({ error: "Lead not found" });
      return;
    }
    await ctx.db.update(schema.leads).set({ status: "QUEUED", updatedAt: new Date() }).where(eq(schema.leads.id, leadId));
    await ctx.queues.dial.add({ leadId, orgId }, { jobId: `dial_manual_redial_${leadId}_${Date.now()}` });
    await reply.send({ ok: true });
  });

  const SendTestMessageSchema = z.object({ toPhone: z.string().min(1).optional() });
  app.post("/api/orgs/:orgId/leads/:leadId/whatsapp/test", async (req, reply) => {
    const { orgId, leadId } = req.params as { orgId: string; leadId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = SendTestMessageSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    const lead = await ctx.db.query.leads.findFirst({ where: (l, { and, eq: eqc }) => and(eqc(l.id, leadId), eqc(l.orgId, orgId)) });
    if (!lead) {
      await reply.code(404).send({ error: "Lead not found" });
      return;
    }
    const result = await sendTestWhatsAppMessage(ctx.db, ctx.providers.whatsapp, env, orgId, lead, parsed.data.toPhone);
    if (!result.ok) {
      await reply.code(422).send({ error: result.reason, detail: result.error });
      return;
    }
    await reply.send({ ok: true });
  });

  const VisitUpdateSchema = z.object({ status: z.enum(["SCHEDULED", "CONFIRMED", "COMPLETED", "NO_SHOW", "CANCELLED"]) });
  app.patch("/api/orgs/:orgId/visits/:visitId", async (req, reply) => {
    const { orgId, visitId } = req.params as { orgId: string; visitId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = VisitUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    const updated = await updateRows(ctx.db, schema.siteVisits, { status: parsed.data.status, updatedAt: new Date() }, and(eq(schema.siteVisits.id, visitId), eq(schema.siteVisits.orgId, orgId)));
    if (updated.length === 0) return reply.code(404).send({ error: "Visit not found" });
    await reply.send({ ok: true });
  });

  app.get("/api/orgs/:orgId/visits", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const visits = await ctx.db
      .select({
        id: schema.siteVisits.id,
        leadId: schema.siteVisits.leadId,
        listingId: schema.siteVisits.listingId,
        scheduledAt: schema.siteVisits.scheduledAt,
        status: schema.siteVisits.status,
        name: schema.leads.name,
        phone: schema.leads.phone,
        leadStatus: schema.leads.status,
        projectName: schema.listings.projectName,
        locality: schema.listings.locality
      })
      .from(schema.siteVisits)
      .innerJoin(schema.leads, eq(schema.siteVisits.leadId, schema.leads.id))
      .innerJoin(schema.listings, eq(schema.siteVisits.listingId, schema.listings.id))
      .where(eq(schema.siteVisits.orgId, orgId))
      .orderBy(asc(schema.siteVisits.scheduledAt), asc(schema.siteVisits.createdAt), asc(schema.siteVisits.id));
    await reply.send({ visits });
  });
}
