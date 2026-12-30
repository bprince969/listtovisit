import { int, mysqlEnum, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, json, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";
import { leads } from "./leads.ts";
import { calls } from "./calls.ts";
import { listings } from "./listings.ts";

export interface TemplateInfo {
  status: "PENDING" | "APPROVED" | "REJECTED";
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
}

export const whatsappAccounts = mysqlTable("whatsapp_accounts", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: "cascade" }),
  wabaId: text("waba_id").notNull(),
  phoneNumberId: varchar("phone_number_id", { length: 255 }).notNull().unique(),
  displayPhone: text("display_phone").notNull(),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  templates: json("templates").$type<Record<string, TemplateInfo>>().notNull().$defaultFn(() => ({})),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export const whatsappMessageKindEnum = enumOf([
  "PROPERTY_PACK",
  "VISIT_CONFIRMATION",
  "MANAGER_ALERT",
  "BROCHURE_DOCUMENT",
  "LOCATION_PIN",
  "FOLLOW_UP",
  "OTHER"
]);

export const whatsappMessageStatusEnum = enumOf([
  "QUEUED",
  "SENT",
  "DELIVERED",
  "READ",
  "FAILED"
]);

export const whatsappMessages = mysqlTable("whatsapp_messages", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id")
    .notNull()
    .references(() => leads.id, { onDelete: "cascade" }),
  callId: uuid("call_id").references(() => calls.id, { onDelete: "set null" }),
  listingId: uuid("listing_id").references(() => listings.id, { onDelete: "set null" }),

  toPhone: text("to_phone").notNull(),
  waMessageId: varchar("wa_message_id", { length: 255 }).unique(),

  kind: mysqlEnum("kind", whatsappMessageKindEnum.enumValues).notNull(),
  template: text("template"),
  category: text("category"),
  status: mysqlEnum("status", whatsappMessageStatusEnum.enumValues).notNull().default("QUEUED"),
  error: text("error"),
  chargePaise: int("charge_paise"),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export type WhatsappAccount = typeof whatsappAccounts.$inferSelect;
export type NewWhatsappAccount = typeof whatsappAccounts.$inferInsert;
export type WhatsappMessage = typeof whatsappMessages.$inferSelect;
export type NewWhatsappMessage = typeof whatsappMessages.$inferInsert;
