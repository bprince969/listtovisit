import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { schema, type Database, type Post } from "@pt/db";
import { finishedPostImage, type StorageProvider } from "@pt/integrations";

/** Stored as the style of a post whose finished photos or video the agency brought itself, so nothing is made for it. */
export const OWN_MEDIA_TEMPLATE = "own-media";
export const isOwnMediaPost = (post: Pick<Post, "templateId">) => post.templateId === OWN_MEDIA_TEMPLATE;

/** Instagram's limit for one post. */
export const MAX_OWN_PHOTOS = 10;
export const MAX_OWN_FILE_BYTES = 100 * 1024 * 1024;

/** Shown to the person as it is. */
export class OwnMediaError extends Error {}

/** MP4 and MOV both carry "ftyp" at byte 4, but so do iPhone HEIC photos, so the name after it decides. */
export function videoTypeOf(body: Buffer): "video/mp4" | "video/quicktime" | null {
  if (body.toString("latin1", 4, 8) !== "ftyp") return null;
  const brand = body.toString("latin1", 8, 12);
  if (brand === "qt  ") return "video/quicktime";
  return /^(mp4|iso|avc1|M4V|MSNV|dash|3gp)/.test(brand) ? "video/mp4" : null;
}

/** Instagram refuses photos taller than 4:5 or wider than 1.91:1. Null when the size isn't known. */
export function fitsInstagram(size: string | null): boolean | null {
  const [width, height] = (size ?? "").split("x").map(Number);
  if (!width || !height) return null;
  const ratio = width / height;
  return ratio >= 0.795 && ratio <= 1.92;
}

/** Locks the post so files can't change while they are being sent out, or two uploads both take the last place. */
async function lockEditablePost(tx: Pick<Database, "select">, orgId: string, postId: string): Promise<void> {
  const [post] = await tx.select().from(schema.posts).where(and(eq(schema.posts.id, postId), eq(schema.posts.orgId, orgId))).for("update");
  if (!post || !isOwnMediaPost(post)) throw new OwnMediaError("You can't add finished files to this post.");
  const busy = await tx
    .select({ id: schema.postChannels.id })
    .from(schema.postChannels)
    .where(and(eq(schema.postChannels.postId, postId), inArray(schema.postChannels.status, ["PENDING", "PUBLISHING"])));
  if (busy.length > 0) throw new OwnMediaError("This post is being published. Wait for that to finish, then change its files.");
}

/** Adds one finished photo or video. The post is ready to publish as soon as it has one. */
export async function addOwnMedia(db: Database, storage: StorageProvider, orgId: string, postId: string, body: Buffer) {
  const videoType = videoTypeOf(body);
  let file: Buffer = body;
  let size: string | null = null;
  if (!videoType) {
    try {
      const image = await finishedPostImage(body);
      file = image.jpeg;
      size = `${image.width}x${image.height}`;
    } catch {
      throw new OwnMediaError("We can't read that file. Use a JPG, PNG or WebP photo, or an MP4 or MOV video.");
    }
  }
  const kind = videoType ? ("VIDEO" as const) : ("PROCESSED_IMAGE" as const);
  const extension = videoType === "video/quicktime" ? "mov" : videoType ? "mp4" : "jpg";

  return db.transaction(async (tx) => {
    await lockEditablePost(tx, orgId, postId);
    const existing = await tx
      .select({ sortOrder: schema.postAssets.sortOrder })
      .from(schema.postAssets)
      .where(and(eq(schema.postAssets.postId, postId), eq(schema.postAssets.kind, kind)));
    if (videoType && existing.length > 0) throw new OwnMediaError("A post can have one video. Remove the current one first.");
    if (existing.length >= MAX_OWN_PHOTOS) throw new OwnMediaError(`A post can have at most ${MAX_OWN_PHOTOS} photos.`);
    const { url } = await storage.putObject(`posts/${postId}/own/${randomUUID()}.${extension}`, file, videoType ?? "image/jpeg");
    const asset = { id: randomUUID(), kind };
    await tx.insert(schema.postAssets).values({ ...asset, postId, url, aspectRatio: size, sortOrder: Math.max(-1, ...existing.map((a) => a.sortOrder)) + 1 });
    await tx.update(schema.posts).set({ status: "READY", updatedAt: new Date() }).where(eq(schema.posts.id, postId));
    return asset;
  });
}

export async function removeOwnMedia(db: Database, orgId: string, postId: string, assetId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockEditablePost(tx, orgId, postId);
    await tx.delete(schema.postAssets).where(and(eq(schema.postAssets.id, assetId), eq(schema.postAssets.postId, postId)));
    const [left] = await tx.select({ id: schema.postAssets.id }).from(schema.postAssets).where(eq(schema.postAssets.postId, postId)).limit(1);
    if (!left) await tx.update(schema.posts).set({ status: "DRAFT", updatedAt: new Date() }).where(eq(schema.posts.id, postId));
  });
}
