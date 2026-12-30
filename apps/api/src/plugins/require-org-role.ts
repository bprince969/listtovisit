import type { FastifyReply, FastifyRequest } from "fastify";
import { getMembership, hasAtLeastRole, type Role } from "@pt/app";
import type { AppContext } from "../context.ts";
import { getUserIdFromRequest } from "./session.ts";

export async function requireOrgRole(
  req: FastifyRequest,
  reply: FastifyReply,
  ctx: AppContext,
  orgId: string,
  minimum: Role
): Promise<string | null> {
  const userId = getUserIdFromRequest(req);
  if (!userId) {
    await reply.code(401).send({ error: "Not signed in" });
    return null;
  }
  const membership = await getMembership(ctx.db, userId, orgId);
  if (!membership || !hasAtLeastRole(membership.role, minimum)) {
    await reply.code(403).send({ error: "Forbidden" });
    return null;
  }
  return userId;
}
