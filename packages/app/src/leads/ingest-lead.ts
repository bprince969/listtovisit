import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { schema, type Database, upsertRow, insertIfNew } from "@pt/db";
import { isBlockedFromAutoDial, normalizeIndianMobile } from "@pt/core";
import type { LeadAttribution } from "@pt/db";
import { FOLLOW_UP_CLEARED } from "../follow-ups/schedule.ts";
import { dialJobId } from "../queues/names.ts";
import type { AppQueues } from "../queues/ports.ts";

export type LeadSourceValue = (typeof schema.leadSourceEnum.enumValues)[number];

export interface IngestLeadInput {
  orgId: string;
  rawPhone: string;
  name?: string | null;
  email?: string | null;
  source: LeadSourceValue;
  /** Used for idempotency, scoped per (org, source). Pass the provider's own event/lead id. */
  sourceRef: string;
  listingId?: string | null;
  attribution?: LeadAttribution;
  consentText?: string | null;
  consentAt?: Date | null;
  /** Hold the call back this long, e.g. while we ask the buyer which property they mean. */
  dialDelayMs?: number;
}

export type IngestLeadResult =
  | { outcome: "INVALID_PHONE"; reason: string }
  | { outcome: "DUPLICATE" }
  | { outcome: "INGESTED"; leadId: string; dialed: boolean };

export const REPEAT_CONTACT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/**
 * The single entry point for every lead source (spec 7.1). Must do under 50ms of DB work:
 * one upsert, one idempotent event insert, one optional status update, in a single transaction.
 */
export async function ingestLead(db: Database, queues: AppQueues, input: IngestLeadInput): Promise<IngestLeadResult> {
  const normalized = normalizeIndianMobile(input.rawPhone);
  if (!normalized.ok) {
    return { outcome: "INVALID_PHONE", reason: normalized.reason };
  }
  const phone = normalized.e164;

  const result = await db.transaction(async (tx) => {
    const lead = await upsertRow(tx, schema.leads, {
        orgId: input.orgId,
        phone,
        name: input.name ?? null,
        email: input.email ?? null,
        listingId: input.listingId ?? null,
        source: input.source,
        attribution: input.attribution ?? {},
        consentText: input.consentText ?? null,
        consentAt: input.consentAt ?? null
      }, { match: ["orgId", "phone"], set: {
          // "Keep existing name and email, update the listing" (spec 7.1 step 2).
          name: sql`coalesce(${schema.leads.name}, ${input.name ?? null})`,
          email: sql`coalesce(${schema.leads.email}, ${input.email ?? null})`,
          listingId: input.listingId ?? null,
          updatedAt: new Date()
    } });

    const eventId = randomUUID();
    const isNew = await insertIfNew(tx, schema.leadEvents, {
      id: eventId,
      orgId: input.orgId,
      leadId: lead.id,
      type: "INQUIRY",
      source: input.source,
      sourceRef: input.sourceRef,
      payload: { listingId: input.listingId ?? null, attribution: input.attribution ?? {} }
    });

    if (!isNew) {
      return { duplicate: true as const, lead };
    }

    const [dnd] = await tx
      .select()
      .from(schema.dndNumbers)
      .where(and(eq(schema.dndNumbers.orgId, input.orgId), eq(schema.dndNumbers.phone, phone)))
      .limit(1);

    const recentlyContacted =
      lead.lastContactedAt !== null && Date.now() - lead.lastContactedAt.getTime() < REPEAT_CONTACT_COOLDOWN_MS;

    const blocked = Boolean(dnd) || isBlockedFromAutoDial(lead.status) || recentlyContacted;

    if (blocked) {
      return { duplicate: false as const, lead, dialed: false, eventId };
    }

    await tx.update(schema.leads).set({ status: "QUEUED", ...FOLLOW_UP_CLEARED, updatedAt: new Date() }).where(eq(schema.leads.id, lead.id));

    return { duplicate: false as const, lead, dialed: true, eventId };
  });

  if (result.duplicate) {
    return { outcome: "DUPLICATE" };
  }

  if (result.dialed) {
    // Unique per inquiry: BullMQ silently drops a job whose id it has seen before, which would
    // leave a returning lead QUEUED forever.
    await queues.dial.add(
      { leadId: result.lead.id, orgId: input.orgId, expectedDialAttempts: result.lead.dialAttempts },
      { jobId: dialJobId(`${result.lead.id}_${result.eventId}`), delay: input.dialDelayMs }
    );
  }

  return { outcome: "INGESTED", leadId: result.lead.id, dialed: result.dialed };
}
