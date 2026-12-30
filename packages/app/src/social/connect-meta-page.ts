import { and, eq, ne } from "drizzle-orm";
import { schema, type Database, insertIfNew, updateRows } from "@pt/db";
import { encryptSecret } from "@pt/core";
import type { MetaOAuthProvider } from "@pt/integrations";
import { ConnectionConflictError } from "../connection-conflict.ts";

const PAGE_TAKEN = "This Facebook Page is already connected to another agency. Contact support to move it.";

/**
 * Subscribes a Page's leads and DMs to our webhook, then saves it for this org. A Page belongs to
 * one org at a time: taking one from another org would silently redirect its leads, so that needs
 * `moveFromOtherOrg`, which only the admin-key route sets.
 */
export async function connectMetaPage(
  db: Database,
  metaOAuth: MetaOAuthProvider,
  encryptionKey: string,
  input: { orgId: string; pageId: string; pageAccessToken: string; moveFromOtherOrg?: boolean }
): Promise<{ encryptedPageToken: string }> {
  const { orgId, pageId, pageAccessToken, moveFromOtherOrg = false } = input;

  const existing = await db.query.metaPages.findFirst({ where: (p, { eq: eqc }) => eqc(p.pageId, pageId) });
  if (existing && existing.orgId !== orgId && !moveFromOtherOrg) throw new ConnectionConflictError(PAGE_TAKEN);

  await metaOAuth.subscribePageToWebhooks(pageId, pageAccessToken);

  const encryptedPageToken = encryptSecret(pageAccessToken, encryptionKey);
  await db.transaction(async (tx) => {
    // Another org may have connected it since the check above.
    const allowed = and(eq(schema.metaPages.pageId, pageId), moveFromOtherOrg ? undefined : eq(schema.metaPages.orgId, orgId));
    const saved =
      (await insertIfNew(tx, schema.metaPages, { orgId, pageId, encryptedPageToken })) ||
      (await updateRows(tx, schema.metaPages, { orgId, encryptedPageToken }, allowed)).length > 0;
    if (!saved) throw new ConnectionConflictError(PAGE_TAKEN);

    if (moveFromOtherOrg) {
      // The previous org no longer gets this Page's leads, so its form mappings are dead.
      await tx.delete(schema.metaLeadForms).where(and(eq(schema.metaLeadForms.pageId, pageId), ne(schema.metaLeadForms.orgId, orgId)));
    }
  });
  return { encryptedPageToken };
}
