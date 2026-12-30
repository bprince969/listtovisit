import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { FakeStorageProvider, FakeVideoComposeProvider, FakeSocialPublishProvider, FakeYouTubeOAuthProvider, FakeYouTubePublishProvider } from "@pt/integrations";
import { encryptSecret } from "@pt/core";
import { createPost } from "./create-post.ts";
import { uploadPostPhoto } from "./upload-post-photo.ts";
import { updatePostCustomization, updatePostChannels, updatePostGenerationFlags } from "./customize-post.ts";
import { generatePostAssets } from "./generate-post-assets.ts";
import { publishPostChannel } from "./publish-post-channel.ts";
import { InMemoryQueue } from "../queues/in-memory.ts";
import { startMakingPost, startPublishingPost } from "./start-post-jobs.ts";
import { generatePortalExport } from "./portal-export.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";

let db: Database;
let storage: FakeStorageProvider;
let videoCompose: FakeVideoComposeProvider;
let socialPublish: FakeSocialPublishProvider;
let youtubeOAuth: FakeYouTubeOAuthProvider;
let youtubePublish: FakeYouTubePublishProvider;

beforeAll(async () => {
  db = createDb(DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

beforeEach(() => {
  storage = new FakeStorageProvider();
  videoCompose = new FakeVideoComposeProvider();
  socialPublish = new FakeSocialPublishProvider();
  youtubeOAuth = new FakeYouTubeOAuthProvider();
  youtubePublish = new FakeYouTubePublishProvider();
});

async function makeTestPhotoBuffer(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({ create: { width: 60, height: 60, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
}

async function setupOrgAndListing() {
  const [org] = await insertRows(db, schema.organizations, {
    name: `Post Org ${randomUUID()}`,
    slug: `post-org-${randomUUID()}`,
    inboundEmailToken: randomUUID(),
    agentDisplayName: "Rhea Kapoor",
    agentPhone: "+919876500000",
    tagline: "Your trusted local broker"
  });
  const [listing] = await insertRows(db, schema.listings, {
    orgId: org!.id,
    slug: `listing-${randomUUID()}`,
    projectName: "Skyline Residency",
    city: "Pune",
    locality: "Baner",
    configurations: ["2BHK", "3BHK"],
    priceMinPaise: 900_000_00,
    priceMaxPaise: 1_500_000_00,
    carpetAreaMinSqft: 650,
    carpetAreaMaxSqft: 1100,
    reraNumber: "P12345/2024",
    address: "Baner Road, Pune",
    highlights: ["Clubhouse", "Swimming pool", "24x7 security"]
  });
  return { org: org!, listing: listing! };
}

describe("Post Publish Engine (fake storage/video/social providers, real sharp compose)", () => {
  it("creates a post, generates images + a slideshow video from 6 photos, and publishes to both channels", async () => {
    const { org, listing } = await setupOrgAndListing();

    const post = await createPost(db, org.id, listing.id, "luxury-launch");
    expect(post.status).toBe("DRAFT");

    for (let i = 0; i < 6; i++) {
      const buffer = await makeTestPhotoBuffer(50 + i * 10, 100, 150);
      await uploadPostPhoto(db, storage, org.id, post.id, buffer, "image/jpeg");
    }
    const sourcePhotos = await db.query.postAssets.findMany({ where: (a, { eq: eqc }) => eqc(a.postId, post.id) });
    expect(sourcePhotos).toHaveLength(6);

    await updatePostCustomization(db, post.id, { textOverrides: { headline: "Custom Headline" }, detailFields: ["price", "rera"] });
    await updatePostGenerationFlags(db, post.id, { generateVideo: true });

    await generatePostAssets(db, storage, videoCompose, post.id);

    const [postAfter] = await db.select().from(schema.posts).where(eq(schema.posts.id, post.id));
    expect(postAfter!.status).toBe("READY");

    const images = await db.query.postAssets.findMany({ where: (a, { and, eq: eqc }) => and(eqc(a.postId, post.id), eqc(a.kind, "PROCESSED_IMAGE")) });
    expect(images).toHaveLength(12); // 2 aspect ratios x 6 photos
    expect(images.filter((i) => i.aspectRatio === "4x5")).toHaveLength(6);
    expect(images.filter((i) => i.aspectRatio === "1x1")).toHaveLength(6);

    const videos = await db.query.postAssets.findMany({ where: (a, { and, eq: eqc }) => and(eqc(a.postId, post.id), eqc(a.kind, "VIDEO")) });
    expect(videos).toHaveLength(1);

    // Connect fake social accounts (FB/IG + YouTube) and enable all three channels.
    const encryptedAccessToken = encryptSecret("fake-page-token", TOKEN_KEY);
    const encryptedRefreshToken = encryptSecret("fake-yt-refresh", TOKEN_KEY);
    await db.insert(schema.socialAccounts).values([
      { orgId: org.id, provider: "META_PAGE", externalAccountId: "fb-page-1", encryptedAccessToken },
      { orgId: org.id, provider: "INSTAGRAM", externalAccountId: "ig-user-1", encryptedAccessToken },
      { orgId: org.id, provider: "YOUTUBE", externalAccountId: "yt-channel-1", encryptedAccessToken, encryptedRefreshToken }
    ]);
    await updatePostChannels(db, post.id, [
      { channel: "FACEBOOK", enabled: true, caption: "Check out this launch!" },
      { channel: "INSTAGRAM", enabled: true, caption: "Check out this launch! #NewLaunch" },
      { channel: "YOUTUBE", enabled: true, title: "Skyline Residency walkthrough", caption: "A quick tour of Skyline Residency." }
    ]);

    const channels = await db.query.postChannels.findMany({ where: (c, { eq: eqc }) => eqc(c.postId, post.id) });
    for (const channel of channels) {
      await publishPostChannel(db, socialPublish, youtubeOAuth, youtubePublish, TOKEN_KEY, channel.id);
    }

    const channelsAfter = await db.query.postChannels.findMany({ where: (c, { eq: eqc }) => eqc(c.postId, post.id) });
    for (const channel of channelsAfter) {
      expect(channel.status).toBe("PUBLISHED");
      expect(channel.externalPostId).toBeTruthy();
    }

    expect(socialPublish.published).toHaveLength(2);
    const igPublish = socialPublish.published.find((p) => p.channel === "INSTAGRAM")!;
    expect(igPublish.input.imageUrls).toHaveLength(6); // the 4:5 set

    expect(youtubePublish.uploaded).toHaveLength(1);
    expect(youtubePublish.uploaded[0]!.title).toBe("Skyline Residency walkthrough");
    expect(youtubePublish.uploaded[0]!.videoBuffer.length).toBeGreaterThan(0);
  }, 60_000); // Real image work: about 12s alone, longer when every test file runs at once.

  it("starts making a post once, and again only if it stalled", async () => {
    const { org, listing } = await setupOrgAndListing();
    const post = await createPost(db, org.id, listing.id, "luxury-launch");
    const queues = { generatePostAssets: new InMemoryQueue<{ postId: string }>() };
    const both = await Promise.all([startMakingPost(db, queues, post.id), startMakingPost(db, queues, post.id)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(queues.generatePostAssets.jobs).toHaveLength(1);
    await db.update(schema.posts).set({ updatedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(schema.posts.id, post.id));
    expect(await startMakingPost(db, queues, post.id)).toBe(true);
  });

  it("publishes once per channel, and retries only the ones that failed", async () => {
    const { org, listing } = await setupOrgAndListing();
    const post = await createPost(db, org.id, listing.id, "luxury-launch");
    const queues = { publishPostChannel: new InMemoryQueue<{ postChannelId: string }>() };
    const setStatus = (channel: "FACEBOOK" | "INSTAGRAM", status: "PUBLISHED" | "FAILED") =>
      db.update(schema.postChannels).set({ status }).where(and(eq(schema.postChannels.postId, post.id), eq(schema.postChannels.channel, channel)));
    expect(await startPublishingPost(db, queues, post.id)).toBe(0);

    await updatePostChannels(db, post.id, [{ channel: "FACEBOOK", enabled: true }, { channel: "INSTAGRAM", enabled: true }]);
    expect((await Promise.all([startPublishingPost(db, queues, post.id), startPublishingPost(db, queues, post.id)])).sort()).toEqual([0, 2]);
    await setStatus("FACEBOOK", "PUBLISHED");
    await setStatus("INSTAGRAM", "FAILED");
    expect(await startPublishingPost(db, queues, post.id)).toBe(1);
    await setStatus("INSTAGRAM", "PUBLISHED");
    expect(await startPublishingPost(db, queues, post.id)).toBe(0);
    expect(queues.publishPostChannel.jobs).toHaveLength(3);
  });

  it("generates portal-export copy with RERA and price, without publishing anything", async () => {
    const { org, listing } = await setupOrgAndListing();
    const post = await createPost(db, org.id, listing.id, "specs-grid");

    const portalExport = await generatePortalExport(db, post.id, "MAGICBRICKS");
    expect(portalExport!.title).toContain("Skyline Residency");
    expect(portalExport!.description).toContain("P12345/2024");
    expect(portalExport!.description).toContain("Clubhouse");
  });
});
