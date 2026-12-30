import { and, desc, eq, ne, sql } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { OWN_MEDIA_TEMPLATE } from "../posts/own-media.ts";

const assets = schema.postAssets;
const posts = schema.posts;
const listings = schema.listings;

/** An MP4 has "ftyp" at byte 4. Without VIDEO_LIVE_MODE the generator stores a stub, which wouldn't play. */
function isPlayable(urlStart: string): boolean {
  if (!urlStart.startsWith("data:")) return true;
  const data = urlStart.slice(urlStart.indexOf(",") + 1);
  return Buffer.from(data.slice(0, 16), "base64").toString("latin1", 4, 8) === "ftyp";
}

/** A video someone uploaded for a post isn't public until they publish it, so it never appears on the property's page. */
const madeByUs = ne(posts.templateId, OWN_MEDIA_TEMPLATE);

/** The newest video made for this property, as an address the public page can play. */
export async function getListingVideo(db: Database, listingId: string): Promise<string | null> {
  // Demo storage keeps the whole file in `url`, so only its first characters are read here.
  const rows = await db
    .select({ id: assets.id, url: sql<string>`case when ${assets.url} like 'data:%' then left(${assets.url}, 80) else ${assets.url} end` })
    .from(assets)
    .innerJoin(posts, eq(posts.id, assets.postId))
    .where(and(eq(posts.listingId, listingId), eq(assets.kind, "VIDEO"), madeByUs))
    .orderBy(desc(assets.createdAt))
    .limit(5);
  const video = rows.find((r) => isPlayable(r.url));
  if (!video) return null;
  return video.url.startsWith("data:") ? `/api/public/listing-videos/${video.id}` : video.url;
}

/** The stored data: URL behind the address above, while its property is for sale. */
export async function getListingVideoFile(db: Database, assetId: string): Promise<string | null> {
  const [row] = await db
    .select({ url: assets.url })
    .from(assets)
    .innerJoin(posts, eq(posts.id, assets.postId))
    .innerJoin(listings, eq(listings.id, posts.listingId))
    .where(and(eq(assets.id, assetId), eq(assets.kind, "VIDEO"), madeByUs, eq(listings.active, true), sql`${assets.url} like 'data:video/%'`))
    .limit(1);
  return row?.url ?? null;
}
