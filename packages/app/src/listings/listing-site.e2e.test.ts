import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, insertRows } from "@pt/db";
import { FakeStorageProvider, FakeVoiceProvider } from "@pt/integrations";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { DialJobData } from "../queues/jobs.ts";
import type { AppQueues } from "../queues/ports.ts";
import { dialLead } from "../calls/dial-service.ts";
import { ingestLead } from "../leads/ingest-lead.ts";
import { AGENT_SITE_CONSENT_TEXT, buildMicrositeIngestInput } from "../leads/sources.ts";
import { credit, newLedgerRef } from "../wallet/ledger.ts";
import { addListingPhoto, changeListingPhoto, createPostFromListing, listingPhotoKey } from "./listing-photos.ts";
import { setListingSold } from "./listing-status.ts";
import { getListingVideo, getListingVideoFile } from "./listing-video.ts";
import { parsePersonalLink, personalLinkPath } from "./personal-link.ts";
import { buildPropertyPack } from "../whatsapp/property-pack.ts";
import { getListingCounts, getListingInsights, linkVisitorToLead, recordListingView, recordViewAction, resolveViewSource } from "./listing-views.ts";

let db: Database;
beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
});
afterAll(() => closeDb());

async function setup() {
  const [org] = await insertRows(db, schema.organizations, { name: "Site Org", slug: `site-org-${randomUUID()}`, inboundEmailToken: randomUUID(), callingWindowStart: "00:00", callingWindowEnd: "23:59" });
  await credit(db, org!.id, 1_000_00, "TOPUP", newLedgerRef("test"), "test");
  const [listing] = await insertRows(db, schema.listings, { orgId: org!.id, slug: `home-${randomUUID()}`, projectName: "Lakeview", city: "Pune", locality: "Hinjewadi", address: "Phase 2", priceMinPaise: 85_00_000_00, priceMaxPaise: 1_20_00_000_00 });
  return { org: org!, listing: listing! };
}

const queuesWith = (dial: InMemoryQueue<DialJobData>) => ({ dial, callWatchdog: new InMemoryQueue() }) as unknown as AppQueues;
const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

describe("asking for a call", () => {
  it("creates a lead and the voice agent rings them about that property", async () => {
    const { org, listing } = await setup();
    const dial = new InMemoryQueue<DialJobData>();
    const voice = new FakeVoiceProvider();
    const result = await ingestLead(db, queuesWith(dial), buildMicrositeIngestInput({ orgId: org.id, listingId: listing.id, name: "Asha", phone: phone(), consentGiven: true }, randomUUID()));
    if (result.outcome !== "INGESTED") throw new Error(result.outcome);
    expect(result.dialed).toBe(true);
    const outcome = await dialLead(db, queuesWith(dial), voice, { CALL_HOLD_MINUTES: 5, SARVAM_LIVE_MODE: false }, result.leadId);
    expect(outcome.status).toBe("DIALED");
    expect((await getListingCounts(db, org.id)).get(listing.id)?.enquiries).toBe(1);
  });

  it("works from the agent's site with no property, and keeps the wording they agreed to", async () => {
    const { org } = await setup();
    const result = await ingestLead(db, queuesWith(new InMemoryQueue()), buildMicrositeIngestInput({ orgId: org.id, listingId: null, consentText: AGENT_SITE_CONSENT_TEXT, name: "Asha", phone: phone(), consentGiven: true }, randomUUID()));
    if (result.outcome !== "INGESTED") throw new Error(result.outcome);
    const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, result.leadId) });
    expect(lead).toMatchObject({ listingId: null, consentText: AGENT_SITE_CONSENT_TEXT, status: "QUEUED" });
  });

  it("doesn't pitch a property that sold while the call was waiting", async () => {
    const { org, listing } = await setup();
    const result = await ingestLead(db, queuesWith(new InMemoryQueue()), buildMicrositeIngestInput({ orgId: org.id, listingId: listing.id, name: "Asha", phone: phone(), consentGiven: true }, randomUUID()));
    if (result.outcome !== "INGESTED") throw new Error(result.outcome);
    await setListingSold(db, org.id, listing.id, true);
    await dialLead(db, queuesWith(new InMemoryQueue()), new FakeVoiceProvider(), { CALL_HOLD_MINUTES: 5, SARVAM_LIVE_MODE: false }, result.leadId);
    const lead = await db.query.leads.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, result.leadId) });
    expect(lead).toMatchObject({ listingId: null, status: "DIALING" });
  });
});

describe("sold switch", () => {
  it("hides the listing everywhere and can be undone", async () => {
    const { org, listing } = await setup();
    expect(await setListingSold(db, org.id, listing.id, true)).toMatchObject({ active: false, soldAt: expect.any(Date) });
    expect(await setListingSold(db, org.id, listing.id, false)).toMatchObject({ active: true, soldAt: null });
  });
  it("can't touch another agency's listing", async () => {
    const [mine, theirs] = [await setup(), await setup()];
    expect(await setListingSold(db, mine.org.id, theirs.listing.id, true)).toBeNull();
    expect(await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, theirs.listing.id) })).toMatchObject({ active: true });
  });
});

describe("visit tracking", () => {
  it("counts a quick reload once, a later return as a second visit, and each person once", async () => {
    const { org, listing } = await setup();
    const visitorId = randomUUID();
    const first = await recordListingView(db, { listingId: listing.id, visitorId, source: "WHATSAPP" });
    expect(await recordListingView(db, { listingId: listing.id, visitorId, source: "DIRECT" })).toEqual(first);
    const earlier = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await db.update(schema.listingViews).set({ viewedAt: earlier, lastSeenAt: earlier }).where(eq(schema.listingViews.id, first!.viewId));
    await recordListingView(db, { listingId: listing.id, visitorId, source: "WHATSAPP" });
    await recordListingView(db, { listingId: listing.id, visitorId: randomUUID(), source: "DIRECT" });

    const insights = await getListingInsights(db, org.id, listing.id);
    expect(insights).toMatchObject({ visitors: 2, returning: 1, known: 0, anonymous: 2, people: [] });
    expect(insights.days).toHaveLength(14);
    expect(insights.sources).toEqual(expect.arrayContaining([{ source: "WHATSAPP", visitors: 1 }, { source: "DIRECT", visitors: 1 }]));
  });

  it("puts a name to earlier visits after an enquiry, for this agency only", async () => {
    const [a, b] = [await setup(), await setup()];
    const visitorId = randomUUID();
    const view = await recordListingView(db, { listingId: a.listing.id, visitorId, source: "INSTAGRAM" });
    await recordListingView(db, { listingId: b.listing.id, visitorId, source: "INSTAGRAM" });
    await recordViewAction(db, view!.viewId, visitorId, "MAP");
    await recordViewAction(db, view!.viewId, visitorId, "MAP");
    await recordViewAction(db, view!.viewId, randomUUID(), "TOUR");
    const result = await ingestLead(db, queuesWith(new InMemoryQueue()), buildMicrositeIngestInput({ orgId: a.org.id, listingId: a.listing.id, name: "Meera", phone: phone(), consentGiven: true }, randomUUID()));
    if (result.outcome !== "INGESTED") throw new Error(result.outcome);
    await linkVisitorToLead(db, a.org.id, visitorId, result.leadId);

    const insights = await getListingInsights(db, a.org.id, a.listing.id);
    expect(insights.people).toEqual([expect.objectContaining({ name: "Meera", visits: 1, enquired: true, actions: ["MAP"] })]);
    expect(insights.anonymous).toBe(0);
    expect((await getListingInsights(db, b.org.id, b.listing.id)).people).toEqual([]);
  });

  it("recognises a personal link, but not another agency's lead", async () => {
    const [a, b] = [await setup(), await setup()];
    const [lead] = await insertRows(db, schema.leads, { orgId: a.org.id, phone: `+91${phone()}`, name: "Rahul", source: "WHATSAPP" });
    await recordListingView(db, { listingId: a.listing.id, visitorId: randomUUID(), source: "WHATSAPP", linkLeadId: lead!.id });
    await recordListingView(db, { listingId: b.listing.id, visitorId: randomUUID(), source: "WHATSAPP", linkLeadId: lead!.id });
    expect((await getListingInsights(db, a.org.id, a.listing.id)).people).toEqual([expect.objectContaining({ name: "Rahul", enquired: false })]);
    expect(await getListingInsights(db, b.org.id, b.listing.id)).toMatchObject({ known: 0, visitors: 1 });
  });

  it("ignores hidden listings", async () => {
    const { listing } = await setup();
    await db.update(schema.listings).set({ active: false }).where(eq(schema.listings.id, listing.id));
    expect(await recordListingView(db, { listingId: listing.id, visitorId: randomUUID(), source: "DIRECT" })).toBeNull();
  });

  it.each([
    ["whatsapp", null, "WHATSAPP"],
    [null, "https://l.instagram.com/?u=x", "INSTAGRAM"],
    [null, "https://lm.facebook.com/", "FACEBOOK"],
    [null, "https://example.com/?from=google", "OTHER"],
    [null, null, "DIRECT"]
  ])("source %s / %s is %s", (utm, referrer, expected) => expect(resolveViewSource(utm, referrer)).toBe(expected));
});

describe("photos", () => {
  const image = (background: string) => sharp({ create: { width: 2400, height: 1200, channels: 3, background } }).png().toBuffer();

  it("shrinks uploads, changes the cover, removes, and feeds the post generator", async () => {
    const { org, listing } = await setup();
    const storage = new FakeStorageProvider();
    let current = listing;
    for (const colour of ["red", "green", "blue", "white"]) current = await addListingPhoto(db, storage, org.id, listing.id, await image(colour));
    const stored = await sharp([...storage.objects.values()][0]!.body).metadata();
    expect([stored.format, stored.width]).toEqual(["jpeg", 1600]);

    const blue = current.photoUrls[2]!;
    expect((await changeListingPhoto(db, org.id, listing.id, listingPhotoKey(blue), "MAKE_COVER"))?.photoUrls[0]).toBe(blue);
    const post = await createPostFromListing(db, org.id, listing.id, { templateId: "luxury-launch", generateImages: true, generateVideo: false });
    const assets = await db.query.postAssets.findMany({ where: (a, { eq: eqc }) => eqc(a.postId, post.id) });
    expect(assets.map((a) => a.kind)).toEqual(Array(4).fill("SOURCE_PHOTO"));

    expect((await changeListingPhoto(db, org.id, listing.id, listingPhotoKey(blue), "REMOVE"))?.photoUrls).toHaveLength(3);
    await expect(createPostFromListing(db, org.id, listing.id, { templateId: "luxury-launch", generateImages: true, generateVideo: false })).rejects.toThrow("at least 4");
  });

  it("rejects files that aren't photos and other agencies' listings", async () => {
    const [mine, theirs] = [await setup(), await setup()];
    await expect(addListingPhoto(db, new FakeStorageProvider(), mine.org.id, mine.listing.id, Buffer.from("not a photo"))).rejects.toThrow("isn't a photo");
    await expect(addListingPhoto(db, new FakeStorageProvider(), mine.org.id, theirs.listing.id, await image("red"))).rejects.toThrow("not found");
  });
});

describe("video", () => {
  const mp4 = (n: string) => `data:video/mp4;base64,${Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from(`ftypisom${n}`), Buffer.alloc(200)]).toString("base64")}`;
  async function addVideo(orgId: string, listingId: string, url: string, createdAt = new Date()) {
    const [post] = await insertRows(db, schema.posts, { orgId, listingId, templateId: "luxury-launch" });
    const [asset] = await insertRows(db, schema.postAssets, { postId: post!.id, kind: "VIDEO", url, createdAt });
    return asset!.id;
  }

  it("shows the newest one that plays, for that property only, until it's sold", async () => {
    const [{ org, listing }, other] = [await setup(), await setup()];
    expect(await getListingVideo(db, listing.id)).toBeNull();
    await addVideo(org.id, listing.id, mp4("old"), new Date(Date.now() - 60_000));
    const newest = await addVideo(org.id, listing.id, mp4("new"));
    await addVideo(org.id, listing.id, `data:video/mp4;base64,${Buffer.from("fake-mp4-stub").toString("base64")}`, new Date(Date.now() + 1000));
    expect(await getListingVideo(db, listing.id)).toBe(`/api/public/listing-videos/${newest}`);
    expect(await getListingVideoFile(db, newest)).toBe(mp4("new"));
    expect(await getListingVideo(db, other.listing.id)).toBeNull();
    await setListingSold(db, org.id, listing.id, true);
    expect(await getListingVideoFile(db, newest)).toBeNull();
  });

  it("uses a stored file's own address", async () => {
    const { org, listing } = await setup();
    await addVideo(org.id, listing.id, "https://files.example.com/a.mp4");
    expect(await getListingVideo(db, listing.id)).toBe("https://files.example.com/a.mp4");
  });
});

describe("links sent on WhatsApp", () => {
  it("name the lead in both the template button and the message, but not in a test to someone else", async () => {
    const { org, listing } = await setup();
    const [lead] = await insertRows(db, schema.leads, { orgId: org.id, phone: `+91${phone()}`, name: "Rahul", source: "WHATSAPP" });
    const env = { PUBLIC_BASE_URL: "https://x.test/" };
    const pack = buildPropertyPack(env, lead!, listing);
    const path = pack.urlButtonParams[0]!.text;
    expect(path).toMatch(/^[a-z0-9-]+$/);
    expect(parsePersonalLink(path)).toEqual({ slug: listing.slug, leadId: lead!.id });
    expect(pack.freeForm.body).toContain(`https://x.test/t/${path}`);
    expect(buildPropertyPack(env, lead!, listing, false).urlButtonParams[0]!.text).toBe(listing.slug);
  });

  it("leaves ordinary links alone", () => {
    expect(parsePersonalLink("lakeview-residences-demo")).toBeNull();
    expect(parsePersonalLink(`home-${randomUUID()}`)).toBeNull();
    expect(personalLinkPath("a", "b")).toBe("a--b");
  });
});
