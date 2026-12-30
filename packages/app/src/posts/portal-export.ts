import { schema, type Database, upsertRow } from "@pt/db";
import { buildPortalExport } from "./content-text.ts";

export async function generatePortalExport(db: Database, postId: string, portal: "ACRES99" | "MAGICBRICKS" | "HOUSING") {
  const post = await db.query.posts.findFirst({ where: (p, { eq: eqc }) => eqc(p.id, postId) });
  if (!post) throw new Error("Post not found");
  const [listing, org] = await Promise.all([
    db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, post.listingId) }),
    db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, post.orgId) })
  ]);
  if (!listing || !org) throw new Error("Post is missing its listing/org");

  const { title, description } = buildPortalExport(portal, listing, org);

  const exportRow = await upsertRow(db, schema.postPortalExports, { postId, portal, title, description }, { match: ["postId", "portal"], set: { title, description } });
  return exportRow;
}
