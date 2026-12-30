import { mysqlEnum, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";
import { leads } from "./leads.ts";
import { listings } from "./listings.ts";
import { calls } from "./calls.ts";

export const siteVisitStatusEnum = enumOf([
  "SCHEDULED",
  "CONFIRMED",
  "COMPLETED",
  "NO_SHOW",
  "CANCELLED"
]);

export const siteVisits = mysqlTable("site_visits", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id")
    .notNull()
    .references(() => leads.id, { onDelete: "cascade" }),
  listingId: uuid("listing_id")
    .notNull()
    .references(() => listings.id, { onDelete: "cascade" }),
  callId: uuid("call_id").references(() => calls.id, { onDelete: "set null" }),

  scheduledAt: moment("scheduled_at").notNull(),
  status: mysqlEnum("status", siteVisitStatusEnum.enumValues).notNull().default("SCHEDULED"),
  bookedVia: varchar("booked_via", { length: 255 }).notNull().default("AI_CALL"),
  notes: text("notes"),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export type SiteVisit = typeof siteVisits.$inferSelect;
export type NewSiteVisit = typeof siteVisits.$inferInsert;
