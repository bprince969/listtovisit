import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type CallingNumber, type Database, updateRows, insertIfNew } from "@pt/db";

/**
 * Gives a paying agency its own calling number from the ones we have rented. Safe to repeat. Null
 * if none are free: calls then go out from the shared number until one is added.
 */
export async function assignCallingNumber(db: Database, orgId: string): Promise<CallingNumber | null> {
  return db.transaction(async (tx) => {
    // Locked so the same agency can't be given two.
    await tx.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, orgId)).for("update");
    const existing = await tx.query.callingNumbers.findFirst({ where: (n, { eq: eqc }) => eqc(n.orgId, orgId) });
    if (existing) return existing;
    const [free] = await tx
      .select()
      .from(schema.callingNumbers)
      .where(isNull(schema.callingNumbers.orgId))
      .orderBy(asc(schema.callingNumbers.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!free) return null;
    const [assigned] = await updateRows(tx, schema.callingNumbers, { orgId }, eq(schema.callingNumbers.id, free.id));
    return assigned!;
  });
}

/** Paying agencies still on the shared number, longest-waiting first. */
export async function agenciesWithoutNumber(db: Database): Promise<Array<{ orgId: string; name: string }>> {
  const rows = await db
    .select({ orgId: schema.organizations.id, name: schema.organizations.name })
    .from(schema.subscriptions)
    .innerJoin(schema.organizations, eq(schema.subscriptions.orgId, schema.organizations.id))
    .leftJoin(schema.callingNumbers, eq(schema.callingNumbers.orgId, schema.organizations.id))
    .where(and(inArray(schema.subscriptions.status, ["active", "pending"]), isNull(schema.callingNumbers.id)))
    .orderBy(asc(schema.subscriptions.createdAt));
  return [...new Map(rows.map((r) => [r.orgId, r])).values()];
}

/** Adds a number rented in Sarvam's dashboard, and hands it straight to an agency that is waiting. */
export async function addCallingNumber(db: Database, phone: string, connectionId: string | null): Promise<{ ok: boolean; assignedTo: string | null }> {
  const added = await insertIfNew(db, schema.callingNumbers, { phone, connectionId });
  if (!added) return { ok: false, assignedTo: null };
  const [waiting] = await agenciesWithoutNumber(db);
  if (!waiting) return { ok: true, assignedTo: null };
  return { ok: true, assignedTo: (await assignCallingNumber(db, waiting.orgId)) ? waiting.name : null };
}
