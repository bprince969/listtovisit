import { and, desc, eq, inArray } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { normalizeIndianMobile } from "@pt/core";

export interface SarvamCallIdentifiers {
  interactionId?: string | null;
  callRef?: string | null;
  phone?: string | null;
}

/**
 * Resolves a Sarvam webhook/tool request to one of our `calls` rows: first by Sarvam's own
 * interaction id, then by the `call_ref` we gave it (our call id), then by the latest open
 * call to that phone number (spec 7.3).
 */
export async function resolveCall(db: Database, ids: SarvamCallIdentifiers) {
  if (ids.interactionId) {
    const byInteraction = await db.query.calls.findFirst({
      where: (c, { eq: eqc }) => eqc(c.providerCallId, ids.interactionId!)
    });
    if (byInteraction) return byInteraction;
  }

  if (ids.callRef) {
    const byRef = await db.query.calls.findFirst({ where: (c, { eq: eqc }) => eqc(c.id, ids.callRef!) });
    if (byRef) return byRef;
  }

  if (ids.phone) {
    // Sarvam may send the number without the "+" or country code; calls store it as +91...
    const normalized = normalizeIndianMobile(ids.phone);
    const phone = normalized.ok ? normalized.e164 : ids.phone;
    const [latestOpen] = await db
      .select()
      .from(schema.calls)
      .where(and(eq(schema.calls.toPhone, phone), inArray(schema.calls.status, ["DIALING", "IN_PROGRESS"])))
      .orderBy(desc(schema.calls.createdAt))
      .limit(1);
    if (latestOpen) return latestOpen;
  }

  return null;
}
