import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { credit, debit, newLedgerRef, placeHold, releaseHold, settleHold } from "./ledger.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";

let db: Database;
let orgId: string;

beforeAll(async () => {
  db = createDb(DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  const [org] = await insertRows(db, schema.organizations, { name: `Wallet Test ${randomUUID()}`, slug: `wallet-test-${randomUUID()}`, inboundEmailToken: randomUUID() });
  orgId = org!.id;
});

async function getWallet(id: string) {
  const [wallet] = await db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, id));
  return wallet!;
}

describe("wallet ledger", () => {
  it("credits a top-up and reflects it in the balance", async () => {
    await credit(db, orgId, 10_000_00, "TOPUP", newLedgerRef("topup"));
    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(10_000_00);
  });

  it("is idempotent: crediting the same ref twice only applies once", async () => {
    const ref = newLedgerRef("topup");
    await credit(db, orgId, 5_000_00, "TOPUP", ref);
    await credit(db, orgId, 5_000_00, "TOPUP", ref);
    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(5_000_00);
  });

  it("places a hold, reducing available balance but not the raw balance", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const result = await placeHold(db, orgId, 30_00, newLedgerRef("hold"));
    expect(result.ok).toBe(true);
    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(100_00);
    expect(wallet.heldPaise).toBe(30_00);
  });

  it("refuses a hold larger than the available balance", async () => {
    await credit(db, orgId, 20_00, "TOPUP", newLedgerRef("topup"));
    const result = await placeHold(db, orgId, 50_00, newLedgerRef("hold"));
    expect(result).toEqual({ ok: false, reason: "INSUFFICIENT_BALANCE" });
  });

  it("settleHold releases the hold and debits the actual charge, which may exceed the hold", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const hold = await placeHold(db, orgId, 30_00, newLedgerRef("hold"));
    if (!hold.ok) throw new Error("unreachable");

    await settleHold(db, hold.holdId, 45_00, newLedgerRef("charge"));

    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(55_00); // 100 - 45
    expect(wallet.heldPaise).toBe(0); // hold fully released regardless of overage

    const [holdRow] = await db.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, hold.holdId));
    expect(holdRow!.status).toBe("SETTLED");
  });

  it("settleHold is idempotent: re-processing the same ledgerRef does not double-charge", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const hold = await placeHold(db, orgId, 30_00, newLedgerRef("hold"));
    if (!hold.ok) throw new Error("unreachable");
    const chargeRef = newLedgerRef("charge");

    await settleHold(db, hold.holdId, 30_00, chargeRef);
    await settleHold(db, hold.holdId, 30_00, chargeRef); // simulate a retried post-call job

    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(70_00); // charged exactly once
  });

  it("settleHold with a 0-paise charge (free call) still releases the hold", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const hold = await placeHold(db, orgId, 30_00, newLedgerRef("hold"));
    if (!hold.ok) throw new Error("unreachable");

    await settleHold(db, hold.holdId, 0, newLedgerRef("charge"));
    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(100_00);
    expect(wallet.heldPaise).toBe(0);
  });

  it("releaseHold releases without charging anything", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const hold = await placeHold(db, orgId, 30_00, newLedgerRef("hold"));
    if (!hold.ok) throw new Error("unreachable");

    await releaseHold(db, hold.holdId);
    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(100_00);
    expect(wallet.heldPaise).toBe(0);

    const [holdRow] = await db.select().from(schema.walletHolds).where(eq(schema.walletHolds.id, hold.holdId));
    expect(holdRow!.status).toBe("RELEASED");
  });

  it("debit is idempotent per ref (e.g. a WhatsApp message charge retried by a worker)", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const ref = newLedgerRef("wa-msg");
    await debit(db, orgId, 35, "WHATSAPP_CHARGE", ref);
    await debit(db, orgId, 35, "WHATSAPP_CHARGE", ref);
    const wallet = await getWallet(orgId);
    expect(wallet.balancePaise).toBe(100_00 - 35);
  });

  it("runs concurrent holds safely without over-committing the balance", async () => {
    await credit(db, orgId, 100_00, "TOPUP", newLedgerRef("topup"));
    const results = await Promise.all(
      Array.from({ length: 5 }, () => placeHold(db, orgId, 30_00, newLedgerRef("hold")))
    );
    const succeeded = results.filter((r) => r.ok);
    // Only 3 of 5 concurrent 30-rupee holds can succeed against a 100-rupee balance.
    expect(succeeded).toHaveLength(3);
    const wallet = await getWallet(orgId);
    expect(wallet.heldPaise).toBe(90_00);
  });
});
