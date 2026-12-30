import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, closeDb, schema, type Database, insertRows } from "@pt/db";
import { FakeStorageProvider } from "@pt/integrations";
import { orgLogoSrc, removeOrgLogo, saveOrgLogo, updateOrgSettings } from "./org-settings.ts";

const DATABASE_URL = process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let db: Database;
beforeAll(() => {
  db = createDb(DATABASE_URL);
});
afterAll(async () => {
  await closeDb();
});

async function createOrg() {
  const [org] = await insertRows(db, schema.organizations, { name: "Settings Org", slug: `settings-org-${randomUUID()}`, inboundEmailToken: randomUUID() });
  return org!;
}
const read = async (id: string) => (await db.query.organizations.findFirst({ where: (o, { eq }) => eq(o.id, id) }))!;

describe("agency settings", () => {
  it("stores phone numbers in one form, and refuses ones that can't work", async () => {
    const { id } = await createOrg();
    expect(await updateOrgSettings(db, id, { closingManagerPhone: "098765 43210", agentPhone: " ", tagline: "  Homes in Pune " })).toEqual({ ok: true });
    expect(await read(id)).toMatchObject({ closingManagerPhone: "+919876543210", agentPhone: null, tagline: "Homes in Pune" });

    const refused = await updateOrgSettings(db, id, { name: "Changed", closingManagerPhone: "12345" });
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("visit alerts") });
    expect(await read(id)).toMatchObject({ name: "Settings Org", closingManagerPhone: "+919876543210" });
  });

  it("refuses hours that end before they start, also when only one end changes", async () => {
    const { id } = await createOrg();
    expect(await updateOrgSettings(db, id, { callingWindowEnd: "08:00" })).toMatchObject({ ok: false, error: expect.stringContaining("Calling hours") });
    expect(await updateOrgSettings(db, id, { visitWindowStart: "10:00", visitWindowEnd: "10:00" })).toMatchObject({ ok: false });
    expect(await updateOrgSettings(db, id, { callingWindowStart: "10:00", callingWindowEnd: "18:30" })).toEqual({ ok: true });
  });

  it("saves a logo, serves it from our own address, and removes it", async () => {
    const { id } = await createOrg();
    const src = await saveOrgLogo(db, new FakeStorageProvider(), id, PIXEL);
    expect(src).toMatch(new RegExp(`^/api/public/logos/${id}/[0-9a-f]{16}$`));
    expect(orgLogoSrc(await read(id))).toBe(src);
    await expect(saveOrgLogo(db, new FakeStorageProvider(), id, Buffer.from("not a picture"))).rejects.toThrow("isn't a picture");
    await removeOrgLogo(db, id);
    expect((await read(id)).logoUrl).toBeNull();
  });
});
