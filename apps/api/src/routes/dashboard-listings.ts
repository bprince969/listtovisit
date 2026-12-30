import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Listing, insertRows, updateRows } from "@pt/db";
import {
  FreeLimitError,
  assertWithinFreeLimit,
  addListingPhoto,
  changeListingPhoto,
  createPostFromListing,
  startMakingPost,
  getListingCounts,
  getListingInsights,
  getTemplate,
  listingPhotoKey,
  listingPhotoSrc,
  setListingSold
} from "@pt/app";
import { env } from "../env.ts";
import { requireOrgRole } from "../plugins/require-org-role.ts";
import type { AppContext } from "../context.ts";

const ListingFields = z.object({
  projectName: z.string().trim().min(1),
  city: z.string().trim().min(1),
  locality: z.string().trim().min(1),
  configurations: z.array(z.string()).default([]),
  priceMinPaise: z.number().int().positive(),
  priceMaxPaise: z.number().int().positive(),
  carpetAreaMinSqft: z.number().int().positive().nullish(),
  carpetAreaMaxSqft: z.number().int().positive().nullish(),
  reraNumber: z.string().nullish(),
  lat: z.number().nullish(),
  lng: z.number().nullish(),
  address: z.string().trim().min(1),
  brochureUrl: z.string().url().nullish(),
  tourUrl: z.string().url().nullish(),
  photoUrls: z.array(z.string().url()).default([]),
  highlights: z.array(z.string()).default([]),
  active: z.boolean().default(true)
});
const pricesInOrder = (v: { priceMinPaise?: number; priceMaxPaise?: number }) =>
  v.priceMinPaise === undefined || v.priceMaxPaise === undefined || v.priceMinPaise <= v.priceMaxPaise;
const PRICE_ORDER = "The highest price is lower than the lowest price";
const CreateSchema = ListingFields.refine(pricesInOrder, PRICE_ORDER);
// Photos have their own routes, and "sold" its own field, so an edit can't half-change either.
const UpdateSchema = ListingFields.omit({ photoUrls: true }).partial().extend({ sold: z.boolean().optional() }).refine(pricesInOrder, PRICE_ORDER);

function slugify(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}-${randomUUID().slice(0, 6)}`;
}

const baseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, "");

function toResponse(listing: Listing) {
  return {
    ...listing,
    photoUrls: listing.photoUrls.map((u) => listingPhotoSrc(listing.id, u)),
    photoKeys: listing.photoUrls.map(listingPhotoKey),
    publicUrl: `${baseUrl}/t/${listing.slug}`
  };
}

const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export async function dashboardListingRoutes(app: FastifyInstance, ctx: AppContext) {
  type Params = { orgId: string; listingId: string; key: string };
  const isId = (id: string) => z.string().uuid().safeParse(id).success;
  const find = (orgId: string, listingId: string) =>
    isId(listingId) ? ctx.db.query.listings.findFirst({ where: (l, { and: andc, eq: eqc }) => andc(eqc(l.id, listingId), eqc(l.orgId, orgId)) }) : undefined;

  app.get("/api/orgs/:orgId/listings", async (req, reply) => {
    const { orgId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const [listings, counts, org] = await Promise.all([
      ctx.db.query.listings.findMany({ where: (l, { eq: eqc }) => eqc(l.orgId, orgId), orderBy: (l, { desc }) => [desc(l.createdAt)] }),
      getListingCounts(ctx.db, orgId),
      ctx.db.query.organizations.findFirst({ columns: { slug: true }, where: (o, { eq: eqc }) => eqc(o.id, orgId) })
    ]);
    return reply.send({
      siteUrl: `${baseUrl}/s/${org?.slug ?? ""}`,
      listings: listings.map((l) => ({ ...toResponse(l), ...(counts.get(l.id) ?? { visitors: 0, enquiries: 0 }) }))
    });
  });

  app.get("/api/orgs/:orgId/listings/:listingId", async (req, reply) => {
    const { orgId, listingId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const listing = await find(orgId, listingId);
    if (!listing) return reply.code(404).send({ error: "Property not found" });
    return reply.send({ listing: toResponse(listing) });
  });

  app.get("/api/orgs/:orgId/listings/:listingId/insights", async (req, reply) => {
    const { orgId, listingId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    if (!(await find(orgId, listingId))) return reply.code(404).send({ error: "Property not found" });
    return reply.send(await getListingInsights(ctx.db, orgId, listingId));
  });

  app.post("/api/orgs/:orgId/listings", async (req, reply) => {
    const { orgId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = CreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid payload", issues: parsed.error.issues });
    try {
      await assertWithinFreeLimit(ctx.db, orgId, "listings");
    } catch (err) {
      if (err instanceof FreeLimitError) return reply.code(402).send({ error: err.message });
      throw err;
    }
    const [listing] = await insertRows(ctx.db, schema.listings, { orgId, slug: slugify(parsed.data.projectName), ...parsed.data });
    return reply.send({ listing: toResponse(listing!) });
  });

  app.patch("/api/orgs/:orgId/listings/:listingId", async (req, reply) => {
    const { orgId, listingId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = UpdateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid payload", issues: parsed.error.issues });
    if (!isId(listingId)) return reply.code(404).send({ error: "Property not found" });

    const { sold, ...fields } = parsed.data;
    let listing: Listing | null | undefined;
    if (Object.keys(fields).length > 0) {
      [listing] = await updateRows(ctx.db, schema.listings, { ...fields, updatedAt: new Date() }, and(eq(schema.listings.id, listingId), eq(schema.listings.orgId, orgId)));
    } else {
      listing = await find(orgId, listingId);
    }
    if (listing && sold !== undefined) listing = await setListingSold(ctx.db, orgId, listingId, sold);
    if (!listing) return reply.code(404).send({ error: "Property not found" });
    return reply.send({ ok: true, listing: toResponse(listing) });
  });

  // --- Photos (multipart, one file per request) ---
  app.post("/api/orgs/:orgId/listings/:listingId/photos", async (req, reply) => {
    const { orgId, listingId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    if (!isId(listingId)) return reply.code(404).send({ error: "Property not found" });
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "No file uploaded" });
    const body = await file.toBuffer();
    try {
      return await reply.send({ listing: toResponse(await addListingPhoto(ctx.db, ctx.providers.storage, orgId, listingId, body)) });
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err, "Could not upload photo") });
    }
  });

  app.delete("/api/orgs/:orgId/listings/:listingId/photos/:key", async (req, reply) => {
    const { orgId, listingId, key } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const listing = isId(listingId) ? await changeListingPhoto(ctx.db, orgId, listingId, key, "REMOVE") : null;
    return listing ? reply.send({ listing: toResponse(listing) }) : reply.code(404).send({ error: "Photo not found" });
  });

  app.post("/api/orgs/:orgId/listings/:listingId/photos/:key/cover", async (req, reply) => {
    const { orgId, listingId, key } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const listing = isId(listingId) ? await changeListingPhoto(ctx.db, orgId, listingId, key, "MAKE_COVER") : null;
    return listing ? reply.send({ listing: toResponse(listing) }) : reply.code(404).send({ error: "Photo not found" });
  });

  // --- Post-ready photos and video, made from the listing's own photos ---
  const PostSchema = z
    .object({ templateId: z.string(), generateImages: z.boolean(), generateVideo: z.boolean() })
    .refine((v) => v.generateImages || v.generateVideo, "Choose photos, video or both")
    .refine((v) => getTemplate(v.templateId), "Unknown style");
  app.post("/api/orgs/:orgId/listings/:listingId/posts", async (req, reply) => {
    const { orgId, listingId } = req.params as Params;
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = PostSchema.safeParse(req.body);
    if (!parsed.success || !isId(listingId)) return reply.code(400).send({ error: parsed.error?.issues[0]?.message ?? "Invalid payload" });
    try {
      if (parsed.data.generateVideo) await assertWithinFreeLimit(ctx.db, orgId, "videos");
      const post = await createPostFromListing(ctx.db, orgId, listingId, parsed.data);
      await startMakingPost(ctx.db, ctx.queues, post.id);
      return await reply.send({ post });
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err, "Could not make the files") });
    }
  });
}
