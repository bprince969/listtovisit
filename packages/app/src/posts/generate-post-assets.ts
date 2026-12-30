import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { composeSlideImage, fetchBytes, type StorageProvider, type VideoComposeProvider } from "@pt/integrations";
import { getTemplate } from "./templates.ts";
import { resolveTemplateLayers } from "./resolve-template.ts";
import { MIN_SOURCE_PHOTOS, MAX_SOURCE_PHOTOS } from "./upload-post-photo.ts";

// Square (feed) and 4:5 (Instagram's taller feed/carousel ratio) stills, generated once per
// source photo and reused across whichever channels are enabled.
const IMAGE_ASPECTS = [
  { label: "1x1", width: 1080, height: 1080 },
  { label: "4x5", width: 1080, height: 1350 }
];
// 9:16 — Reels/Stories, the only video shape this build produces.
const VIDEO_DIMENSIONS = { width: 1080, height: 1920 };

async function resolveMusicFilePath(db: Database, musicTrackId: string | null | undefined): Promise<{ path?: string; cleanupDir?: string }> {
  if (!musicTrackId) return {};
  const track = await db.query.musicTracks.findFirst({ where: (m, { eq: eqc }) => eqc(m.id, musicTrackId) });
  if (!track) return {};
  const bytes = await fetchBytes(track.fileUrl);
  const dir = await mkdtemp(join(tmpdir(), "pt-music-"));
  const path = join(dir, "track.mp3");
  await writeFile(path, bytes);
  return { path, cleanupDir: dir };
}

/**
 * Renders both deliverables (image carousel stills + an optional slideshow video) from one
 * template + one set of uploaded photos, per the unified image/video design in docs/decisions.md.
 */
export async function generatePostAssets(
  db: Database,
  storage: StorageProvider,
  videoCompose: VideoComposeProvider,
  postId: string
): Promise<void> {
  const post = await db.query.posts.findFirst({ where: (p, { eq: eqc }) => eqc(p.id, postId) });
  if (!post) throw new Error("Post not found");

  await db.update(schema.posts).set({ status: "GENERATING", progress: 0, error: null, updatedAt: new Date() }).where(eq(schema.posts.id, postId));

  // Steps: one per (photo x image aspect), plus (photo slide-compose + 1 video render) if video
  // is on — just a progress indicator for the dashboard, not used for any control-flow decision.
  let completedSteps = 0;
  let totalSteps = 1;
  async function reportStep(): Promise<void> {
    completedSteps += 1;
    const progress = Math.min(99, Math.round((completedSteps / totalSteps) * 100));
    await db.update(schema.posts).set({ progress, updatedAt: new Date() }).where(eq(schema.posts.id, postId));
  }

  try {
    const [listing, org, customization, sourcePhotos] = await Promise.all([
      db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, post.listingId) }),
      db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, post.orgId) }),
      db.query.postCustomizations.findFirst({ where: (c, { eq: eqc }) => eqc(c.postId, postId) }),
      db.query.postAssets.findMany({
        where: (a, { and: andc, eq: eqc }) => andc(eqc(a.postId, postId), eqc(a.kind, "SOURCE_PHOTO")),
        orderBy: (a, { asc }) => [asc(a.sortOrder), asc(a.createdAt)]
      })
    ]);
    if (!listing || !org || !customization) throw new Error("Post is missing its listing/org/customization");
    if (sourcePhotos.length < MIN_SOURCE_PHOTOS || sourcePhotos.length > MAX_SOURCE_PHOTOS) {
      throw new Error(`A post needs ${MIN_SOURCE_PHOTOS}-${MAX_SOURCE_PHOTOS} source photos to generate (has ${sourcePhotos.length})`);
    }

    const template = getTemplate(post.templateId);
    if (!template) throw new Error(`Unknown template: ${post.templateId}`);

    const slideOrder = customization.data.slideOrder;
    const orderedPhotos =
      slideOrder.length > 0
        ? slideOrder.map((id) => sourcePhotos.find((p) => p.id === id)).filter((p): p is (typeof sourcePhotos)[number] => Boolean(p))
        : [];
    const photos = orderedPhotos.length > 0 ? orderedPhotos : sourcePhotos;

    const layers = resolveTemplateLayers(template, listing, org, customization.data);

    totalSteps =
      (post.generateImages ? IMAGE_ASPECTS.length * photos.length : 0) + (post.generateVideo ? photos.length + 1 : 0) || 1;

    // Re-running "Generate" after an edit replaces the previous output rather than piling up.
    await db.delete(schema.postAssets).where(and(eq(schema.postAssets.postId, postId), eq(schema.postAssets.kind, "PROCESSED_IMAGE")));
    await db.delete(schema.postAssets).where(and(eq(schema.postAssets.postId, postId), eq(schema.postAssets.kind, "VIDEO")));

    if (post.generateImages) {
      let sortOrder = 0;
      for (const aspect of IMAGE_ASPECTS) {
        for (const photo of photos) {
          const buffer = await composeSlideImage({ photoUrl: photo.url, width: aspect.width, height: aspect.height, layers });
          const { url } = await storage.putObject(`posts/${postId}/images/${aspect.label}/${randomUUID()}.jpg`, buffer, "image/jpeg");
          await db.insert(schema.postAssets).values({ postId, kind: "PROCESSED_IMAGE", url, aspectRatio: aspect.label, sortOrder: sortOrder++ });
          await reportStep();
        }
      }
    }

    if (post.generateVideo) {
      const { path: musicFilePath, cleanupDir } = await resolveMusicFilePath(db, customization.data.musicTrackId);
      try {
        const slideBuffers = await Promise.all(
          photos.map(async (photo) => {
            const buffer = await composeSlideImage({ photoUrl: photo.url, width: VIDEO_DIMENSIONS.width, height: VIDEO_DIMENSIONS.height, layers });
            await reportStep();
            return buffer;
          })
        );
        const videoBuffer = await videoCompose.composeSlideshow({
          slides: slideBuffers.map((imageBuffer) => ({ imageBuffer, durationSeconds: template.slideDurationSeconds })),
          width: VIDEO_DIMENSIONS.width,
          height: VIDEO_DIMENSIONS.height,
          musicFilePath
        });
        const { url } = await storage.putObject(`posts/${postId}/video/${randomUUID()}.mp4`, videoBuffer, "video/mp4");
        await db.insert(schema.postAssets).values({ postId, kind: "VIDEO", url, aspectRatio: "9x16", sortOrder: 0 });
        await db.update(schema.organizations).set({ videosMade: sql`${schema.organizations.videosMade} + 1` }).where(eq(schema.organizations.id, org.id));
        await reportStep();
      } finally {
        if (cleanupDir) await rm(cleanupDir, { recursive: true, force: true });
      }
    }

    await db.update(schema.posts).set({ status: "READY", progress: 100, updatedAt: new Date() }).where(eq(schema.posts.id, postId));
  } catch (err) {
    await db
      .update(schema.posts)
      .set({ status: "FAILED", error: err instanceof Error ? err.message : String(err), updatedAt: new Date() })
      .where(eq(schema.posts.id, postId));
    throw err;
  }
}
