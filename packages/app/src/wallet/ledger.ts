import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type Database, type Organization, type Transaction, insertIfNew, insertRows } from "@pt/db";
import type { Env, Paise } from "@pt/core";

export type Tx = Transaction;

async function lockWallet(tx: Tx, orgId: string) {
  const lock = () => tx.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, orgId)).for("update");
  // Locked before trying to create it: a refused insert keeps a lighter lock on the row, and two
  // calls charging the same wallet would then block each other.
  const [existing] = await lock();
  if (existing) return existing;
  await insertIfNew(tx, schema.walletAccounts, { orgId });
  const [created] = await lock();
  if (!created) throw new Error(`Wallet account for org ${orgId} could not be created or locked`);
  return created;
}

/** Whether a call could be placed right now. Only for wording: placeHold is what actually decides. */
export async function hasBalanceForCall(db: Database, org: Pick<Organization, "id" | "voicePricePaisePerMin">): Promise<boolean> {
  return hasBalance(db, org.id, org.voicePricePaisePerMin);
}

/** How much to reserve for a call: the usual hold, or whatever is left if less, so the last minutes can be used. */
export async function callHoldPaise(db: Database, org: Pick<Organization, "id" | "voicePricePaisePerMin">, env: Pick<Env, "CALL_HOLD_MINUTES">): Promise<Paise> {
  const wallet = await db.query.walletAccounts.findFirst({ where: (w, { eq: eqc }) => eqc(w.orgId, org.id) });
  const minutesLeft = Math.floor(((wallet?.balancePaise ?? 0) - (wallet?.heldPaise ?? 0)) / org.voicePricePaisePerMin);
  return org.voicePricePaisePerMin * Math.max(1, Math.min(env.CALL_HOLD_MINUTES, minutesLeft));
}

export async function hasBalance(db: Database, orgId: string, amountPaise: Paise): Promise<boolean> {
  const wallet = await db.query.walletAccounts.findFirst({ where: (w, { eq: eqc }) => eqc(w.orgId, orgId) });
  return Boolean(wallet && wallet.balancePaise - wallet.heldPaise >= amountPaise);
}

export type PlaceHoldResult = { ok: true; holdId: string } | { ok: false; reason: "INSUFFICIENT_BALANCE" };

/** Reserves `amountPaise` against the org's available balance (balance - already-held). */
export async function placeHold(db: Database, orgId: string, amountPaise: Paise, ref: string): Promise<PlaceHoldResult> {
  return db.transaction(async (tx) => {
    const wallet = await lockWallet(tx, orgId);
    const available = wallet.balancePaise - wallet.heldPaise;
    if (available < amountPaise) {
      return { ok: false, reason: "INSUFFICIENT_BALANCE" };
    }
    const [hold] = await insertRows(tx, schema.walletHolds, { orgId, amountPaise, ref, status: "ACTIVE" });
    await tx
      .update(schema.walletAccounts)
      .set({ heldPaise: wallet.heldPaise + amountPaise, updatedAt: new Date() })
      .where(eq(schema.walletAccounts.orgId, orgId));
    return { ok: true, holdId: hold!.id };
  });
}

/**
 * Releases a hold without charging anything — used when a call never happened
 * (e.g. calling-window deferral never reached dialing, or the hold's call failed outright).
 */
export async function releaseHold(db: Database, holdId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [hold] = await tx.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, holdId));
    if (!hold || hold.status !== "ACTIVE") return; // idempotent: already resolved

    const wallet = await lockWallet(tx, hold.orgId);
    await tx
      .update(schema.walletAccounts)
      .set({ heldPaise: Math.max(0, wallet.heldPaise - hold.amountPaise), updatedAt: new Date() })
      .where(eq(schema.walletAccounts.orgId, hold.orgId));
    await tx
      .update(schema.walletHolds)
      .set({ status: "RELEASED", resolvedAt: new Date() })
      .where(eq(schema.walletHolds.id, holdId));
  });
}

/**
 * Releases the hold and debits the actual charge (which may exceed the hold amount — a call
 * can run long). Idempotent: re-processing the same `ledgerRef` is a no-op (spec 7.4 "idempotent
 * re-processing").
 */
export async function settleHold(
  db: Database,
  holdId: string,
  actualChargePaise: Paise,
  ledgerRef: string,
  description?: string
): Promise<void> {
  await db.transaction(async (tx) => {
    const [existingEntry] = await tx
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.ref, ledgerRef));
    if (existingEntry) return; // already settled by an earlier (possibly retried) run

    const [hold] = await tx.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, holdId));
    if (!hold) throw new Error(`Wallet hold ${holdId} not found`);

    const wallet = await lockWallet(tx, hold.orgId);

    const newBalance = wallet.balancePaise - actualChargePaise;
    const newHeld = hold.status === "ACTIVE" ? Math.max(0, wallet.heldPaise - hold.amountPaise) : wallet.heldPaise;

    await tx
      .update(schema.walletAccounts)
      .set({ balancePaise: newBalance, includedPaise: Math.max(0, wallet.includedPaise - actualChargePaise), heldPaise: newHeld, updatedAt: new Date() })
      .where(eq(schema.walletAccounts.orgId, hold.orgId));

    if (hold.status === "ACTIVE") {
      await tx
        .update(schema.walletHolds)
        .set({ status: "SETTLED", resolvedAt: new Date() })
        .where(eq(schema.walletHolds.id, holdId));
    }

    await tx.insert(schema.ledgerEntries).values({
      orgId: hold.orgId,
      type: "CALL_CHARGE",
      amountPaise: -actualChargePaise,
      balanceAfterPaise: newBalance,
      ref: ledgerRef,
      description: description ?? null
    });
  });
}

/** A direct debit not tied to a hold, e.g. a correction. Idempotent per `ref`. */
export async function debit(
  db: Database,
  orgId: string,
  amountPaise: Paise,
  type: (typeof schema.ledgerEntryTypeEnum.enumValues)[number],
  ref: string,
  description?: string
): Promise<void> {
  await db.transaction(async (tx) => {
    const [existingEntry] = await tx.select().from(schema.ledgerEntries).where(eq(schema.ledgerEntries.ref, ref));
    if (existingEntry) return;

    const wallet = await lockWallet(tx, orgId);
    const newBalance = wallet.balancePaise - amountPaise;
    await tx
      .update(schema.walletAccounts)
      .set({ balancePaise: newBalance, includedPaise: Math.max(0, wallet.includedPaise - amountPaise), updatedAt: new Date() })
      .where(eq(schema.walletAccounts.orgId, orgId));
    await tx.insert(schema.ledgerEntries).values({
      orgId,
      type,
      amountPaise: -amountPaise,
      balanceAfterPaise: newBalance,
      ref,
      description: description ?? null
    });
  });
}

/** A credit, e.g. a manual top-up. Idempotent per `ref`. */
export async function credit(
  db: Database,
  orgId: string,
  amountPaise: Paise,
  type: (typeof schema.ledgerEntryTypeEnum.enumValues)[number],
  ref: string,
  description?: string
): Promise<void> {
  await db.transaction(async (tx) => {
    const [existingEntry] = await tx.select().from(schema.ledgerEntries).where(eq(schema.ledgerEntries.ref, ref));
    if (existingEntry) return;

    const wallet = await lockWallet(tx, orgId);
    const newBalance = wallet.balancePaise + amountPaise;
    await tx
      .update(schema.walletAccounts)
      .set({ balancePaise: newBalance, updatedAt: new Date() })
      .where(eq(schema.walletAccounts.orgId, orgId));
    await tx.insert(schema.ledgerEntries).values({
      orgId,
      type,
      amountPaise,
      balanceAfterPaise: newBalance,
      ref,
      description: description ?? null
    });
  });
}

async function alreadyRecorded(tx: Tx, ref: string): Promise<boolean> {
  return Boolean(await tx.query.ledgerEntries.findFirst({ where: (l, { eq: eqc }) => eqc(l.ref, ref) }));
}

/** A new paid month: whatever is left of last month's plan minutes goes, and this month's arrive. Idempotent per `ref`. */
export async function startPlanMonth(tx: Tx, orgId: string, amountPaise: Paise, ref: string): Promise<void> {
  const wallet = await lockWallet(tx, orgId);
  if (await alreadyRecorded(tx, ref)) return;
  const afterExpiry = await expireLocked(tx, wallet, `${ref}:expiry`);
  await addIncluded(tx, orgId, afterExpiry, amountPaise, ref, "Plan minutes");
}

/** Extra plan minutes for a mid-month upgrade. Idempotent per `ref`. */
export async function addPlanMinutes(tx: Tx, orgId: string, amountPaise: Paise, ref: string): Promise<void> {
  const wallet = await lockWallet(tx, orgId);
  if (await alreadyRecorded(tx, ref)) return;
  await addIncluded(tx, orgId, wallet, amountPaise, ref, "Plan upgrade");
}

/** The subscription ended: plan minutes go, top-up minutes stay. */
export async function expirePlanMinutes(tx: Tx, orgId: string, ref: string): Promise<void> {
  const wallet = await lockWallet(tx, orgId);
  if (await alreadyRecorded(tx, ref)) return;
  await expireLocked(tx, wallet, ref);
}

type Balances = { balancePaise: number; includedPaise: number };

async function addIncluded(tx: Tx, orgId: string, wallet: Balances, amountPaise: Paise, ref: string, description: string): Promise<void> {
  const balancePaise = wallet.balancePaise + amountPaise;
  // A call that ran past the last minute left the balance below zero; that comes out of the new minutes.
  const includedPaise = Math.max(0, Math.min(balancePaise, wallet.includedPaise + amountPaise));
  await tx.update(schema.walletAccounts).set({ balancePaise, includedPaise, updatedAt: new Date() }).where(eq(schema.walletAccounts.orgId, orgId));
  await tx.insert(schema.ledgerEntries).values({ orgId, type: "PLAN_MINUTES", amountPaise, balanceAfterPaise: balancePaise, ref, description });
}

async function expireLocked(tx: Tx, wallet: typeof schema.walletAccounts.$inferSelect, ref: string): Promise<Balances> {
  if (wallet.includedPaise <= 0) return { balancePaise: wallet.balancePaise, includedPaise: 0 };
  const balancePaise = wallet.balancePaise - wallet.includedPaise;
  await tx.update(schema.walletAccounts).set({ balancePaise, includedPaise: 0, updatedAt: new Date() }).where(eq(schema.walletAccounts.orgId, wallet.orgId));
  await tx.insert(schema.ledgerEntries).values({ orgId: wallet.orgId, type: "PLAN_EXPIRY", amountPaise: -wallet.includedPaise, balanceAfterPaise: balancePaise, ref, description: "Unused plan minutes" });
  return { balancePaise, includedPaise: 0 };
}

export function newLedgerRef(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}
