import { and, eq, ne } from "drizzle-orm";
import { schema, type Database, upsertRow, deleteRows } from "@pt/db";
import { seatLimit } from "../billing/subscriptions.ts";

export async function listTeam(db: Database, orgId: string) {
  return db
    .select({ userId: schema.users.id, email: schema.users.email, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.memberships.userId, schema.users.id))
    .where(eq(schema.memberships.orgId, orgId))
    .orderBy(schema.memberships.createdAt);
}

export type AddTeammateResult = { ok: true } | { ok: false; reason: "NO_SEATS" | "ALREADY_MEMBER" | "IN_ANOTHER_AGENCY" };

/** They join by signing in with this email; there is no separate invitation to accept. */
export async function addTeammate(db: Database, orgId: string, rawEmail: string, role: "ADMIN" | "VIEWER"): Promise<AddTeammateResult> {
  const email = rawEmail.trim().toLowerCase();
  const limit = await seatLimit(db, orgId);
  return db.transaction(async (tx) => {
    // Locked so two requests can't both take the last seat.
    await tx.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, orgId)).for("update");
    const user = await upsertRow(tx, schema.users, { email }, { match: ["email"], set: { email } });
    // One agency per person, as at sign-up.
    const existing = await tx.query.memberships.findFirst({ where: (m, { eq: eqc }) => eqc(m.userId, user!.id) });
    if (existing) return { ok: false as const, reason: existing.orgId === orgId ? ("ALREADY_MEMBER" as const) : ("IN_ANOTHER_AGENCY" as const) };
    const members = await tx.query.memberships.findMany({ where: (m, { eq: eqc }) => eqc(m.orgId, orgId) });
    if (members.length >= limit) return { ok: false as const, reason: "NO_SEATS" as const };
    await tx.insert(schema.memberships).values({ orgId, userId: user!.id, role });
    return { ok: true as const };
  });
}

/** The owner can't be removed. */
export async function removeTeammate(db: Database, orgId: string, userId: string): Promise<boolean> {
  const removed = await deleteRows(db, schema.memberships, and(eq(schema.memberships.orgId, orgId), eq(schema.memberships.userId, userId), ne(schema.memberships.role, "OWNER")));
  return removed > 0;
}
