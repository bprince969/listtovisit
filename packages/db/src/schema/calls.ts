import { int, longtext, mysqlEnum, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, json, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";
import { leads } from "./leads.ts";

export const callStatusEnum = enumOf([
  "DIALING",
  "IN_PROGRESS",
  "COMPLETED",
  "NO_ANSWER",
  "FAILED"
]);

export const callOutcomeEnum = enumOf([
  "SITE_VISIT_BOOKED",
  "INTERESTED_FOLLOW_UP",
  "CALLBACK_REQUESTED",
  "BUDGET_MISMATCH",
  "NOT_INTERESTED",
  "ALREADY_BOUGHT",
  "WRONG_NUMBER",
  "DO_NOT_CALL",
  "NO_CONVERSATION"
]);

export const calls = mysqlTable("calls", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id")
    .notNull()
    .references(() => leads.id, { onDelete: "cascade" }),

  provider: varchar("provider", { length: 255 }).notNull().default("sarvam"),
  providerCallId: varchar("provider_call_id", { length: 255 }).unique(),

  status: mysqlEnum("status", callStatusEnum.enumValues).notNull().default("DIALING"),
  attempt: int("attempt").notNull(),
  toPhone: text("to_phone").notNull(),

  holdId: uuid("hold_id"),

  dialedAt: moment("dialed_at"),
  answeredAt: moment("answered_at"),
  endedAt: moment("ended_at"),
  durationSeconds: int("duration_seconds"),

  outcome: mysqlEnum("outcome", callOutcomeEnum.enumValues),
  outputs: json("outputs").$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  transcript: longtext("transcript"),
  recordingUrl: longtext("recording_url"),

  chargePaise: int("charge_paise"),
  postCallProcessedAt: moment("post_call_processed_at"),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export type Call = typeof calls.$inferSelect;
export type NewCall = typeof calls.$inferInsert;
