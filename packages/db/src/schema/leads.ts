import { int, mysqlEnum, mysqlTable, text, unique, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, json, moment, primaryId, uuid } from "./columns.ts";
import type { FollowUpPlan, LeadQualification } from "@pt/core";
import { organizations } from "./organizations.ts";
import { listings } from "./listings.ts";

export const leadSourceEnum = enumOf([
  "META_LEAD_AD",
  "WHATSAPP",
  "MICROSITE",
  "PORTAL_99ACRES",
  "PORTAL_MAGICBRICKS",
  "PORTAL_HOUSING",
  "PORTAL_OTHER",
  "MANUAL"
]);

export const leadStatusEnum = enumOf([
  "NEW",
  "QUEUED",
  "DIALING",
  "IN_CALL",
  "HOT_SITE_VISIT_BOOKED",
  "WARM_FOLLOW_UP",
  "COLD_BUDGET_MISMATCH",
  "NOT_INTERESTED",
  "UNREACHABLE",
  "DO_NOT_CALL",
  "INVALID_NUMBER"
]);

export interface LeadAttribution {
  campaignId?: string | null;
  adsetId?: string | null;
  adId?: string | null;
  formId?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  portalRef?: string | null;
}

export const leads = mysqlTable(
  "leads",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    listingId: uuid("listing_id").references(() => listings.id, { onDelete: "set null" }),

    name: text("name"),
    phone: varchar("phone", { length: 32 }).notNull(),
    email: text("email"),

    source: mysqlEnum("source", leadSourceEnum.enumValues).notNull(),
    attribution: json("attribution").$type<LeadAttribution>().notNull().$defaultFn(() => ({})),

    status: mysqlEnum("status", leadStatusEnum.enumValues).notNull().default("NEW"),
    qualification: json("qualification").$type<LeadQualification>().notNull().$defaultFn(() => ({})),

    consentAt: moment("consent_at"),
    consentText: text("consent_text"),

    dialAttempts: int("dial_attempts").notNull().default(0),
    nextActionAt: moment("next_action_at"),
    /** Which follow-up plan the lead is on (see @pt/core follow-ups.ts); kept once finished so it isn't repeated. */
    followUpPlan: text("follow_up_plan").$type<FollowUpPlan>(),
    /** Index of the next step in that plan. */
    followUpStep: int("follow_up_step").notNull().default(0),
    /** When the next step is due; null when nothing is scheduled. */
    followUpAt: moment("follow_up_at"),
    lastContactedAt: moment("last_contacted_at"),

    createdAt: moment("created_at").notNull().default(NOW),
    updatedAt: moment("updated_at").notNull().default(NOW)
  },
  (table) => [unique("leads_org_phone_unique").on(table.orgId, table.phone)]
);

export const leadEvents = mysqlTable(
  "lead_events",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    source: varchar("source", { length: 64 }).notNull(),
    sourceRef: varchar("source_ref", { length: 512 }).notNull(),
    payload: json("payload").$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
    createdAt: moment("created_at").notNull().default(NOW)
  },
  (table) => [unique("lead_events_org_source_ref_unique").on(table.orgId, table.source, table.sourceRef)]
);

export const dndNumbers = mysqlTable(
  "dnd_numbers",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    phone: varchar("phone", { length: 32 }).notNull(),
    reason: text("reason"),
    createdAt: moment("created_at").notNull().default(NOW)
  },
  (table) => [unique("dnd_numbers_pk").on(table.orgId, table.phone)]
);

export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type LeadEvent = typeof leadEvents.$inferSelect;
export type NewLeadEvent = typeof leadEvents.$inferInsert;
export type DndNumber = typeof dndNumbers.$inferSelect;
export type NewDndNumber = typeof dndNumbers.$inferInsert;
