import { and, eq, inArray, lt, ne, or } from "drizzle-orm";
import { schema, type Database, updateRows } from "@pt/db";
import type { AppQueues } from "../queues/ports.ts";

/** After this long without progress, the worker must have stopped, so it may be started again. */
const STALLED_MS = 10 * 60 * 1000;
const stalledBefore = () => new Date(Date.now() - STALLED_MS);

/**
 * Starts making a post's photos and video. False if that is already happening: two runs on the
 * same post would mix up each other's files. Claimed here rather than by the worker so a
 * double-click can't start two.
 */
export async function startMakingPost(db: Database, queues: Pick<AppQueues, "generatePostAssets">, postId: string): Promise<boolean> {
  const claimed = await updateRows(db, schema.posts, { status: "GENERATING", progress: 0, error: null, updatedAt: new Date() }, and(eq(schema.posts.id, postId), or(ne(schema.posts.status, "GENERATING"), lt(schema.posts.updatedAt, stalledBefore()))));
  if (claimed.length === 0) return false;
  await queues.generatePostAssets.add({ postId }, { jobId: `generate_post_assets_${postId}_${Date.now()}` });
  return true;
}

/**
 * Publishes to each chosen channel that doesn't have this post yet, and says how many that was.
 * Channels already published to, or being published to, are left out so followers never see it twice.
 */
export async function startPublishingPost(db: Database, queues: Pick<AppQueues, "publishPostChannel">, postId: string): Promise<number> {
  const c = schema.postChannels;
  const claimed = await updateRows(db, c, { status: "PENDING", error: null, updatedAt: new Date() }, and(
        eq(c.postId, postId),
        eq(c.enabled, true),
        or(inArray(c.status, ["DISABLED", "FAILED"]), and(inArray(c.status, ["PENDING", "PUBLISHING"]), lt(c.updatedAt, stalledBefore())))
      ));
  for (const { id } of claimed) {
    await queues.publishPostChannel.add({ postChannelId: id }, { jobId: `publish_post_channel_${id}_${Date.now()}` });
  }
  return claimed.length;
}
