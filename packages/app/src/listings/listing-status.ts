import { and, eq } from "drizzle-orm";
import { schema, type Database, type Listing, updateRows } from "@pt/db";

/**
 * Sold listings are also made inactive, so everything that already filters on `active` (the voice
 * agent, WhatsApp property lists, portal matching) stops offering them. `soldAt` is what tells a
 * sold listing apart from one that is only hidden.
 */
export async function setListingSold(db: Database, orgId: string, listingId: string, sold: boolean): Promise<Listing | null> {
  const [listing] = await updateRows(db, schema.listings, { soldAt: sold ? new Date() : null, active: !sold, updatedAt: new Date() }, and(eq(schema.listings.id, listingId), eq(schema.listings.orgId, orgId)));
  return listing ?? null;
}
