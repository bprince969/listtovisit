import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type Database, upsertRow } from "@pt/db";
import { randomToken, signPayload, verifySignature } from "@pt/core";
import type { MailProvider } from "@pt/integrations";

const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface RequestMagicLinkResult {
  link: string;
}

/** Looks the user up by email (creating one if needed) and issues a single-use magic link. */
export async function requestMagicLink(
  db: Database,
  mail: MailProvider,
  publicBaseUrl: string,
  email: string
): Promise<RequestMagicLinkResult> {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await upsertRow(db, schema.users, { email: normalizedEmail }, { match: ["email"], set: { email: normalizedEmail } });
  if (!user) throw new Error("Failed to create/find user");

  const token = randomToken();
  await db.insert(schema.magicLinks).values({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS)
  });

  const link = `${publicBaseUrl}/api/auth/callback?token=${token}`;
  await mail.sendMagicLink(normalizedEmail, link);
  return { link };
}

export type ConsumeMagicLinkResult = { ok: true; userId: string } | { ok: false; reason: "INVALID_OR_EXPIRED" };

export async function consumeMagicLink(db: Database, token: string): Promise<ConsumeMagicLinkResult> {
  const tokenHash = hashToken(token);
  const link = await db.query.magicLinks.findFirst({ where: (m, { eq: eqc }) => eqc(m.tokenHash, tokenHash) });
  if (!link || link.consumedAt || link.expiresAt.getTime() < Date.now()) {
    return { ok: false, reason: "INVALID_OR_EXPIRED" };
  }
  await db.update(schema.magicLinks).set({ consumedAt: new Date() }).where(eq(schema.magicLinks.id, link.id));
  return { ok: true, userId: link.userId };
}

export interface SessionPayload {
  userId: string;
  issuedAt: number;
}

/** Signed session cookie value: `base64(json).signature` — see docs/decisions.md. */
export function createSessionToken(userId: string, secret: string): string {
  const payload: SessionPayload = { userId, issuedAt: Date.now() };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${signPayload(encoded, secret)}`;
}

export function verifySessionToken(token: string, secret: string): SessionPayload | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature || !verifySignature(encoded, signature, secret)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (Date.now() - payload.issuedAt > SESSION_TTL_MS) return null;
    return payload;
  } catch {
    return null;
  }
}
