import { boolean, int, longtext, mysqlEnum, mysqlTable, text, unique } from "drizzle-orm/mysql-core";
import { NOW, enumOf, json, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";
import { listings } from "./listings.ts";

export const postStatusEnum = enumOf([
  "DRAFT",
  "GENERATING",
  "READY",
  "PUBLISHING",
  "PUBLISHED",
  "FAILED"
]);

export const postAssetKindEnum = enumOf(["SOURCE_PHOTO", "PROCESSED_IMAGE", "VIDEO"]);

export const postChannelEnum = enumOf(["INSTAGRAM", "FACEBOOK", "YOUTUBE"]);

export const postChannelStatusEnum = enumOf([
  "DISABLED",
  "PENDING",
  "PUBLISHING",
  "PUBLISHED",
  "FAILED"
]);

export const listingPortalEnum = enumOf(["ACRES99", "MAGICBRICKS", "HOUSING"]);

export const socialAccountProviderEnum = enumOf(["META_PAGE", "INSTAGRAM", "YOUTUBE"]);

export const posts = mysqlTable("posts", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  listingId: uuid("listing_id")
    .notNull()
    .references(() => listings.id, { onDelete: "cascade" }),
  templateId: text("template_id").notNull(),
  status: mysqlEnum("status", postStatusEnum.enumValues).notNull().default("DRAFT"),
  // 0-100, updated as generatePostAssets works through each image/video step — purely a progress
  // indicator for the dashboard, not used for any control-flow decision.
  progress: int("progress").notNull().default(0),
  generateImages: boolean("generate_images").notNull().default(true),
  generateVideo: boolean("generate_video").notNull().default(false),
  scheduledAt: moment("scheduled_at"),
  error: text("error"),
  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

/** The user's edits layered on top of a template's defaults — see packages/app/src/posts/templates.ts. */
export interface PostCustomizationData {
  /** Keyed by TemplateLayer.role (e.g. "headline", "subheadline") -> replacement text. */
  textOverrides: Record<string, string>;
  /** Which of the template's details-block fields to show (e.g. "price", "configurations"). */
  detailFields: string[];
  /** Layer roles (e.g. "headline", "subheadline", "badge") to omit entirely from the render —
   * lets the user remove a layer rather than just blank its text. Older rows predate this field
   * and won't have the key at all; always read it as `?? []`, never assume it's present. */
  hiddenLayers?: string[];
  brandingOverride?: {
    logoUrl?: string;
    brandColor?: string;
    agentDisplayName?: string;
    agentPhone?: string;
  } | null;
  /** Ordered post_asset ids (kind=SOURCE_PHOTO) mapped onto the template's slide slots. */
  slideOrder: string[];
  musicTrackId?: string | null;
}

export const postCustomizations = mysqlTable("post_customizations", {
  id: primaryId(),
  postId: uuid("post_id")
    .notNull()
    .references(() => posts.id, { onDelete: "cascade" })
    .unique(),
  data: json("data")
    .$type<PostCustomizationData>()
    .notNull()
    .$defaultFn(() => ({ textOverrides: {}, detailFields: [], slideOrder: [] })),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export const postAssets = mysqlTable("post_assets", {
  id: primaryId(),
  postId: uuid("post_id")
    .notNull()
    .references(() => posts.id, { onDelete: "cascade" }),
  kind: mysqlEnum("kind", postAssetKindEnum.enumValues).notNull(),
  url: longtext("url").notNull(),
  aspectRatio: text("aspect_ratio"),
  sortOrder: int("sort_order").notNull().default(0),
  createdAt: moment("created_at").notNull().default(NOW)
});

export const postChannels = mysqlTable(
  "post_channels",
  {
    id: primaryId(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    channel: mysqlEnum("channel", postChannelEnum.enumValues).notNull(),
    enabled: boolean("enabled").notNull().default(false),
    caption: text("caption"),
    // YouTube only: its video needs a short title distinct from the (long) description, which
    // `caption` doubles as for that channel. Null/unused for INSTAGRAM/FACEBOOK.
    title: text("title"),
    status: mysqlEnum("status", postChannelStatusEnum.enumValues).notNull().default("DISABLED"),
    externalPostId: text("external_post_id"),
    publishedAt: moment("published_at"),
    error: text("error"),
    createdAt: moment("created_at").notNull().default(NOW),
    updatedAt: moment("updated_at").notNull().default(NOW)
  },
  (table) => [unique("post_channels_post_channel_unique").on(table.postId, table.channel)]
);

export const postPortalExports = mysqlTable(
  "post_portal_exports",
  {
    id: primaryId(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    portal: mysqlEnum("portal", listingPortalEnum.enumValues).notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    createdAt: moment("created_at").notNull().default(NOW)
  },
  (table) => [unique("post_portal_exports_post_portal_unique").on(table.postId, table.portal)]
);

/** Generalizes meta_pages to cover Instagram Business accounts and YouTube channels too. */
export const socialAccounts = mysqlTable(
  "social_accounts",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: mysqlEnum("provider", socialAccountProviderEnum.enumValues).notNull(),
    externalAccountId: text("external_account_id").notNull(),
    displayName: text("display_name"),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    // YouTube (Google OAuth) only: access tokens expire in ~1h, so publish always refreshes
    // first using this. Null for META_PAGE/INSTAGRAM, whose Page tokens are long-lived.
    encryptedRefreshToken: text("encrypted_refresh_token"),
    connectedAt: moment("connected_at").notNull().default(NOW)
  },
  (table) => [unique("social_accounts_org_provider_unique").on(table.orgId, table.provider)]
);

/**
 * A small, self-hosted library of music for slideshow videos — not a live integration. Tracks
 * are downloaded once from Meta's Sound Collection (free for content posted on FB/Instagram,
 * per its own terms) and re-hosted via StorageProvider; see docs/verify.md. Empty by default.
 */
export const musicTracks = mysqlTable("music_tracks", {
  id: primaryId(),
  title: text("title").notNull(),
  moodTag: text("mood_tag").notNull(),
  fileUrl: longtext("file_url").notNull(),
  allowedChannels: json("allowed_channels").$type<string[]>().notNull().$defaultFn(() => []),
  createdAt: moment("created_at").notNull().default(NOW)
});

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type PostCustomization = typeof postCustomizations.$inferSelect;
export type PostAsset = typeof postAssets.$inferSelect;
export type NewPostAsset = typeof postAssets.$inferInsert;
export type PostChannel = typeof postChannels.$inferSelect;
export type PostPortalExport = typeof postPortalExports.$inferSelect;
export type SocialAccount = typeof socialAccounts.$inferSelect;
export type NewSocialAccount = typeof socialAccounts.$inferInsert;
export type MusicTrack = typeof musicTracks.$inferSelect;
