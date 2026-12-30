import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { consumeMagicLink, createOrganizationForUser, createSessionToken, listMembershipsForUser, requestMagicLink } from "@pt/app";
import { env } from "../env.ts";
import { clearSessionCookie, getUserIdFromRequest, requireSession, setSessionCookie } from "../plugins/session.ts";
import type { AppContext } from "../context.ts";

const RequestLinkSchema = z.object({ email: z.string().email() });
const CreateOrgSchema = z.object({
  name: z.string().trim().min(2).max(80),
  agentDisplayName: z.string().trim().max(80).nullish(),
  agentPhone: z.string().trim().max(20).nullish()
});
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const RUNS_LOCALLY = ["localhost", "127.0.0.1"].includes(new URL(env.WEB_PUBLIC_BASE_URL).hostname);

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/auth/request-link", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const parsed = RequestLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid email" });
      return;
    }
    const { link } = await requestMagicLink(ctx.db, ctx.providers.mail, env.WEB_PUBLIC_BASE_URL, parsed.data.email);
    // DEMO_MODE: return the link directly so the dashboard is usable without a real mailbox. Only on
    // this machine: the API is also on the public tunnel, where it would sign anyone in as anyone.
    // Behind some hosts every visitor looks local, so a public dashboard address turns this off too.
    await reply.send({ ok: true, demoLink: env.DEMO_MODE && RUNS_LOCALLY && LOOPBACK.has(req.ip) ? link : undefined });
  });

  app.get("/api/auth/callback", async (req, reply) => {
    const { token } = req.query as { token?: string };
    if (!token) {
      await reply.code(400).send({ error: "Missing token" });
      return;
    }
    const result = await consumeMagicLink(ctx.db, token);
    if (!result.ok) {
      await reply.code(401).send({ error: result.reason });
      return;
    }

    // Someone new has no agency yet, and is asked to set up their own. Never put them in an existing one.
    const memberships = await listMembershipsForUser(ctx.db, result.userId);
    setSessionCookie(reply, createSessionToken(result.userId, env.TOKEN_ENCRYPTION_KEY));
    await reply.redirect(`${env.WEB_PUBLIC_BASE_URL}${memberships.length === 0 ? "/welcome" : "/"}`);
  });

  app.post("/api/orgs", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const userId = await requireSession(req, reply);
    if (!userId) return;
    const parsed = CreateOrgSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter your agency's name (2 to 80 characters)." });
    const result = await createOrganizationForUser(ctx.db, env, userId, parsed.data);
    if (!result.ok) {
      if (result.reason === "INVALID_PHONE") return reply.code(400).send({ error: "That doesn't look like an Indian mobile number." });
      if (result.reason === "ALREADY_IN_ORG") return reply.code(409).send({ error: "You already have an agency." });
      return reply.code(401).send({ error: "Not signed in" });
    }
    const { id, name, slug } = result.org;
    return reply.send({ org: { id, name, slug }, siteUrl: `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/s/${slug}` });
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    clearSessionCookie(reply);
    await reply.send({ ok: true });
  });

  app.get("/api/auth/me", async (req, reply) => {
    const userId = getUserIdFromRequest(req);
    if (!userId) {
      await reply.code(401).send({ error: "Not signed in" });
      return;
    }
    const user = await ctx.db.query.users.findFirst({ where: (u, { eq }) => eq(u.id, userId) });
    const memberships = await listMembershipsForUser(ctx.db, userId);
    const orgIds = memberships.map((m) => m.orgId);
    const orgs = orgIds.length
      ? await ctx.db.query.organizations.findMany({ where: (o, { inArray }) => inArray(o.id, orgIds) })
      : [];
    await reply.send({
      user: { id: user?.id, email: user?.email },
      memberships: memberships.map((m) => ({ orgId: m.orgId, role: m.role })),
      orgs: orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug }))
    });
  });
}
