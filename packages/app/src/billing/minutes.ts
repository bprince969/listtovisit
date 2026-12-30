import { schema, type Database, type Organization } from "@pt/db";
import type { AppQueues } from "../queues/ports.ts";
import { dialJobId } from "../queues/names.ts";

export interface MinutesLeft {
  total: number;
  /** From this month's plan; used first. */
  plan: number;
  topUp: number;
}

export async function getMinutesLeft(db: Database, org: Pick<Organization, "id" | "voicePricePaisePerMin">): Promise<MinutesLeft> {
  const wallet = await db.query.walletAccounts.findFirst({ where: (w, { eq }) => eq(w.orgId, org.id) });
  const toMinutes = (paise: number) => Math.floor(Math.max(0, paise) / org.voicePricePaisePerMin);
  const total = toMinutes(wallet?.balancePaise ?? 0);
  const plan = Math.min(total, toMinutes(wallet?.includedPaise ?? 0));
  return { total, plan, topUp: total - plan };
}

const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

/** Calls buyers whose call was waiting for minutes, unless they have been waiting so long that it would be odd. */
export async function requeueWaitingLeads(db: Database, queues: AppQueues, orgId: string): Promise<number> {
  const since = new Date(Date.now() - STALE_AFTER_MS);
  const waiting = await db.query.leads.findMany({ where: (l, { and, eq, gt }) => and(eq(l.orgId, orgId), eq(l.status, "QUEUED"), gt(l.updatedAt, since)) });
  for (const lead of waiting) {
    await queues.dial.add({ leadId: lead.id, orgId, expectedDialAttempts: lead.dialAttempts }, { jobId: dialJobId(`requeue_${lead.id}_${Date.now()}`) });
  }
  return waiting.length;
}
