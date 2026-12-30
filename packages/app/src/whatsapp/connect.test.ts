import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { FakeWhatsAppProvider } from "@pt/integrations";
import { ConnectionConflictError } from "../connection-conflict.ts";
import { connectWhatsAppAccountWithToken } from "./connect.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const env = { TOKEN_ENCRYPTION_KEY: "pRmFP7vuNE0Cu7CxDIUZN+JTm1umqcRK/GS17HvWpns=", WA_TEMPLATE_LANGUAGE: "en", PUBLIC_BASE_URL: "http://localhost:4000" };

let db: Database;
beforeAll(() => {
  db = createDb(DATABASE_URL);
});
afterAll(async () => {
  await closeDb();
});

async function createOrg() {
  const [org] = await insertRows(db, schema.organizations, { name: "WA Org", slug: `wa-connect-${randomUUID()}`, inboundEmailToken: randomUUID() });
  return org!;
}

describe("connecting a WhatsApp number", () => {
  it("registers the number, with the same PIN when reconnecting", async () => {
    const whatsapp = new FakeWhatsAppProvider();
    const org = await createOrg();
    const creds = { wabaId: "waba", phoneNumberId: `phone-${randomUUID()}`, accessToken: "token" };
    await connectWhatsAppAccountWithToken(db, whatsapp, env, org.id, creds);
    await connectWhatsAppAccountWithToken(db, whatsapp, env, org.id, creds);

    expect(whatsapp.registered).toHaveLength(2);
    expect(whatsapp.registered[0]).toEqual(whatsapp.registered[1]);
    expect(whatsapp.registered[0]!.phoneNumberId).toBe(creds.phoneNumberId);
    expect(whatsapp.registered[0]!.pin).toMatch(/^\d{6}$/);
  });

  it("refuses a number another agency uses, before registering it", async () => {
    const whatsapp = new FakeWhatsAppProvider();
    const creds = { wabaId: "waba", phoneNumberId: `phone-${randomUUID()}`, accessToken: "token" };
    await connectWhatsAppAccountWithToken(db, whatsapp, env, (await createOrg()).id, creds);
    await expect(connectWhatsAppAccountWithToken(db, whatsapp, env, (await createOrg()).id, creds)).rejects.toThrow(ConnectionConflictError);
    expect(whatsapp.registered).toHaveLength(1);
  });
});
