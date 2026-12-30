import { bigint, mysqlEnum, mysqlTable, text, unique, varchar } from "drizzle-orm/mysql-core";
import { NOW, enumOf, moment, primaryId, uuid } from "./columns.ts";
import { organizations } from "./organizations.ts";

export const walletAccounts = mysqlTable("wallet_accounts", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: "cascade" }),
  balancePaise: bigint("balance_paise", { mode: "number" }).notNull().default(0),
  /** The part of the balance that came with the plan: used first, and gone when the month ends. */
  includedPaise: bigint("included_paise", { mode: "number" }).notNull().default(0),
  heldPaise: bigint("held_paise", { mode: "number" }).notNull().default(0),

  createdAt: moment("created_at").notNull().default(NOW),
  updatedAt: moment("updated_at").notNull().default(NOW)
});

export const ledgerEntryTypeEnum = enumOf([
  "TOPUP",
  "CALL_CHARGE",
  "WHATSAPP_CHARGE",
  "ADJUSTMENT",
  "REFUND",
  "PLAN_MINUTES",
  "PLAN_EXPIRY"
]);

export const ledgerEntries = mysqlTable(
  "ledger_entries",
  {
    id: primaryId(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    type: mysqlEnum("type", ledgerEntryTypeEnum.enumValues).notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    balanceAfterPaise: bigint("balance_after_paise", { mode: "number" }).notNull(),
    ref: varchar("ref", { length: 255 }).notNull(),
    description: text("description"),
    createdAt: moment("created_at").notNull().default(NOW)
  },
  (table) => [unique("ledger_entries_type_ref_unique").on(table.type, table.ref)]
);

export const walletHoldStatusEnum = enumOf(["ACTIVE", "SETTLED", "RELEASED"]);

export const walletHolds = mysqlTable("wallet_holds", {
  id: primaryId(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
  status: mysqlEnum("status", walletHoldStatusEnum.enumValues).notNull().default("ACTIVE"),
  ref: varchar("ref", { length: 255 }).notNull(),

  createdAt: moment("created_at").notNull().default(NOW),
  resolvedAt: moment("resolved_at")
});

export type WalletAccount = typeof walletAccounts.$inferSelect;
export type NewWalletAccount = typeof walletAccounts.$inferInsert;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type NewLedgerEntry = typeof ledgerEntries.$inferInsert;
export type WalletHold = typeof walletHolds.$inferSelect;
export type NewWalletHold = typeof walletHolds.$inferInsert;
