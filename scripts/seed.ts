import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createDb, closeDb, schema, upsertRow, insertIfNew } from "@pt/db";
import { encryptSecret, loadEnv } from "@pt/core";
import { credit } from "@pt/app";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "../.env") });

const env = loadEnv();

/**
 * Seeds one demo org with a listing, a connected (fake) WhatsApp account, a funded wallet,
 * and one lead in every status on the lead state machine — so a fresh clone has something to
 * look at immediately (spec Milestone 5 / section 12's "working demo" requirement).
 */
async function main() {
  const db = createDb(env.DATABASE_URL);

  console.log("Seeding demo data...");

  const org = await upsertRow(db, schema.organizations, {
    name: "Skyline Realty (Demo)",
    slug: "skyline-realty-demo",
    inboundEmailToken: "demo-skyline",
    callingWindowStart: "00:00",
    callingWindowEnd: "23:59",
    visitWindowStart: "09:00",
    visitWindowEnd: "19:00",
    voicePricePaisePerMin: 600,
    closingManagerName: "Vikram Mehta",
    closingManagerPhone: "+919800011122",
    agentPersonaName: "Priya"
  }, { match: ["slug"], set: { updatedAt: new Date() } });
  if (!org) throw new Error("Failed to seed organization");

  const user = await upsertRow(db, schema.users, { email: "demo@proptech-os.test", name: "Demo Broker" }, { match: ["email"], set: { updatedAt: new Date() } });
  if (!user) throw new Error("Failed to seed user");

  await insertIfNew(db, schema.memberships, { userId: user.id, orgId: org.id, role: "OWNER" });

  const listing = await upsertRow(db, schema.listings, {
    orgId: org.id,
    slug: "lakeview-residences-demo",
    projectName: "Lakeview Residences",
    city: "Pune",
    locality: "Hinjewadi",
    configurations: ["2 BHK", "3 BHK"],
    priceMinPaise: 850_000_00,
    priceMaxPaise: 1_200_000_00,
    carpetAreaMinSqft: 650,
    carpetAreaMaxSqft: 950,
    reraNumber: "P12345678901",
    lat: 18.5912,
    lng: 73.7389,
    address: "Hinjewadi Phase 2, Pune, Maharashtra",
    photoUrls: [],
    highlights: ["Lake-facing", "Clubhouse", "24x7 security", "5 min from IT park"]
  }, { match: ["slug"], set: { updatedAt: new Date() } });
  if (!listing) throw new Error("Failed to seed listing");

  await upsertRow(db, schema.whatsappAccounts, {
    orgId: org.id,
    wabaId: "demo-waba",
    phoneNumberId: "demo-phone-id",
    displayPhone: "+919800000111",
    encryptedAccessToken: encryptSecret("demo-fake-access-token", env.TOKEN_ENCRYPTION_KEY),
    templates: {
      property_pack_v1: { status: "APPROVED", category: "UTILITY" },
      site_visit_confirmed_v1: { status: "APPROVED", category: "UTILITY" },
      manager_visit_booked_v1: { status: "APPROVED", category: "UTILITY" }
    }
  }, { match: ["orgId"], set: { updatedAt: new Date() } });

  // Fixed ref (not randomized): onConflictDoNothing on (type, ref) makes this idempotent —
  // reruns must not keep crediting the wallet every time.
  await credit(db, org.id, 5_000_00, "TOPUP", "seed-topup-initial", "Initial demo balance");

  const leadStatuses = schema.leadStatusEnum.enumValues;
  for (let i = 0; i < leadStatuses.length; i++) {
    const status = leadStatuses[i]!;
    // Deterministic per status (not random): reruns must upsert the same lead, not create a
    // new one each time, since leads are unique per (org, phone).
    const phone = `+9198765${String(10000 + i).padStart(5, "0")}`;
    await insertIfNew(db, schema.leads, {
      orgId: org.id,
      listingId: listing.id,
      name: `Demo Lead (${status})`,
      phone,
      source: "MICROSITE",
      status,
      qualification: status === "HOT_SITE_VISIT_BOOKED" || status === "WARM_FOLLOW_UP"
        ? { bhkPreference: "2 BHK", endUse: "SELF_USE", budget: "85L-1Cr", timeline: "1-3 months", loanNeeded: true, callSummary: "Interested buyer, wants a weekend visit." }
        : {},
      consentText: "I agree to receive a call (which may be from an AI assistant and recorded) and WhatsApp messages about this property.",
      consentAt: new Date()
    });
  }

  const hotLead = await db.query.leads.findFirst({
    where: (l, { and, eq }) => and(eq(l.orgId, org.id), eq(l.status, "HOT_SITE_VISIT_BOOKED"))
  });
  if (hotLead) {
    // No natural unique constraint on site_visits (a lead can have several over time), so
    // dedupe at the application level here instead, for idempotent reruns of this script.
    const existingVisit = await db.query.siteVisits.findFirst({ where: (v, { eq }) => eq(v.leadId, hotLead.id) });
    if (!existingVisit) {
      await db.insert(schema.siteVisits).values({
        orgId: org.id,
        leadId: hotLead.id,
        listingId: listing.id,
        scheduledAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
        status: "SCHEDULED",
        bookedVia: "AI_CALL"
      });
    }
  }

  console.log(`Seeded org "${org.name}" (slug: ${org.slug}), demo user: ${user.email}`);
  console.log(`Listing microsite: ${env.PUBLIC_BASE_URL}/t/${listing.slug}`);
  console.log(`Sign in at ${env.WEB_PUBLIC_BASE_URL}/login with ${user.email} (DEMO_MODE shows the link directly).`);

  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
