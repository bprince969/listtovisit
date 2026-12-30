import { schema, type Database } from "@pt/db";

export type Role = (typeof schema.membershipRoleEnum.enumValues)[number];

export async function listMembershipsForUser(db: Database, userId: string) {
  return db.query.memberships.findMany({
    where: (m, { eq: eqc }) => eqc(m.userId, userId),
    orderBy: (r, { asc: up }) => [up(r.createdAt)]
  });
}

export async function getMembership(db: Database, userId: string, orgId: string) {
  return db.query.memberships.findFirst({
    where: (m, { and, eq: eqc }) => and(eqc(m.userId, userId), eqc(m.orgId, orgId))
  });
}

const ROLE_RANK: Record<Role, number> = { VIEWER: 0, CLOSING_MANAGER: 1, ADMIN: 2, OWNER: 3 };

export function hasAtLeastRole(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}
