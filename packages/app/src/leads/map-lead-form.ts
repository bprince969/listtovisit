import { schema, type Database, upsertRow } from "@pt/db";

/** Links a Meta lead form to one of the org's own listings. False if the listing isn't theirs. */
export async function mapLeadForm(
  db: Database,
  input: { orgId: string; formId: string; pageId: string; listingId: string }
): Promise<boolean> {
  const { orgId, formId, pageId, listingId } = input;
  const listing = await db.query.listings.findFirst({ where: (l, { and, eq }) => and(eq(l.id, listingId), eq(l.orgId, orgId)) });
  if (!listing) return false;
  await upsertRow(db, schema.metaLeadForms, { orgId, formId, pageId, listingId }, { match: ["orgId", "formId"], set: { listingId, pageId } });
  return true;
}
