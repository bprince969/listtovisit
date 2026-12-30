import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { decryptSecret } from "@pt/core";
import { FakeMetaOAuthProvider, MetaPageSubscribeError } from "@pt/integrations";
import { ConnectionConflictError } from "../connection-conflict.ts";
import { connectMetaPage } from "./connect-meta-page.ts";
import { createMetaOAuthState, finalizeMetaPageConnection, finalizePendingMetaPage, handleMetaOAuthCallback, listPendingPages, verifyMetaOAuthState } from "./meta-oauth-connect.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const TOKEN_KEY = "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=";

let db: Database;
let meta: FakeMetaOAuthProvider;

beforeAll(() => {
  db = createDb(DATABASE_URL);
});
afterAll(async () => {
  await closeDb();
});
beforeEach(() => {
  meta = new FakeMetaOAuthProvider();
});

async function createOrg() {
  const [org] = await insertRows(db, schema.organizations, { name: "Page Org", slug: `page-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
  return org!;
}

const findPage = (pageId: string) => db.query.metaPages.findFirst({ where: (p, { eq: eqc }) => eqc(p.pageId, pageId) });

describe("connecting a Facebook Page", () => {
  it("subscribes the Page and saves it, and can be repeated with a new token", async () => {
    const org = await createOrg();
    const pageId = `page-${randomUUID()}`;
    await connectMetaPage(db, meta, TOKEN_KEY, { orgId: org.id, pageId, pageAccessToken: "one" });
    await connectMetaPage(db, meta, TOKEN_KEY, { orgId: org.id, pageId, pageAccessToken: "two" });

    expect(meta.subscribedPages).toEqual([pageId, pageId]);
    const page = await findPage(pageId);
    expect(page!.orgId).toBe(org.id);
    expect(decryptSecret(page!.encryptedPageToken, TOKEN_KEY)).toBe("two");
  });

  it("refuses a Page another agency uses, and leaves that agency's connection alone", async () => {
    const [first, second] = [await createOrg(), await createOrg()];
    const page = { id: `page-${randomUUID()}`, name: "Shared", accessToken: "first" };
    await finalizeMetaPageConnection(db, meta, TOKEN_KEY, first.id, page);

    await expect(finalizeMetaPageConnection(db, meta, TOKEN_KEY, second.id, { ...page, accessToken: "second" })).rejects.toThrow(ConnectionConflictError);

    expect(meta.subscribedPages).toHaveLength(1);
    const saved = await findPage(page.id);
    expect(saved!.orgId).toBe(first.id);
    expect(decryptSecret(saved!.encryptedPageToken, TOKEN_KEY)).toBe("first");
    expect(await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.orgId, second.id))).toHaveLength(0);
  });

  it("moves a Page when asked to, dropping the previous agency's form mappings", async () => {
    const [first, second] = [await createOrg(), await createOrg()];
    const pageId = `page-${randomUUID()}`;
    await connectMetaPage(db, meta, TOKEN_KEY, { orgId: first.id, pageId, pageAccessToken: "one" });
    const [listing] = await insertRows(db, schema.listings, { orgId: first.id, slug: `l-${randomUUID()}`, projectName: "P", city: "Pune", locality: "Baner", priceMinPaise: 1, priceMaxPaise: 2, address: "A" });
    await db.insert(schema.metaLeadForms).values({ orgId: first.id, formId: `form-${randomUUID()}`, pageId, listingId: listing!.id });

    await connectMetaPage(db, meta, TOKEN_KEY, { orgId: second.id, pageId, pageAccessToken: "two", moveFromOtherOrg: true });

    expect((await findPage(pageId))!.orgId).toBe(second.id);
    expect(await db.select().from(schema.metaLeadForms).where(eq(schema.metaLeadForms.pageId, pageId))).toHaveLength(0);
  });

  it("doesn't save the Page if Facebook refuses the subscription", async () => {
    const org = await createOrg();
    const pageId = `page-${randomUUID()}`;
    meta.subscribePageToWebhooks = async () => {
      throw new MetaPageSubscribeError("no permission");
    };
    await expect(connectMetaPage(db, meta, TOKEN_KEY, { orgId: org.id, pageId, pageAccessToken: "x" })).rejects.toThrow("no permission");
    expect(await findPage(pageId)).toBeUndefined();
  });
});

describe("finishing a Facebook sign-in", () => {
  it("connects the Page for the person who started, and nobody else", async () => {
    const [mine, other] = [await createOrg(), await createOrg()];
    const starter = { orgId: mine.id, userId: randomUUID() };
    const pageId = `page-${randomUUID()}`;
    meta.pagesToReturn = [{ id: pageId, name: "My Page", accessToken: "secret-page-token" }];

    const owner = verifyMetaOAuthState(createMetaOAuthState(starter, TOKEN_KEY), TOKEN_KEY);
    expect(owner).toEqual(starter);
    const result = await handleMetaOAuthCallback(meta, TOKEN_KEY, owner!, "code");
    if (result.status !== "PENDING") throw new Error("expected a page to finish with");
    // Coming back from Facebook must not connect anything by itself.
    expect(await findPage(pageId)).toBeUndefined();

    const strangers = [
      { orgId: other.id, userId: randomUUID() },
      { orgId: mine.id, userId: randomUUID() },
      { orgId: other.id, userId: starter.userId }
    ];
    for (const stranger of strangers) {
      expect(() => listPendingPages(result.pendingToken, TOKEN_KEY, stranger)).toThrow("another account");
      await expect(finalizePendingMetaPage(db, meta, TOKEN_KEY, stranger, result.pendingToken, pageId)).rejects.toThrow("another account");
    }
    expect(await findPage(pageId)).toBeUndefined();

    expect(listPendingPages(result.pendingToken, TOKEN_KEY, starter)).toEqual([{ id: pageId, name: "My Page", instagramUsername: undefined }]);
    await finalizePendingMetaPage(db, meta, TOKEN_KEY, starter, result.pendingToken, pageId);
    expect((await findPage(pageId))!.orgId).toBe(mine.id);
  });

  it("rejects a changed state or token", () => {
    const [encoded, signature] = createMetaOAuthState({ orgId: "a", userId: "u" }, TOKEN_KEY).split(".");
    const forged = Buffer.from(JSON.stringify({ orgId: "b", userId: "u", issuedAt: Date.now() })).toString("base64url");
    expect(verifyMetaOAuthState(`${encoded}.${signature}`, TOKEN_KEY)).toEqual({ orgId: "a", userId: "u" });
    expect(verifyMetaOAuthState(`${forged}.${signature}`, TOKEN_KEY)).toBeNull();
    expect(() => listPendingPages("nonsense", TOKEN_KEY, { orgId: "a", userId: "u" })).toThrow("connect again");
  });
});
