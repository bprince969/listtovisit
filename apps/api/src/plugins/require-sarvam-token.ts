import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../env.ts";

export async function requireSarvamToken(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization;
  if (header !== `Bearer ${env.SARVAM_TOOL_TOKEN}`) {
    await reply.code(401).send({ error: "Unauthorized" });
  }
}
