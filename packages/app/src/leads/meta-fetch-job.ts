import type { Database } from "@pt/db";
import { decryptSecret } from "@pt/core";
import type { MetaLeadsProvider } from "@pt/integrations";
import type { MetaFetchLeadJobData } from "../queues/jobs.ts";
import type { AppQueues } from "../queues/ports.ts";
import { ingestLead } from "./ingest-lead.ts";
import { buildMetaLeadIngestInput } from "./sources.ts";

export type MetaFetchLeadResult =
  | { outcome: "NO_PAGE_TOKEN" }
  | { outcome: "NO_LISTING_MAPPING_BUT_INGESTED"; leadId?: string }
  | { outcome: "INGESTED"; leadId?: string }
  | { outcome: "INVALID_PHONE"; reason: string }
  | { outcome: "DUPLICATE" };

/** Handles a `meta-fetch-lead` job: fetches the lead from the Graph API, then runs it through ingestLead. */
export async function processMetaFetchLeadJob(
  db: Database,
  queues: AppQueues,
  metaLeads: MetaLeadsProvider,
  tokenEncryptionKey: string,
  job: MetaFetchLeadJobData
): Promise<MetaFetchLeadResult> {
  const page = await db.query.metaPages.findFirst({ where: (p, { eq }) => eq(p.pageId, job.pageId) });
  if (!page) return { outcome: "NO_PAGE_TOKEN" };

  const pageAccessToken = decryptSecret(page.encryptedPageToken, tokenEncryptionKey);
  const details = await metaLeads.fetchLead(job.leadgenId, pageAccessToken);

  const form = await db.query.metaLeadForms.findFirst({ where: (f, { and, eq }) => and(eq(f.orgId, job.orgId), eq(f.formId, details.formId)) });
  const listingId = form?.listingId ?? null;

  const result = await ingestLead(db, queues, buildMetaLeadIngestInput(job.orgId, listingId, details));

  if (result.outcome === "INVALID_PHONE") return result;
  if (result.outcome === "DUPLICATE") return result;
  if (!listingId) return { outcome: "NO_LISTING_MAPPING_BUT_INGESTED", leadId: result.leadId };
  return { outcome: "INGESTED", leadId: result.leadId };
}
