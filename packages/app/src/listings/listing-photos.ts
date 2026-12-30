import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { schema, type Database, type Listing, updateRows } from "@pt/db";
import { resizePhoto, type StorageProvider } from "@pt/integrations";
import { createPost } from "../posts/create-post.ts";
import { updatePostGenerationFlags } from "../posts/customize-post.ts";
import { MAX_SOURCE_PHOTOS, MIN_SOURCE_PHOTOS } from "../posts/upload-post-photo.ts";

/** Stable id for one photo, so it can be served, removed or reordered without exposing its stored URL. */
export function listingPhotoKey(url: string): string {
  return createHash("sha1").update(url).digest("hex").slice(0, 16);
}

/**
 * Demo storage keeps photos as data: URLs, which would put megabytes into every page and API
 * response, so those are served from our own route instead. Under /api because the dashboard only
 * proxies that prefix.
 */
export function listingPhotoSrc(listingId: string, url: string): string {
  return url.startsWith("data:") ? `/api/public/listing-photos/${listingId}/${listingPhotoKey(url)}` : url;
}

const owned = (orgId: string, listingId: string) => and(eq(schema.listings.id, listingId), eq(schema.listings.orgId, orgId));

export async function addListingPhoto(db: Database, storage: StorageProvider, orgId: string, listingId: string, body: Buffer): Promise<Listing> {
  const listing = await db.query.listings.findFirst({ where: owned(orgId, listingId) });
  if (!listing) throw new Error("Listing not found");
  if (listing.photoUrls.length >= MAX_SOURCE_PHOTOS) throw new Error(`A property can have at most ${MAX_SOURCE_PHOTOS} photos`);

  let photo: Buffer;
  try {
    photo = await resizePhoto(body);
  } catch {
    throw new Error("That file isn't a photo we can read. Use a JPG, PNG or WebP.");
  }
  const { url } = await storage.putObject(`listings/${listingId}/${randomUUID()}.jpg`, photo, "image/jpeg");
  // Added to a freshly locked copy so photos uploaded at the same time can't overwrite each other.
  const updated = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(schema.listings).where(owned(orgId, listingId)).for("update");
    if (!current || current.photoUrls.length >= MAX_SOURCE_PHOTOS) return undefined;
    const [saved] = await updateRows(tx, schema.listings, { photoUrls: [...current.photoUrls, url], updatedAt: new Date() }, eq(schema.listings.id, listingId));
    return saved;
  });
  if (!updated) throw new Error(`A property can have at most ${MAX_SOURCE_PHOTOS} photos`);
  return updated;
}

/** Removes a photo, or moves it to the front to make it the cover. */
export async function changeListingPhoto(
  db: Database,
  orgId: string,
  listingId: string,
  key: string,
  change: "REMOVE" | "MAKE_COVER"
): Promise<Listing | null> {
  return db.transaction(async (tx) => {
    const [listing] = await tx.select().from(schema.listings).where(owned(orgId, listingId)).for("update");
    const url = listing?.photoUrls.find((u) => listingPhotoKey(u) === key);
    if (!listing || !url) return null;
    const rest = listing.photoUrls.filter((u) => u !== url);
    const [updated] = await updateRows(tx, schema.listings, { photoUrls: change === "REMOVE" ? rest : [url, ...rest], updatedAt: new Date() }, eq(schema.listings.id, listingId));
    return updated ?? null;
  });
}

/** Starts a post from the photos already on the listing, so the agent doesn't upload them twice. */
export async function createPostFromListing(
  db: Database,
  orgId: string,
  listingId: string,
  options: { templateId: string; generateImages: boolean; generateVideo: boolean }
) {
  const listing = await db.query.listings.findFirst({ where: owned(orgId, listingId) });
  if (!listing) throw new Error("Listing not found");
  if (listing.photoUrls.length < MIN_SOURCE_PHOTOS) throw new Error(`Add at least ${MIN_SOURCE_PHOTOS} photos to make files to post`);

  const post = await createPost(db, orgId, listingId, options.templateId);
  await updatePostGenerationFlags(db, post.id, { generateImages: options.generateImages, generateVideo: options.generateVideo });
  await db.insert(schema.postAssets).values(
    listing.photoUrls.slice(0, MAX_SOURCE_PHOTOS).map((url, sortOrder) => ({ postId: post.id, kind: "SOURCE_PHOTO" as const, url, sortOrder }))
  );
  return post;
}
