import { mysqlEnum, mysqlTable, text, unique, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";

export const membershipRoleEnum = enumOf([
  "OWNER",
  "ADMIN",
  "CLOSING_MANAGER",
  "VIEWER"
]);

export const users = mysqlTable("users", {
  id: primaryId(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  name: text("name"),
  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export const memberships = mysqlTable(
  "memberships",
  {
    id: primaryId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    role: mysqlEnum("role", membershipRoleEnum.enumValues).notNull().default("VIEWER"),
    createdAt: moment("created_at").notNull().default(NOW)
  },
  (table) => [unique("memberships_user_org_unique").on(table.userId, table.orgId)]
);

/** Magic-link tokens, single use, short expiry. */
export const magicLinks = mysqlTable("magic_links", {
  id: primaryId(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 255 }).notNull().unique(),
  expiresAt: moment("expires_at").notNull(),
  consumedAt: moment("consumed_at"),
  createdAt: moment("created_at").notNull().default(NOW)
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Membership = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
export type MagicLink = typeof magicLinks.$inferSelect;
export type NewMagicLink = typeof magicLinks.$inferInsert;
