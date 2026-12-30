import { mysqlEnum, mysqlTable, text, unique, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";
import { listings } from "./listings.ts";

export const metaPages = mysqlTable("meta_pages", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  pageId: varchar("page_id", { length: 255 }).notNull().unique(),
  encryptedPageToken: text("encrypted_page_token").notNull(),
  createdAt: moment("created_at").notNull().default(NOW)
});

/** Unique per org, so one agency's mapping can never affect another's. */
export const metaLeadForms = mysqlTable(
  "meta_lead_forms",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    formId: varchar("form_id", { length: 191 }).notNull(),
    pageId: text("page_id").notNull(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    createdAt: moment("created_at").notNull().default(NOW)
  },
  (table) => [unique("meta_lead_forms_org_form_unique").on(table.orgId, table.formId)]
);

export const socialPlatformEnum = enumOf(["FACEBOOK", "INSTAGRAM"]);

/**
 * Tracks who we've already sent the "continue on WhatsApp" handoff to, so a lead who sends
 * several DMs in a row (Instagram/Facebook never expose a phone number to call) gets the
 * prompt once per cooldown window rather than on every message.
 */
export const socialDmPrompts = mysqlTable(
  "social_dm_prompts",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    platform: mysqlEnum("platform", socialPlatformEnum.enumValues).notNull(),
    senderId: varchar("sender_id", { length: 191 }).notNull(),
    lastPromptedAt: moment("last_prompted_at").notNull().default(NOW)
  },
  (table) => [unique("social_dm_prompts_org_platform_sender_unique").on(table.orgId, table.platform, table.senderId)]
);

export type MetaPage = typeof metaPages.$inferSelect;
export type NewMetaPage = typeof metaPages.$inferInsert;
export type MetaLeadForm = typeof metaLeadForms.$inferSelect;
export type NewMetaLeadForm = typeof metaLeadForms.$inferInsert;
export type SocialDmPrompt = typeof socialDmPrompts.$inferSelect;
