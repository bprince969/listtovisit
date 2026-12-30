import { eq } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { decryptSecret } from "@pt/core";
import { fitsInstagram, isOwnMediaPost } from "./own-media.ts";
import { fetchBytes, type SocialPublishProvider, type YouTubeOAuthProvider, type YouTubePublishProvider } from "@pt/integrations";

async function publishToFacebookOrInstagram(
  db: Database,
  socialPublish: SocialPublishProvider,
  tokenEncryptionKey: string,
  post: { id: string; orgId: string; templateId: string },
  postChannel: { id: string; channel: "INSTAGRAM" | "FACEBOOK"; caption: string | null }
): Promise<{ externalPostId: string }> {
  // Instagram feed posts use the taller 4:5 ratio; Facebook uses square — both were rendered
  // during generation (see generate-post-assets.ts IMAGE_ASPECTS).
  const aspect = postChannel.channel === "INSTAGRAM" ? "4x5" : "1x1";
  const isInstagram = postChannel.channel === "INSTAGRAM";
  const own = isOwnMediaPost(post);
  const images = await db.query.postAssets.findMany({
    where: (a, { and: andc, eq: eqc }) => andc(eqc(a.postId, post.id), eqc(a.kind, "PROCESSED_IMAGE"), own ? undefined : eqc(a.aspectRatio, aspect)),
    orderBy: (a, { asc }) => [asc(a.sortOrder), asc(a.createdAt)]
  });
  // Photos if the post has any, otherwise its video.
  const video = images.length === 0 ? await db.query.postAssets.findFirst({ where: (a, { and: andc, eq: eqc }) => andc(eqc(a.postId, post.id), eqc(a.kind, "VIDEO")) }) : undefined;
  if (images.length === 0 && !video) throw new Error("This post has no photos or video yet.");
  if (own && isInstagram && images.some((i) => fitsInstagram(i.aspectRatio) === false)) {
    throw new Error("Instagram doesn't accept a photo of this shape. Use photos between tall (4:5) and wide (1.91:1).");
  }

  const provider = postChannel.channel === "INSTAGRAM" ? "INSTAGRAM" : "META_PAGE";
  const account = await db.query.socialAccounts.findFirst({
    where: (a, { and: andc, eq: eqc }) => andc(eqc(a.orgId, post.orgId), eqc(a.provider, provider))
  });
  if (!account) {
    throw new Error(`${isInstagram ? "Instagram" : "Your Facebook page"} isn't connected.`);
  }

  const accessToken = decryptSecret(account.encryptedAccessToken, tokenEncryptionKey);
  const target = { accessToken, externalAccountId: account.externalAccountId, caption: postChannel.caption ?? "" };
  if (video) {
    const input = { ...target, videoUrl: video.url };
    return isInstagram ? socialPublish.publishInstagramReel(input) : socialPublish.publishFacebookVideo(input);
  }
  const input = { ...target, imageUrls: images.map((i) => i.url) };
  return isInstagram ? socialPublish.publishInstagramPost(input) : socialPublish.publishFacebookPost(input);
}

async function publishToYoutube(
  db: Database,
  youtubeOAuth: YouTubeOAuthProvider,
  youtubePublish: YouTubePublishProvider,
  tokenEncryptionKey: string,
  post: { id: string; orgId: string },
  postChannel: { caption: string | null; title: string | null }
): Promise<{ externalPostId: string }> {
  const video = await db.query.postAssets.findFirst({
    where: (a, { and: andc, eq: eqc }) => andc(eqc(a.postId, post.id), eqc(a.kind, "VIDEO"))
  });
  if (!video) throw new Error("This post has no video yet.");

  const account = await db.query.socialAccounts.findFirst({
    where: (a, { and: andc, eq: eqc }) => andc(eqc(a.orgId, post.orgId), eqc(a.provider, "YOUTUBE"))
  });
  if (!account || !account.encryptedRefreshToken) throw new Error("YouTube isn't connected.");

  // Always refresh rather than tracking the short-lived access token's expiry — see
  // YouTubeOAuthProvider's doc comment.
  const refreshToken = decryptSecret(account.encryptedRefreshToken, tokenEncryptionKey);
  const { accessToken } = await youtubeOAuth.refreshAccessToken(refreshToken);

  const videoBuffer = await fetchBytes(video.url);
  return youtubePublish.uploadVideo({
    accessToken,
    videoBuffer,
    title: postChannel.title || "New listing",
    description: postChannel.caption ?? ""
  });
}

export async function publishPostChannel(
  db: Database,
  socialPublish: SocialPublishProvider,
  youtubeOAuth: YouTubeOAuthProvider,
  youtubePublish: YouTubePublishProvider,
  tokenEncryptionKey: string,
  postChannelId: string
): Promise<void> {
  const postChannel = await db.query.postChannels.findFirst({ where: (c, { eq: eqc }) => eqc(c.id, postChannelId) });
  if (!postChannel) throw new Error("Post channel not found");
  if (!postChannel.enabled) return;

  const post = await db.query.posts.findFirst({ where: (p, { eq: eqc }) => eqc(p.id, postChannel.postId) });
  if (!post) throw new Error("Post not found");

  await db
    .update(schema.postChannels)
    .set({ status: "PUBLISHING", error: null, updatedAt: new Date() })
    .where(eq(schema.postChannels.id, postChannelId));

  try {
    const result =
      postChannel.channel === "YOUTUBE"
        ? await publishToYoutube(db, youtubeOAuth, youtubePublish, tokenEncryptionKey, post, postChannel)
        : await publishToFacebookOrInstagram(db, socialPublish, tokenEncryptionKey, post, { ...postChannel, channel: postChannel.channel });

    await db
      .update(schema.postChannels)
      .set({ status: "PUBLISHED", externalPostId: result.externalPostId, publishedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.postChannels.id, postChannelId));
  } catch (err) {
    await db
      .update(schema.postChannels)
      .set({ status: "FAILED", error: err instanceof Error ? err.message : String(err), updatedAt: new Date() })
      .where(eq(schema.postChannels.id, postChannelId));
    throw err;
  }
}
