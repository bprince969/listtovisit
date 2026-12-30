import { bigint, boolean, int, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { NOW, moment, primaryId, uuid } from "./columns.ts";
import type { PlanId } from "@pt/core";
import { organizations } from "./organizations.ts";

/** Razorpay's own subscription states. */
export type SubscriptionStatus =
  | "created"
  | "authenticated"
  | "active"
  | "pending"
  | "halted"
  | "cancelled"
  | "completed"
  | "expired"
  | "paused";

/** One Razorpay subscription. Changing plan makes a new one that starts when the old one's month ends. */
export const subscriptions = mysqlTable("subscriptions", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  razorpayId: varchar("razorpay_id", { length: 255 }).notNull().unique(),
  plan: text("plan").$type<PlanId>().notNull(),
  seats: int("seats").notNull(),
  amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
  minutesPerMonth: int("minutes_per_month").notNull(),
  status: varchar("status", { length: 255 }).$type<SubscriptionStatus>().notNull().default("created"),

  /** Set when it takes over from another subscription at a later date. */
  startsAt: moment("starts_at"),
  /** Charged when a mid-month upgrade is authorised, and the minutes that come with it. */
  upfrontPaise: bigint("upfront_paise", { mode: "number" }).notNull().default(0),
  bonusMinutes: int("bonus_minutes").notNull().default(0),

  currentEnd: moment("current_end"),
  /** Paid months whose minutes have been added. */
  monthsGranted: int("months_granted").notNull().default(0),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

/** A one-time top-up of calling minutes. */
export const topupOrders = mysqlTable("topup_orders", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  razorpayId: varchar("razorpay_id", { length: 255 }).notNull().unique(),
  minutes: int("minutes").notNull(),
  amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
  paidAt: moment("paid_at"),
  createdAt: moment("created_at").notNull().default(NOW)
});

/** Razorpay needs a plan object per price; `key` is account + plan + amount, so test and live never mix. */
export const razorpayPlans = mysqlTable("razorpay_plans", {
  key: varchar("key", { length: 255 }).primaryKey(),
  razorpayId: text("razorpay_id").notNull(),
  createdAt: moment("created_at").notNull().default(NOW)
});

/** Numbers rented in Sarvam's dashboard. `orgId` is null while a number is free to give out. */
export const callingNumbers = mysqlTable("calling_numbers", {
  id: primaryId(),
  phone: varchar("phone", { length: 255 }).notNull().unique(),
  /** Sarvam connection the number belongs to; null means the default one. */
  connectionId: text("connection_id"),
  orgId: uuid("org_id")
    .unique()
    .references(() => organizations.id, { onDelete: "set null" }),
  createdAt: moment("created_at").notNull().default(NOW)
});

export type CallingNumber = typeof callingNumbers.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type TopupOrder = typeof topupOrders.$inferSelect;
