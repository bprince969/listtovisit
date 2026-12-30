import type { FastifyInstance, FastifyReply } from "fastify";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Post, upsertRow } from "@pt/db";
import { fetchBytes } from "@pt/integrations";
import {
  addOwnMedia,
  assertWithinFreeLimit,
  FreeLimitError,
  connectYoutubeAccount,
  createPost,
  generatePortalExport,
  isOwnMediaPost,
  MAX_OWN_FILE_BYTES,
  MAX_SOURCE_PHOTOS,
  MIN_SOURCE_PHOTOS,
  OWN_MEDIA_TEMPLATE,
  OwnMediaError,
  POST_TEMPLATES,
  removeOwnMedia,
  removePostPhoto,
  startMakingPost,
  startPublishingPost,
  updatePostChannels,
  updatePostCustomization,
  updatePostGenerationFlags,
  uploadPostPhoto
} from "@pt/app";
import { encryptSecret } from "@pt/core";
import { env } from "../env.ts";
import { sendVideo } from "../site/send-video.ts";
import { requireOrgRole } from "../plugins/require-org-role.ts";
import type { AppContext } from "../context.ts";

const isId = (value: string) => z.string().uuid().safeParse(value).success;
const fileUrl = (orgId: string, postId: string, assetId: string) => `/api/orgs/${orgId}/posts/${postId}/files/${assetId}`;
/** Null for a file kept in the database, which needs fileUrl. */
const storedUrl = sql<string | null>`case when ${schema.postAssets.url} like 'data:%' then null else ${schema.postAssets.url} end`;

export async function dashboardPostRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Answers 404 unless the post belongs to this agency. Being a member of one agency says nothing about another's posts. */
  async function requirePost(reply: FastifyReply, orgId: string, postId: string): Promise<Post | null> {
    const post = isId(postId) ? await ctx.db.query.posts.findFirst({ where: (p, { and: andc, eq: eqc }) => andc(eqc(p.id, postId), eqc(p.orgId, orgId)) }) : null;
    if (!post) await reply.code(404).send({ error: "Post not found" });
    return post ?? null;
  }

  // --- Template catalog (fixed, versioned — not org-scoped) ---
  app.get("/api/post-templates", async (_req, reply) => {
    await reply.send({ templates: POST_TEMPLATES });
  });

  // --- Posts ---
  app.get("/api/orgs/:orgId/posts", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const { posts, postAssets, postChannels, listings } = schema;
    const [rows, channels, covers] = await Promise.all([
      ctx.db.select({ post: posts, projectName: listings.projectName }).from(posts).innerJoin(listings, eq(posts.listingId, listings.id)).where(eq(posts.orgId, orgId)).orderBy(desc(posts.createdAt)),
      ctx.db
        .select({ postId: postChannels.postId, channel: postChannels.channel, enabled: postChannels.enabled, status: postChannels.status, publishedAt: postChannels.publishedAt })
        .from(postChannels)
        .innerJoin(posts, eq(postChannels.postId, posts.id))
        .where(eq(posts.orgId, orgId))
        .orderBy(asc(postChannels.channel)),
      // Best picture first for each post: its first finished photo, the first one uploaded, or else its video.
      ctx.db
        .select({ postId: postAssets.postId, id: postAssets.id, kind: postAssets.kind, url: storedUrl })
        .from(postAssets)
        .innerJoin(posts, eq(postAssets.postId, posts.id))
        .where(eq(posts.orgId, orgId))
        .orderBy(postAssets.postId, desc(eq(postAssets.kind, "PROCESSED_IMAGE")), asc(eq(postAssets.kind, "VIDEO")), desc(eq(postAssets.aspectRatio, "4x5")), asc(postAssets.sortOrder), asc(postAssets.createdAt))
    ]);
    await reply.send({
      posts: rows.map(({ post, projectName }) => {
        const cover = covers.find((a) => a.postId === post.id);
        return {
          ...post,
          ownMedia: isOwnMediaPost(post),
          projectName,
          coverUrl: cover ? (cover.url ?? fileUrl(orgId, post.id, cover.id)) : null,
          coverIsVideo: cover?.kind === "VIDEO",
          channels: channels.filter((c) => c.postId === post.id).map(({ postId: _postId, ...channel }) => channel)
        };
      })
    });
  });

  // Demo storage keeps files inside the database. Sending them within the JSON made each response
  // many megabytes, so they are fetched one at a time instead.
  app.get("/api/orgs/:orgId/posts/:postId/files/:assetId", { config: { rateLimit: false } }, async (req, reply) => {
    const { orgId, postId, assetId } = req.params as { orgId: string; postId: string; assetId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    if (!(await requirePost(reply, orgId, postId))) return;
    const asset = isId(assetId) ? await ctx.db.query.postAssets.findFirst({ where: (a, { and: andc, eq: eqc }) => andc(eqc(a.id, assetId), eqc(a.postId, postId)) }) : null;
    const type = asset && /^data:(image\/(?:jpeg|png|webp)|video\/(?:mp4|quicktime));/.exec(asset.url)?.[1];
    if (!asset || !type) return reply.code(404).send({ error: "File not found" });
    const file = await fetchBytes(asset.url);
    if (type.startsWith("video/")) return sendVideo(reply, file, req.headers.range, "private", type);
    return reply.type(type).header("cache-control", "private, max-age=31536000, immutable").header("x-content-type-options", "nosniff").send(file);
  });

  const CreatePostSchema = z
    .object({ listingId: z.string().uuid(), templateId: z.string().min(1).optional(), ownMedia: z.boolean().default(false) })
    .refine((v) => v.ownMedia || v.templateId, "Choose a style");
  app.post("/api/orgs/:orgId/posts", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = CreatePostSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    try {
      const post = await createPost(ctx.db, orgId, parsed.data.listingId, parsed.data.ownMedia ? OWN_MEDIA_TEMPLATE : parsed.data.templateId!);
      await reply.send({ post });
    } catch (err) {
      await reply.code(400).send({ error: err instanceof Error ? err.message : "Could not create post" });
    }
  });

  app.get("/api/orgs/:orgId/posts/:postId", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const post = await requirePost(reply, orgId, postId);
    if (!post) return;
    const [customization, assets, channels, portalExports] = await Promise.all([
      ctx.db.query.postCustomizations.findFirst({ where: (c, { eq: eqc }) => eqc(c.postId, postId) }),
      ctx.db
        .select({ id: schema.postAssets.id, kind: schema.postAssets.kind, aspectRatio: schema.postAssets.aspectRatio, sortOrder: schema.postAssets.sortOrder, url: storedUrl })
        .from(schema.postAssets)
        .where(eq(schema.postAssets.postId, postId))
        .orderBy(asc(schema.postAssets.sortOrder), asc(schema.postAssets.createdAt)),
      ctx.db.query.postChannels.findMany({ where: (c, { eq: eqc }) => eqc(c.postId, postId), orderBy: (r, { asc: up }) => [up(r.channel)] }),
      ctx.db.query.postPortalExports.findMany({ where: (pe, { eq: eqc }) => eqc(pe.postId, postId), orderBy: (r, { asc: up }) => [up(r.createdAt)] })
    ]);
    await reply.send({ post: { ...post, ownMedia: isOwnMediaPost(post) }, customization, assets: assets.map((a) => ({ ...a, url: a.url ?? fileUrl(orgId, postId, a.id) })), channels, portalExports });
  });

  // --- Finished photos and video the agency made itself (multipart, one file per request) ---
  app.post("/api/orgs/:orgId/posts/:postId/media", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    if (!(await requirePost(reply, orgId, postId))) return;
    const file = await req.file({ limits: { fileSize: MAX_OWN_FILE_BYTES } });
    if (!file) return reply.code(400).send({ error: "No file uploaded" });
    try {
      return await reply.send({ asset: await addOwnMedia(ctx.db, ctx.providers.storage, orgId, postId, await file.toBuffer()) });
    } catch (err) {
      if (err instanceof OwnMediaError) return reply.code(400).send({ error: err.message });
      if ((err as { statusCode?: number }).statusCode === 413) return reply.code(413).send({ error: `That file is too big. Use one under ${MAX_OWN_FILE_BYTES / 1024 / 1024} MB.` });
      throw err;
    }
  });

  app.delete("/api/orgs/:orgId/posts/:postId/media/:assetId", async (req, reply) => {
    const { orgId, postId, assetId } = req.params as { orgId: string; postId: string; assetId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    if (!(await requirePost(reply, orgId, postId))) return;
    if (!isId(assetId)) return reply.code(404).send({ error: "File not found" });
    try {
      await removeOwnMedia(ctx.db, orgId, postId, assetId);
    } catch (err) {
      if (err instanceof OwnMediaError) return reply.code(400).send({ error: err.message });
      throw err;
    }
    return reply.send({ ok: true });
  });

  // --- Source photo uploads (multipart, one file per request) ---
  app.post("/api/orgs/:orgId/posts/:postId/photos", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const file = await req.file();
    if (!file) {
      await reply.code(400).send({ error: "No file uploaded" });
      return;
    }
    try {
      const body = await file.toBuffer();
      const asset = await uploadPostPhoto(ctx.db, ctx.providers.storage, orgId, postId, body, file.mimetype);
      await reply.send({ asset });
    } catch (err) {
      await reply.code(400).send({ error: err instanceof Error ? err.message : "Could not upload photo" });
    }
  });

  app.delete("/api/orgs/:orgId/posts/:postId/photos/:assetId", async (req, reply) => {
    const { orgId, postId, assetId } = req.params as { orgId: string; postId: string; assetId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    await removePostPhoto(ctx.db, orgId, postId, assetId);
    await reply.send({ ok: true });
  });

  // --- Customization (on-image text, details, branding override, slide order, music) ---
  const CustomizeSchema = z.object({
    textOverrides: z.record(z.string()).optional(),
    detailFields: z.array(z.string()).optional(),
    hiddenLayers: z.array(z.string()).optional(),
    brandingOverride: z
      .object({
        logoUrl: z.string().url().optional(),
        brandColor: z.string().optional(),
        agentDisplayName: z.string().optional(),
        agentPhone: z.string().optional()
      })
      .nullish(),
    slideOrder: z.array(z.string().uuid()).optional(),
    musicTrackId: z.string().uuid().nullish(),
    templateId: z.string().optional(),
    generateImages: z.boolean().optional(),
    generateVideo: z.boolean().optional()
  });
  app.patch("/api/orgs/:orgId/posts/:postId/customize", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const post = await requirePost(reply, orgId, postId);
    if (!post) return;
    if (isOwnMediaPost(post)) return reply.code(400).send({ error: "This post uses your own files, so it has no style to change." });
    const parsed = CustomizeSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const { templateId, generateImages, generateVideo, ...customizationPatch } = parsed.data;
    if (templateId !== undefined || generateImages !== undefined || generateVideo !== undefined) {
      await updatePostGenerationFlags(ctx.db, postId, { templateId, generateImages, generateVideo });
    }
    const customization = await updatePostCustomization(ctx.db, postId, customizationPatch);
    await reply.send({ customization });
  });

  // --- Channel toggles + caption edits ---
  const ChannelsSchema = z.object({
    channels: z.array(
      z.object({
        channel: z.enum(["INSTAGRAM", "FACEBOOK", "YOUTUBE"]),
        enabled: z.boolean().optional(),
        caption: z.string().optional(),
        title: z.string().optional()
      })
    )
  });
  app.patch("/api/orgs/:orgId/posts/:postId/channels", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    if (!(await requirePost(reply, orgId, postId))) return;
    const parsed = ChannelsSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    await updatePostChannels(ctx.db, postId, parsed.data.channels);
    await reply.send({ ok: true });
  });

  // --- Generate (images + optional video) ---
  app.post("/api/orgs/:orgId/posts/:postId/generate", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const post = await requirePost(reply, orgId, postId);
    if (!post) return;
    if (isOwnMediaPost(post)) return reply.code(400).send({ error: "This post uses your own files, so there is nothing to make." });
    if (post.generateVideo) {
      try {
        await assertWithinFreeLimit(ctx.db, orgId, "videos");
      } catch (err) {
        if (!(err instanceof FreeLimitError)) throw err;
        await reply.code(402).send({ error: err.message });
        return;
      }
    }
    const photoCount = await ctx.db.query.postAssets.findMany({
      where: (a, { and, eq: eqc }) => and(eqc(a.postId, postId), eqc(a.kind, "SOURCE_PHOTO"))
    });
    if (photoCount.length < MIN_SOURCE_PHOTOS || photoCount.length > MAX_SOURCE_PHOTOS) {
      await reply.code(400).send({ error: `Add ${MIN_SOURCE_PHOTOS} to ${MAX_SOURCE_PHOTOS} photos first. This post has ${photoCount.length}.` });
      return;
    }
    if (!(await startMakingPost(ctx.db, ctx.queues, postId))) {
      await reply.code(409).send({ error: "This post is already being made. Please wait for it to finish." });
      return;
    }
    await reply.send({ ok: true });
  });

  // --- Publish (one job per enabled channel) ---
  app.post("/api/orgs/:orgId/posts/:postId/publish", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    if (!(await requirePost(reply, orgId, postId))) return;
    const queued = await startPublishingPost(ctx.db, ctx.queues, postId);
    if (queued === 0) {
      await reply.code(409).send({ error: "This post is already published, or being published, everywhere you chose." });
      return;
    }
    await reply.send({ ok: true, queued });
  });

  // --- Portal (99acres / MagicBricks / Housing) copy-export — generated text, never auto-posted ---
  app.post("/api/orgs/:orgId/posts/:postId/portal-export", async (req, reply) => {
    const { orgId, postId } = req.params as { orgId: string; postId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    if (!(await requirePost(reply, orgId, postId))) return;
    const parsed = z.object({ portal: z.enum(["ACRES99", "MAGICBRICKS", "HOUSING"]) }).safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    try {
      const portalExport = await generatePortalExport(ctx.db, postId, parsed.data.portal);
      await reply.send({ portalExport });
    } catch (err) {
      await reply.code(400).send({ error: err instanceof Error ? err.message : "Could not generate portal export" });
    }
  });

  // --- Connected social accounts (Facebook Page / Instagram Business account) ---
  app.get("/api/orgs/:orgId/social-accounts", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "VIEWER"))) return;
    const accounts = await ctx.db.query.socialAccounts.findMany({ where: (a, { eq: eqc }) => eqc(a.orgId, orgId), orderBy: (a, { asc: up }) => [up(a.connectedAt)] });
    await reply.send({ accounts: accounts.map((a) => ({ id: a.id, provider: a.provider, externalAccountId: a.externalAccountId, displayName: a.displayName, connectedAt: a.connectedAt })) });
  });

  const SocialAccountSchema = z.object({
    provider: z.enum(["META_PAGE", "INSTAGRAM"]),
    externalAccountId: z.string().min(1),
    displayName: z.string().optional(),
    accessToken: z.string().min(1)
  });
  app.post("/api/orgs/:orgId/social-accounts", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = SocialAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    const encryptedAccessToken = encryptSecret(parsed.data.accessToken, env.TOKEN_ENCRYPTION_KEY);
    await upsertRow(ctx.db, schema.socialAccounts, { orgId, provider: parsed.data.provider, externalAccountId: parsed.data.externalAccountId, displayName: parsed.data.displayName, encryptedAccessToken }, { match: ["orgId", "provider"], set: { externalAccountId: parsed.data.externalAccountId, displayName: parsed.data.displayName, encryptedAccessToken } });
    await reply.send({ ok: true });
  });

  // --- YouTube: real OAuth code -> token exchange (needs a refresh_token, unlike the manual
  // paste above which works for META_PAGE/INSTAGRAM's long-lived Page tokens) ---
  const YoutubeConnectSchema = z.object({ code: z.string().min(1) });
  app.post("/api/orgs/:orgId/youtube/connect", async (req, reply) => {
    const { orgId } = req.params as { orgId: string };
    if (!(await requireOrgRole(req, reply, ctx, orgId, "ADMIN"))) return;
    const parsed = YoutubeConnectSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload" });
      return;
    }
    try {
      const result = await connectYoutubeAccount(ctx.db, ctx.providers.youtubeOAuth, env.TOKEN_ENCRYPTION_KEY, orgId, parsed.data.code);
      await reply.send(result);
    } catch (err) {
      await reply.code(400).send({ error: err instanceof Error ? err.message : "Could not connect YouTube" });
    }
  });

  // --- Music library (Meta Sound Collection tracks, seeded manually — see docs/verify.md) ---
  app.get("/api/music-tracks", async (req, reply) => {
    const tracks = await ctx.db.query.musicTracks.findMany({ orderBy: (r, { asc: up }) => [up(r.createdAt)] });
    await reply.send({ tracks });
  });
}
