import { index, mysqlTable, text } from "drizzle-orm/mysql-core";
import { NOW, json, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";
import { listings } from "./listings.ts";
import { leads } from "./leads.ts";

/** One visit to a public property page. `leadId` stays null until the buyer identifies themselves. */
export const listingViews = mysqlTable(
  "listing_views",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id, { onDelete: "cascade" }),
    visitorId: uuid("visitor_id").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    source: text("source").notNull(),
    actions: json("actions").$type<string[]>().notNull().$defaultFn(() => []),
    viewedAt: moment("viewed_at").notNull().default(NOW),
    lastSeenAt: moment("last_seen_at").notNull().default(NOW)
  },
  (table) => [
    index("listing_views_org_listing_viewed_idx").on(table.orgId, table.listingId, table.viewedAt),
    index("listing_views_org_visitor_idx").on(table.orgId, table.visitorId)
  ]
);

export type ListingView = typeof listingViews.$inferSelect;
