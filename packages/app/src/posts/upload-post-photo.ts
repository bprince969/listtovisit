import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { schema, type Database, insertRows } from "@pt/db";
import type { StorageProvider } from "@pt/integrations";

export const MIN_SOURCE_PHOTOS = 4;
export const MAX_SOURCE_PHOTOS = 10;

export async function uploadPostPhoto(
  db: Database,
  storage: StorageProvider,
  orgId: string,
  postId: string,
  body: Buffer,
  contentType: string
) {
  const post = await db.query.posts.findFirst({ where: (p, { eq: eqc }) => eqc(p.id, postId) });
  if (!post || post.orgId !== orgId) throw new Error("Post not found for this org");

  const existing = await db.query.postAssets.findMany({
    where: (a, { and: andc, eq: eqc }) => andc(eqc(a.postId, postId), eqc(a.kind, "SOURCE_PHOTO"))
  });
  if (existing.length >= MAX_SOURCE_PHOTOS) {
    throw new Error(`A post can have at most ${MAX_SOURCE_PHOTOS} source photos`);
  }

  const { url } = await storage.putObject(`posts/${postId}/source/${randomUUID()}`, body, contentType);
  const [asset] = await insertRows(db, schema.postAssets, { postId, kind: "SOURCE_PHOTO", url, sortOrder: existing.length });
  return asset;
}

export async function removePostPhoto(db: Database, orgId: string, postId: string, assetId: string): Promise<void> {
  const post = await db.query.posts.findFirst({ where: (p, { eq: eqc }) => eqc(p.id, postId) });
  if (!post || post.orgId !== orgId) throw new Error("Post not found for this org");
  await db.delete(schema.postAssets).where(and(eq(schema.postAssets.id, assetId), eq(schema.postAssets.postId, postId)));
}
