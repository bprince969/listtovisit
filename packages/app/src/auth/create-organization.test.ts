import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, createDb, schema, type Database, insertRows } from "@pt/db";
import { createOrganizationForUser, orgSlugBase } from "./create-organization.ts";
import { listMembershipsForUser } from "./memberships.ts";

let db: Database;
beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "mysql://proptech:proptech@localhost:3306/proptech");
});
afterAll(() => closeDb());

const env = { DEFAULT_VOICE_PRICE_PAISE_PER_MIN: 700 };
async function newUser() {
  const [user] = await insertRows(db, schema.users, { email: `${randomUUID()}@test.invalid` });
  return user!.id;
}

describe("a new sign-up's agency", () => {
  it("belongs only to them, as owner", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const name = `Verma Homes ${randomUUID().slice(0, 8)}`;
    const first = await createOrganizationForUser(db, env, a, { name, agentDisplayName: " Neha ", agentPhone: "98111 00022" });
    const second = await createOrganizationForUser(db, env, b, { name });
    if (!first.ok || !second.ok) throw new Error("not created");
    expect(first.org).toMatchObject({ name, slug: orgSlugBase(name), agentDisplayName: "Neha", agentPhone: "+919811100022", voicePricePaisePerMin: 700 });
    expect(second.org.slug).toMatch(new RegExp(`^${orgSlugBase(name)}-[0-9a-f]{4}$`));
    expect(await listMembershipsForUser(db, a)).toEqual([expect.objectContaining({ orgId: first.org.id, role: "OWNER" })]);
    expect(await listMembershipsForUser(db, b)).toEqual([expect.objectContaining({ orgId: second.org.id, role: "OWNER" })]);
  });

  it("is created once, even on a double click", async () => {
    const user = await newUser();
    const results = await Promise.all([1, 2, 3].map(() => createOrganizationForUser(db, env, user, { name: "Double Click" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await listMembershipsForUser(db, user)).toHaveLength(1);
  });

  it("refuses a bad phone number", async () => {
    expect(await createOrganizationForUser(db, env, await newUser(), { name: "Bad Phone", agentPhone: "12345" })).toEqual({ ok: false, reason: "INVALID_PHONE" });
  });

  it.each([["Shree  Estates & Co.", "shree-estates-co"], ["Résidence", "residence"], ["श्री होम्स", "agency"]])("%s gets the address %s", (name, slug) =>
    expect(orgSlugBase(name)).toBe(slug)
  );
});
