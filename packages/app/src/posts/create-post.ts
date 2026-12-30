import { schema, type Database, insertRows } from "@pt/db";
import { assertWithinFreeLimit } from "../billing/limits.ts";
import { OWN_MEDIA_TEMPLATE } from "./own-media.ts";
import { getTemplate } from "./templates.ts";
import { buildPostCaption } from "./content-text.ts";

export async function createPost(db: Database, orgId: string, listingId: string, templateId: string) {
  if (templateId !== OWN_MEDIA_TEMPLATE && !getTemplate(templateId)) throw new Error(`Unknown template: ${templateId}`);

  const listing = await db.query.listings.findFirst({ where: (l, { eq: eqc }) => eqc(l.id, listingId) });
  if (!listing || listing.orgId !== orgId) throw new Error("Listing not found for this org");
  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, orgId) });
  if (!org) throw new Error("Org not found");

  await assertWithinFreeLimit(db, orgId, "posts");
  const [post] = await insertRows(db, schema.posts, { orgId, listingId, templateId, status: "DRAFT" });
  if (!post) throw new Error("Failed to create post");

  await db.insert(schema.postCustomizations).values({
    postId: post.id,
    data: { textOverrides: {}, detailFields: ["price", "configurations"], hiddenLayers: [], slideOrder: [] }
  });

  const caption = buildPostCaption(listing, org);
  await db.insert(schema.postChannels).values([
    { postId: post.id, channel: "INSTAGRAM", enabled: false, caption, status: "DISABLED" },
    { postId: post.id, channel: "FACEBOOK", enabled: false, caption, status: "DISABLED" },
    // YouTube's "caption" doubles as the video description; title is its own short field.
    { postId: post.id, channel: "YOUTUBE", enabled: false, caption, title: listing.projectName, status: "DISABLED" }
  ]);

  return post;
}
