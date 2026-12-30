import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AGENT_SITE_CONSENT_TEXT,
  buildMicrositeIngestInput,
  getListingVideo,
  getListingVideoFile,
  hasBalanceForCall,
  ingestLead,
  linkVisitorToLead,
  listingPhotoKey,
  MICROSITE_CONSENT_TEXT,
  parsePersonalLink,
  recordListingView,
  recordViewAction,
  resolveViewSource,
  VIEW_ACTIONS
} from "@pt/app";
import { formatHHMMSpoken, isWithinIstWindow } from "@pt/core";
import type { Organization } from "@pt/db";
import { fetchBytes } from "@pt/integrations";
import type { AppContext } from "../context.ts";
import { env } from "../env.ts";
import { sendVideo } from "../site/send-video.ts";
import { renderAgentSite, renderListingPage, renderMessagePage, type SiteOrg } from "../site/render.ts";

const optionalText = z.string().max(200).optional();

const CallRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(1).max(20),
    email: z.string().email().optional(),
    listingId: z.string().uuid().optional(),
    orgSlug: z.string().max(200).optional(),
    consentGiven: z.literal(true),
    utmSource: optionalText,
    utmMedium: optionalText,
    utmCampaign: optionalText
  })
  .refine((v) => v.listingId || v.orgSlug, "listingId or orgSlug is required");

const ViewSchema = z.object({ listingId: z.string().uuid(), utmSource: optionalText, referrer: z.string().max(2000).optional(), r: z.string().uuid().optional().catch(undefined) });

const VISITOR_COOKIE = "pt_visitor";
const baseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, "");

function visitorIdFrom(req: FastifyRequest): string | null {
  const id = new RegExp(`(?:^|;\\s*)${VISITOR_COOKIE}=([0-9a-f-]{36})(?:;|$)`).exec(req.headers.cookie ?? "")?.[1];
  return id && z.string().uuid().safeParse(id).success ? id : null;
}

export async function micrositeRoutes(app: FastifyInstance, ctx: AppContext) {
  async function siteFor(org: Organization): Promise<SiteOrg> {
    const account = await ctx.db.query.whatsappAccounts.findFirst({ columns: { displayPhone: true }, where: (a, { eq }) => eq(a.orgId, org.id) });
    const digits = (account?.displayPhone ?? org.agentPhone ?? "").replace(/\D/g, "");
    // A bare 10-digit Indian mobile needs its country code for wa.me.
    return { org, baseUrl, whatsappNumber: digits.length === 10 ? `91${digits}` : digits || null };
  }

  const availableListings = (orgId: string, limit?: number) =>
    ctx.db.query.listings.findMany({
      where: (l, { and, eq, isNull }) => and(eq(l.orgId, orgId), eq(l.active, true), isNull(l.soldAt)),
      orderBy: (l, { desc }) => [desc(l.createdAt)],
      limit
    });

  const notFound = (reply: FastifyReply) => reply.code(404).type("text/html").send(renderMessagePage("Not found", "This property isn't listed any more."));

  // --- The agent's own site: everything they have available ---
  app.get("/s/:orgSlug", async (req, reply) => {
    const { orgSlug } = req.params as { orgSlug: string };
    const org = await ctx.db.query.organizations.findFirst({ where: (o, { eq }) => eq(o.slug, orgSlug) });
    if (!org) return notFound(reply);
    const [site, listings] = await Promise.all([siteFor(org), availableListings(org.id)]);
    return reply.type("text/html").send(renderAgentSite(site, listings));
  });

  // --- One property. Sold ones stay reachable, because their links are already out there ---
  app.get("/t/:slug", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    // The WhatsApp template's button can only fill in the end of the path, so it carries the lead there.
    const personal = parsePersonalLink(slug);
    if (personal) return reply.header("cache-control", "no-store").redirect(`/t/${personal.slug}?r=${personal.leadId}`);
    const preview = (req.query as { preview?: string }).preview === "1";
    const listing = await ctx.db.query.listings.findFirst({ where: (l, { eq }) => eq(l.slug, slug) });
    if (!listing || (!listing.active && !listing.soldAt)) return notFound(reply);
    const org = await ctx.db.query.organizations.findFirst({ where: (o, { eq }) => eq(o.id, listing.orgId) });
    if (!org) return notFound(reply);
    const [site, available, video] = await Promise.all([
      siteFor(org),
      availableListings(org.id, 4),
      // A sold home's video still advertises its price, so it goes when the price does.
      listing.soldAt ? null : getListingVideo(ctx.db, listing.id)
    ]);
    return reply.type("text/html").send(renderListingPage(site, listing, available.filter((l) => l.id !== listing.id).slice(0, 3), { preview, video }));
  });

  // Many per page and cached for good (the key changes with the photo), so not rate limited.
  app.get("/api/public/listing-photos/:listingId/:key", { config: { rateLimit: false } }, async (req, reply) => {
    const { listingId, key } = req.params as { listingId: string; key: string };
    if (!z.string().uuid().safeParse(listingId).success) return reply.code(404).send();
    const listing = await ctx.db.query.listings.findFirst({ columns: { photoUrls: true }, where: (l, { eq }) => eq(l.id, listingId) });
    const url = listing?.photoUrls.find((u) => u.startsWith("data:image/") && listingPhotoKey(u) === key);
    if (!url) return reply.code(404).send();
    return reply
      .type(url.slice(5, url.indexOf(";")))
      .header("cache-control", "public, max-age=31536000, immutable")
      .header("x-content-type-options", "nosniff")
      .send(await fetchBytes(url));
  });

  app.get("/api/public/logos/:orgId/:key", { config: { rateLimit: false } }, async (req, reply) => {
    const { orgId, key } = req.params as { orgId: string; key: string };
    if (!z.string().uuid().safeParse(orgId).success) return reply.code(404).send();
    const org = await ctx.db.query.organizations.findFirst({ columns: { logoUrl: true }, where: (o, { eq }) => eq(o.id, orgId) });
    const url = org?.logoUrl;
    if (!url?.startsWith("data:image/") || listingPhotoKey(url) !== key) return reply.code(404).send();
    return reply
      .type("image/png")
      .header("cache-control", "public, max-age=31536000, immutable")
      .header("x-content-type-options", "nosniff")
      .send(await fetchBytes(url));
  });

  app.get("/api/public/listing-videos/:assetId", { config: { rateLimit: false } }, async (req, reply) => {
    const { assetId } = req.params as { assetId: string };
    const url = z.string().uuid().safeParse(assetId).success ? await getListingVideoFile(ctx.db, assetId) : null;
    if (!url) return reply.code(404).send();
    return sendVideo(reply, await fetchBytes(url), req.headers.range);
  });

  // --- Visit counting ---
  const viewLimit = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } };
  app.post("/public/views", viewLimit, async (req, reply) => {
    const parsed = ViewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid payload" });
    const { listingId, utmSource, referrer, r } = parsed.data;
    const visitorId = visitorIdFrom(req) ?? randomUUID();
    const view = await recordListingView(ctx.db, { listingId, visitorId, linkLeadId: r, source: r ? "WHATSAPP" : resolveViewSource(utmSource, referrer) });
    if (!view) return reply.code(404).send({ error: "Not found" });
    reply.header("set-cookie", `${VISITOR_COOKIE}=${visitorId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * 24 * 60 * 60}${baseUrl.startsWith("https:") ? "; Secure" : ""}`);
    return reply.send(view);
  });

  app.post("/public/views/:viewId/actions", viewLimit, async (req, reply) => {
    const viewId = z.string().uuid().safeParse((req.params as { viewId: string }).viewId);
    const parsed = z.object({ action: z.enum(VIEW_ACTIONS) }).safeParse(req.body);
    const visitorId = visitorIdFrom(req);
    if (!viewId.success || !parsed.success || !visitorId) return reply.code(400).send({ error: "Invalid payload" });
    await recordViewAction(ctx.db, viewId.data, visitorId, parsed.data.action);
    return reply.send({ ok: true });
  });

  // --- "Get a call": creates the lead, which queues the voice agent to ring them ---
  app.post("/public/leads", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const wantsHtml = !String(req.headers["content-type"] ?? "").includes("json");
    const respond = (code: number, title: string, message: string, extra: Record<string, unknown> = {}) =>
      wantsHtml
        ? reply.code(code).type("text/html").send(renderMessagePage(title, message))
        : reply.code(code).send({ ok: code < 400, message, ...extra });

    const parsed = CallRequestSchema.safeParse(normalizeFormBody(req.body));
    if (!parsed.success) return respond(400, "Check your details", "Please fill in your name and mobile number, and tick the box.");
    const input = parsed.data;

    // The org always comes from the listing or the site, never from the form itself.
    const listing = input.listingId ? await ctx.db.query.listings.findFirst({ where: (l, { eq }) => eq(l.id, input.listingId!) }) : null;
    const org = listing
      ? await ctx.db.query.organizations.findFirst({ where: (o, { eq }) => eq(o.id, listing.orgId) })
      : input.orgSlug
        ? await ctx.db.query.organizations.findFirst({ where: (o, { eq }) => eq(o.slug, input.orgSlug!) })
        : null;
    if (!org || (listing && !listing.active && !listing.soldAt)) return respond(404, "Not found", "This property isn't listed any more.");

    const result = await ingestLead(
      ctx.db,
      ctx.queues,
      buildMicrositeIngestInput(
        {
          ...input,
          orgId: org.id,
          // With no property attached the voice agent asks what they want, rather than pitching a sold one.
          listingId: listing && !listing.soldAt ? listing.id : null,
          consentText: listing && !listing.soldAt ? MICROSITE_CONSENT_TEXT : AGENT_SITE_CONSENT_TEXT
        },
        randomUUID()
      )
    );
    if (result.outcome === "INVALID_PHONE") return respond(400, "Check your number", "That doesn't look like an Indian mobile number. Please check it.");

    const visitorId = visitorIdFrom(req);
    if (visitorId && result.outcome === "INGESTED") await linkVisitorToLead(ctx.db, org.id, visitorId, result.leadId);

    if (result.outcome !== "INGESTED" || !result.dialed) return respond(200, "Thank you", `Thank you. ${org.name} has your request.`, { call: "NONE" });
    // With an empty wallet the call waits for a top-up, so don't promise one now.
    if (!(await hasBalanceForCall(ctx.db, org))) return respond(200, "Thank you", `Thank you. ${org.name} has your request and will call you.`, { call: "LATER" });
    return isWithinIstWindow(new Date(), org.callingWindowStart, org.callingWindowEnd)
      ? respond(200, "We'll call you now", `Thank you. ${org.name}'s assistant will call you in a moment, so keep your phone close.`, { call: "NOW" })
      : respond(200, "Thank you", `Thank you. ${org.name}'s assistant will call you after ${formatHHMMSpoken(org.callingWindowStart)}.`, { call: "LATER" });
  });
}

/** Plain HTML forms send everything as text, with blanks for skipped fields. */
function normalizeFormBody(body: unknown): unknown {
  if (!body || typeof body !== "object") return body;
  const record = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== ""));
  if ("consentGiven" in record) record.consentGiven = record.consentGiven === "true" || record.consentGiven === true;
  return record;
}
