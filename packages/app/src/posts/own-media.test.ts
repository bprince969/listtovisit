import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { FakeSocialPublishProvider, FakeStorageProvider, FakeYouTubeOAuthProvider, FakeYouTubePublishProvider } from "@pt/integrations";
import { encryptSecret } from "@pt/core";
import { getListingVideo } from "../listings/listing-video.ts";
import { createPost } from "./create-post.ts";
import { updatePostChannels } from "./customize-post.ts";
import { addOwnMedia, fitsInstagram, MAX_OWN_PHOTOS, OWN_MEDIA_TEMPLATE, removeOwnMedia, videoTypeOf } from "./own-media.ts";
import { publishPostChannel } from "./publish-post-channel.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";
const file = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(64)]);
const MP4 = file("isom");
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#3366cc" } }).png().toBuffer();

let db: Database;
let storage: FakeStorageProvider;
let social: FakeSocialPublishProvider;
let youtube: FakeYouTubePublishProvider;
beforeAll(() => {
  db = createDb(DATABASE_URL);
});
afterAll(async () => {
  await closeDb();
});
beforeEach(() => {
  storage = new FakeStorageProvider();
  social = new FakeSocialPublishProvider();
  youtube = new FakeYouTubePublishProvider();
});

async function setup(templateId = OWN_MEDIA_TEMPLATE) {
  const [org] = await insertRows(db, schema.organizations, { name: "Own Media", slug: `own-media-${randomUUID()}`, inboundEmailToken: randomUUID() });
  const [listing] = await insertRows(db, schema.listings, { orgId: org!.id, slug: `l-${randomUUID()}`, projectName: "P", city: "Pune", locality: "Baner", priceMinPaise: 1, priceMaxPaise: 2, address: "A" });
  const token = encryptSecret("token", TOKEN_KEY);
  await db.insert(schema.socialAccounts).values(
    (["META_PAGE", "INSTAGRAM", "YOUTUBE"] as const).map((provider) => ({ orgId: org!.id, provider, externalAccountId: provider, encryptedAccessToken: token, encryptedRefreshToken: token }))
  );
  const post = await createPost(db, org!.id, listing!.id, templateId);
  return { orgId: org!.id, listingId: listing!.id, postId: post.id };
}
const statusOf = async (id: string) => (await db.query.posts.findFirst({ where: (p, { eq: eqc }) => eqc(p.id, id) }))!.status;
async function publish(postId: string, channel: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE") {
  await updatePostChannels(db, postId, [{ channel, enabled: true, caption: "Hello" }]);
  const row = (await db.query.postChannels.findMany({ where: (c, { eq: eqc }) => eqc(c.postId, postId) })).find((c) => c.channel === channel)!;
  await publishPostChannel(db, social, new FakeYouTubeOAuthProvider(), youtube, TOKEN_KEY, row.id);
}

describe("posting your own finished files", () => {
  it("tells videos from photos, including iPhone photos that look like videos", () => {
    expect(videoTypeOf(MP4)).toBe("video/mp4");
    expect(videoTypeOf(file("qt  "))).toBe("video/quicktime");
    expect(videoTypeOf(file("heic"))).toBeNull();
    expect(videoTypeOf(Buffer.from("hello"))).toBeNull();
    expect([fitsInstagram("1080x1350"), fitsInstagram("1200x630"), fitsInstagram("1080x1920"), fitsInstagram(null)]).toEqual([true, true, false, null]);
  });

  it("is ready once it has a file, and publishes the photos in order", async () => {
    const { orgId, postId } = await setup();
    expect(await statusOf(postId)).toBe("DRAFT");
    const first = await addOwnMedia(db, storage, orgId, postId, await picture(800, 800));
    await addOwnMedia(db, storage, orgId, postId, await picture(1000, 800));
    expect(await statusOf(postId)).toBe("READY");

    await publish(postId, "INSTAGRAM");
    await publish(postId, "FACEBOOK");
    expect(social.published.map((p) => [p.channel, p.input.imageUrls.length, p.input.caption])).toEqual([["INSTAGRAM", 2, "Hello"], ["FACEBOOK", 2, "Hello"]]);
    const sent = await sharp(Buffer.from(social.published[0]!.input.imageUrls[0]!.split(",")[1]!, "base64")).metadata();
    expect([sent.format, sent.width, sent.height]).toEqual(["jpeg", 800, 800]);

    await removeOwnMedia(db, orgId, postId, first.id);
    expect(await statusOf(postId)).toBe("READY");
    for (const a of await db.select().from(schema.postAssets).where(eq(schema.postAssets.postId, postId))) await removeOwnMedia(db, orgId, postId, a.id);
    expect(await statusOf(postId)).toBe("DRAFT");
  });

  it("publishes a video everywhere, untouched, without putting it on the property's page", async () => {
    const { orgId, listingId, postId } = await setup();
    await addOwnMedia(db, storage, orgId, postId, MP4);
    await publish(postId, "INSTAGRAM");
    await publish(postId, "FACEBOOK");
    await publish(postId, "YOUTUBE");
    expect(social.publishedVideos.map((p) => p.channel)).toEqual(["INSTAGRAM", "FACEBOOK"]);
    expect(social.publishedVideos[0]!.input.videoUrl).toBe(`data:video/mp4;base64,${MP4.toString("base64")}`);
    expect(await getListingVideo(db, listingId)).toBeNull();
    await expect(addOwnMedia(db, storage, orgId, postId, MP4)).rejects.toThrow("one video");
  });

  it("refuses files that can't work, and changes while publishing", async () => {
    const { orgId, postId } = await setup();
    await expect(addOwnMedia(db, storage, orgId, postId, Buffer.from("not a picture"))).rejects.toThrow("can't read");
    await expect(addOwnMedia(db, storage, randomUUID(), postId, MP4)).rejects.toThrow("can't add");
    const made = await setup("luxury-launch");
    await expect(addOwnMedia(db, storage, made.orgId, made.postId, MP4)).rejects.toThrow("can't add");

    await addOwnMedia(db, storage, orgId, postId, await picture(400, 900));
    await expect(publish(postId, "INSTAGRAM")).rejects.toThrow("this shape");
    const small = await picture(50, 50);
    const results = await Promise.allSettled(Array.from({ length: MAX_OWN_PHOTOS }, () => addOwnMedia(db, storage, orgId, postId, small)));
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    await db.update(schema.postChannels).set({ status: "PENDING" }).where(eq(schema.postChannels.postId, postId));
    await expect(addOwnMedia(db, storage, orgId, postId, MP4)).rejects.toThrow("being published");
  });
});
