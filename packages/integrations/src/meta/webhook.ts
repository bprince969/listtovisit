import { createHmac, timingSafeEqual } from "node:crypto";

/** Verifies Meta's `X-Hub-Signature-256: sha256=<hex>` header over the raw request body. */
export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expectedHex = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const given = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
  const expected = Buffer.from(expectedHex, "hex");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

export interface MetaLeadgenChange {
  pageId: string;
  formId: string;
  leadgenId: string;
}

interface MetaWebhookEntry {
  id: string;
  changes?: Array<{ field: string; value: { form_id?: string; leadgen_id?: string } }>;
}

export interface MetaWebhookBody {
  object: string;
  entry?: MetaWebhookEntry[];
}

export function extractLeadgenChanges(body: MetaWebhookBody): MetaLeadgenChange[] {
  if (body.object !== "page") return [];
  const changes: MetaLeadgenChange[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field === "leadgen" && change.value.leadgen_id && change.value.form_id) {
        changes.push({ pageId: entry.id, formId: change.value.form_id, leadgenId: change.value.leadgen_id });
      }
    }
  }
  return changes;
}
