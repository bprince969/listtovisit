import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { encryptSecret } from "@pt/core";
import { FakeMetaLeadsProvider } from "@pt/integrations";
import { InMemoryQueue } from "../queues/in-memory.ts";
import type { AppQueues } from "../queues/ports.ts";
import { mapLeadForm } from "./map-lead-form.ts";
import { processMetaFetchLeadJob } from "./meta-fetch-job.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";

let db: Database;
beforeAll(() => {
  db = createDb(DATABASE_URL);
});
afterAll(async () => {
  await closeDb();
});

async function createAgency() {
  const [org] = await insertRows(db, schema.organizations, { name: "Form Org", slug: `form-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
  const [listing] = await insertRows(db, schema.listings, { orgId: org!.id, slug: `l-${randomUUID()}`, projectName: "P", city: "Pune", locality: "Baner", priceMinPaise: 1, priceMaxPaise: 2, address: "A" });
  const pageId = `page-${randomUUID()}`;
  await db.insert(schema.metaPages).values({ orgId: org!.id, pageId, encryptedPageToken: encryptSecret("t", TOKEN_KEY) });
  return { orgId: org!.id, listingId: listing!.id, pageId };
}

describe("mapping a Meta lead form to a listing", () => {
  it("keeps each agency's leads on its own listing when both map the same form", async () => {
    const agencies = [await createAgency(), await createAgency()];
    const formId = `form-${randomUUID()}`;
    for (const agency of agencies) expect(await mapLeadForm(db, { ...agency, formId })).toBe(true);

    const meta = new FakeMetaLeadsProvider();
    const queues = { dial: new InMemoryQueue() } as unknown as AppQueues;
    for (const { orgId, listingId, pageId } of agencies) {
      const leadgenId = randomUUID();
      meta.fixtures.set(leadgenId, {
        leadgenId, formId, pageId, createdTime: new Date().toISOString(),
        fieldData: [{ name: "phone_number", values: ["+919876533309"] }]
      });
      expect((await processMetaFetchLeadJob(db, queues, meta, TOKEN_KEY, { orgId, leadgenId, pageId })).outcome).toBe("INGESTED");
      const lead = await db.query.leads.findFirst({ where: (l, { eq }) => eq(l.orgId, orgId) });
      expect(lead!.listingId).toBe(listingId);
    }
  });

  it("lets an agency change its own mapping, but not to another agency's listing", async () => {
    const [mine, other] = [await createAgency(), await createAgency()];
    const formId = `form-${randomUUID()}`;
    await mapLeadForm(db, { ...mine, formId });
    await mapLeadForm(db, { ...mine, formId, pageId: "new-page" });
    expect(await mapLeadForm(db, { ...mine, formId, listingId: other.listingId })).toBe(false);

    const forms = await db.query.metaLeadForms.findMany({ where: (f, { eq }) => eq(f.formId, formId) });
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatchObject({ orgId: mine.orgId, listingId: mine.listingId, pageId: "new-page" });
  });
});
