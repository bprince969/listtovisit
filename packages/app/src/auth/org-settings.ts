import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type Database, type Organization } from "@pt/db";
import { normalizeIndianMobile } from "@pt/core";
import { resizeLogo, type StorageProvider } from "@pt/integrations";
import { listingPhotoKey } from "../listings/listing-photos.ts";

export type OrgSettings = Pick<
  Organization,
  | "name"
  | "callingWindowStart"
  | "callingWindowEnd"
  | "visitWindowStart"
  | "visitWindowEnd"
  | "closingManagerName"
  | "closingManagerPhone"
  | "agentPersonaName"
  | "autoFollowUps"
  | "brandColor"
  | "agentDisplayName"
  | "agentPhone"
  | "tagline"
>;

/** Saves the given settings, or says in plain words what is wrong with them. */
export async function updateOrgSettings(db: Database, orgId: string, input: Partial<OrgSettings>): Promise<{ ok: true } | { ok: false; error: string }> {
  const changes = { ...input };
  const phones = [
    ["agentPhone", "The phone number for buyers"],
    ["closingManagerPhone", "The phone number for visit alerts"]
  ] as const;
  for (const [field, label] of phones) {
    if (changes[field] === undefined) continue;
    if (!changes[field]?.trim()) {
      changes[field] = null;
      continue;
    }
    const phone = normalizeIndianMobile(changes[field]);
    if (!phone.ok) return { ok: false, error: `${label} doesn't look like an Indian mobile number.` };
    changes[field] = phone.e164;
  }
  for (const field of ["closingManagerName", "agentDisplayName", "tagline"] as const) {
    if (changes[field] !== undefined) changes[field] = changes[field]?.trim() || null;
  }

  return db.transaction(async (tx) => {
    // Locked so two people saving at once can't leave hours that end before they start.
    const [org] = await tx.select().from(schema.organizations).where(eq(schema.organizations.id, orgId)).for("update");
    if (!org) return { ok: false as const, error: "Agency not found." };
    const next = { ...org, ...changes };
    if (next.callingWindowStart >= next.callingWindowEnd) return { ok: false as const, error: "Calling hours have to end after they start." };
    if (next.visitWindowStart >= next.visitWindowEnd) return { ok: false as const, error: "Visit hours have to end after they start." };
    await tx.update(schema.organizations).set({ ...changes, updatedAt: new Date() }).where(eq(schema.organizations.id, orgId));
    return { ok: true as const };
  });
}

/** Demo storage keeps the logo as a data: URL, so that is served from our own route instead. */
export function orgLogoSrc(org: Pick<Organization, "id" | "logoUrl">): string | null {
  return org.logoUrl?.startsWith("data:") ? `/api/public/logos/${org.id}/${listingPhotoKey(org.logoUrl)}` : org.logoUrl;
}

export async function saveOrgLogo(db: Database, storage: StorageProvider, orgId: string, body: Buffer): Promise<string> {
  let logo: Buffer;
  try {
    logo = await resizeLogo(body);
  } catch {
    throw new Error("That file isn't a picture we can read. Use a JPG, PNG or WebP.");
  }
  const { url } = await storage.putObject(`logos/${orgId}/${randomUUID()}.png`, logo, "image/png");
  await db.update(schema.organizations).set({ logoUrl: url, updatedAt: new Date() }).where(eq(schema.organizations.id, orgId));
  return orgLogoSrc({ id: orgId, logoUrl: url })!;
}

export async function removeOrgLogo(db: Database, orgId: string): Promise<void> {
  await db.update(schema.organizations).set({ logoUrl: null, updatedAt: new Date() }).where(eq(schema.organizations.id, orgId));
}
