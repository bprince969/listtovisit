import type { FastifyReply, FastifyRequest } from "fastify";
import { verifySessionToken } from "@pt/app";
import { env } from "../env.ts";

export const SESSION_COOKIE_NAME = "pt_session";
const SECURE = env.WEB_PUBLIC_BASE_URL.startsWith("https:") ? "; Secure" : "";

export function getUserIdFromRequest(req: FastifyRequest): string | null {
  const raw = req.headers.cookie
    ?.split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${SESSION_COOKIE_NAME}=`))
    ?.slice(SESSION_COOKIE_NAME.length + 1);
  if (!raw) return null;
  const payload = verifySessionToken(decodeURIComponent(raw), env.TOKEN_ENCRYPTION_KEY);
  return payload?.userId ?? null;
}

export async function requireSession(req: FastifyRequest, reply: FastifyReply): Promise<string | undefined> {
  const userId = getUserIdFromRequest(req);
  if (!userId) {
    await reply.code(401).send({ error: "Not signed in" });
    return undefined;
  }
  return userId;
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  const maxAgeSeconds = 30 * 24 * 60 * 60;
  reply.header(
    "set-cookie",
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${SECURE}`
  );
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header("set-cookie", `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SECURE}`);
}
