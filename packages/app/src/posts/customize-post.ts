import { and, eq } from "drizzle-orm";
import { schema, type Database, type PostCustomizationData } from "@pt/db";

export async function updatePostCustomization(
  db: Database,
  postId: string,
  patch: Partial<PostCustomizationData>
): Promise<PostCustomizationData> {
  const existing = await db.query.postCustomizations.findFirst({ where: (c, { eq: eqc }) => eqc(c.postId, postId) });
  if (!existing) throw new Error("Post customization not found");

  const merged: PostCustomizationData = {
    textOverrides: { ...existing.data.textOverrides, ...(patch.textOverrides ?? {}) },
    detailFields: patch.detailFields ?? existing.data.detailFields,
    hiddenLayers: patch.hiddenLayers ?? existing.data.hiddenLayers ?? [],
    brandingOverride: patch.brandingOverride !== undefined ? patch.brandingOverride : existing.data.brandingOverride,
    slideOrder: patch.slideOrder ?? existing.data.slideOrder,
    musicTrackId: patch.musicTrackId !== undefined ? patch.musicTrackId : existing.data.musicTrackId
  };

  await db.update(schema.postCustomizations).set({ data: merged, updatedAt: new Date() }).where(eq(schema.postCustomizations.postId, postId));
  return merged;
}

export interface PostChannelPatch {
  channel: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";
  enabled?: boolean;
  caption?: string;
  /** YouTube only — the video's title, separate from its (long) description. */
  title?: string;
}

export async function updatePostChannels(db: Database, postId: string, patches: PostChannelPatch[]): Promise<void> {
  for (const patch of patches) {
    const set: { enabled?: boolean; caption?: string; title?: string } = {};
    if (patch.enabled !== undefined) set.enabled = patch.enabled;
    if (patch.caption !== undefined) set.caption = patch.caption;
    if (patch.title !== undefined) set.title = patch.title;
    if (Object.keys(set).length === 0) continue;
    await db
      .update(schema.postChannels)
      .set(set)
      .where(and(eq(schema.postChannels.postId, postId), eq(schema.postChannels.channel, patch.channel)));
  }
}

export async function updatePostGenerationFlags(
  db: Database,
  postId: string,
  flags: { generateImages?: boolean; generateVideo?: boolean; templateId?: string }
): Promise<void> {
  await db.update(schema.posts).set({ ...flags, updatedAt: new Date() }).where(eq(schema.posts.id, postId));
}
