import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type Database, type Organization, insertIfNew } from "@pt/db";
import { FREE_TRIAL_MINUTES, normalizeIndianMobile, randomToken, type Env } from "@pt/core";

import { startPlanMonth } from "../wallet/ledger.ts";

export interface CreateOrganizationInput {
  name: string;
  agentDisplayName?: string | null;
  /** Shown to buyers as the WhatsApp number until the agency connects its own. */
  agentPhone?: string | null;
}

export type CreateOrganizationResult =
  | { ok: true; org: Organization }
  | { ok: false; reason: "ALREADY_IN_ORG" | "INVALID_PHONE" | "NO_USER" };

/** The site address, so kept short and readable. Names with no Latin letters fall back to "agency". */
export function orgSlugBase(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/(^-|-$)/g, "");
  return slug || "agency";
}

/** A new sign-up's own agency, with them as owner. One per person: joining others is by invitation only. */
export async function createOrganizationForUser(
  db: Database,
  env: Pick<Env, "DEFAULT_VOICE_PRICE_PAISE_PER_MIN">,
  userId: string,
  input: CreateOrganizationInput
): Promise<CreateOrganizationResult> {
  let agentPhone: string | null = null;
  if (input.agentPhone?.trim()) {
    const phone = normalizeIndianMobile(input.agentPhone);
    if (!phone.ok) return { ok: false, reason: "INVALID_PHONE" };
    agentPhone = phone.e164;
  }

  return db.transaction(async (tx) => {
    // Locked so a double click can't create two agencies.
    const [user] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).for("update");
    if (!user) return { ok: false as const, reason: "NO_USER" as const };
    const existing = await tx.query.memberships.findFirst({ where: (m, { eq: eqc }) => eqc(m.userId, userId) });
    if (existing) return { ok: false as const, reason: "ALREADY_IN_ORG" as const };

    const base = orgSlugBase(input.name);
    let org: Organization | undefined;
    for (let attempt = 0; !org; attempt++) {
      if (attempt > 5) throw new Error("Could not find a free site address");
      const id = randomUUID();
      const added = await insertIfNew(tx, schema.organizations, {
        id,
        name: input.name.trim(),
        slug: attempt === 0 ? base : `${base}-${randomUUID().slice(0, 4)}`,
        inboundEmailToken: `leads-${randomToken().replace(/[^a-z0-9]/gi, "").slice(0, 16).toLowerCase()}`,
        voicePricePaisePerMin: env.DEFAULT_VOICE_PRICE_PAISE_PER_MIN,
        agentDisplayName: input.agentDisplayName?.trim() || null,
        agentPhone
      });
      if (added) org = await tx.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, id) });
    }
    await tx.insert(schema.memberships).values({ userId, orgId: org.id, role: "OWNER" });
    // Replaced by the first month's minutes when they choose a plan.
    await startPlanMonth(tx, org.id, FREE_TRIAL_MINUTES * org.voicePricePaisePerMin, `trial:${org.id}`);
    return { ok: true as const, org };
  });
}
