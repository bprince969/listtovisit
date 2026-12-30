import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../env.ts";

export async function requireAdminKey(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers["x-admin-api-key"];
  if (header !== env.ADMIN_API_KEY) {
    await reply.code(401).send({ error: "Unauthorized" });
  }
}
