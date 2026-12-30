import { boolean, int, longtext, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { NOW, moment, primaryId } from "./columns.ts";

export const organizations = mysqlTable("organizations", {
  id: primaryId(),
  name: text("name").notNull(),
  slug: varchar("slug", { length: 255 }).notNull().unique(),

  callingWindowStart: varchar("calling_window_start", { length: 255 }).notNull().default("09:00"),
  callingWindowEnd: varchar("calling_window_end", { length: 255 }).notNull().default("21:00"),
  visitWindowStart: varchar("visit_window_start", { length: 255 }).notNull().default("09:00"),
  visitWindowEnd: varchar("visit_window_end", { length: 255 }).notNull().default("19:00"),

  voicePricePaisePerMin: int("voice_price_paise_per_min").notNull().default(600),

  closingManagerName: text("closing_manager_name"),
  closingManagerPhone: text("closing_manager_phone"),

  inboundEmailToken: varchar("inbound_email_token", { length: 255 }).notNull().unique(),

  agentPersonaName: varchar("agent_persona_name", { length: 255 }).notNull().default("Priya"),

  /** Follow up with interested buyers by WhatsApp and AI call. Off until the agency turns it on: it spends their money. */
  autoFollowUps: boolean("auto_follow_ups").notNull().default(false),

  /** No free-trial limits, without a subscription. For our own and complimentary accounts. */
  fullAccess: boolean("full_access").notNull().default(false),
  /** Videos made so far, including remade ones. */
  videosMade: int("videos_made").notNull().default(0),

  demoMode: boolean("demo_mode").notNull().default(true),

  // Default branding baked into every generated post image/video (per-post overrides live on
  // post_customizations) — see packages/app/src/posts.
  logoUrl: longtext("logo_url"),
  brandColor: varchar("brand_color", { length: 255 }).notNull().default("#111827"),
  agentDisplayName: text("agent_display_name"),
  agentPhone: text("agent_phone"),
  tagline: text("tagline"),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
