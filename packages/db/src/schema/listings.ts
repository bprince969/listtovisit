import { bigint, boolean, double, int, longtext, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { NOW, json, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";

export const listings = mysqlTable("listings", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  slug: varchar("slug", { length: 255 }).notNull().unique(),

  projectName: text("project_name").notNull(),
  city: text("city").notNull(),
  locality: text("locality").notNull(),
  configurations: json("configurations").$type<string[]>().notNull().$defaultFn(() => []),

  // bigint, not integer: int32 tops out around ₹21 Cr in paise, too low for luxury listings.
  priceMinPaise: bigint("price_min_paise", { mode: "number" }).notNull(),
  priceMaxPaise: bigint("price_max_paise", { mode: "number" }).notNull(),

  carpetAreaMinSqft: int("carpet_area_min_sqft"),
  carpetAreaMaxSqft: int("carpet_area_max_sqft"),

  reraNumber: text("rera_number"),
  lat: double("lat"),
  lng: double("lng"),
  address: text("address").notNull(),

  brochureUrl: longtext("brochure_url"),
  tourUrl: longtext("tour_url"),
  photoUrls: json("photo_urls").$type<string[]>().notNull().$defaultFn(() => []),
  highlights: json("highlights").$type<string[]>().notNull().$defaultFn(() => []),

  active: boolean("active").notNull().default(true),
  // Set when the property is sold (which also makes it inactive); null for available or just hidden.
  soldAt: moment("sold_at"),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export type Listing = typeof listings.$inferSelect;
export type NewListing = typeof listings.$inferInsert;
