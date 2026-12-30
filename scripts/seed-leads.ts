import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { closeDb, createDb, schema, deleteRows, insertRows } from "@pt/db";
import { loadEnv } from "@pt/core";

/**
 * Puts 50 sample leads in the demo agency, replacing any from an earlier run. `--remove` only
 * deletes them. Written straight to the database, and never as QUEUED or with a follow-up due, so
 * nobody is contacted. The numbers start +910000, which no real Indian mobile does.
 */
config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });
const COUNT = 50;
const PHONE_PREFIX = "+9100000400";
const HOUR = 60 * 60 * 1000;

type Status = (typeof schema.leadStatusEnum.enumValues)[number];
type Outcome = (typeof schema.callOutcomeEnum.enumValues)[number];
type Source = (typeof schema.leadSourceEnum.enumValues)[number];

const STATUSES: Status[] = [
  "NEW", "WARM_FOLLOW_UP", "HOT_SITE_VISIT_BOOKED", "UNREACHABLE", "WARM_FOLLOW_UP", "NEW", "COLD_BUDGET_MISMATCH",
  "HOT_SITE_VISIT_BOOKED", "NEW", "WARM_FOLLOW_UP", "NOT_INTERESTED", "UNREACHABLE", "WARM_FOLLOW_UP", "INVALID_NUMBER",
  "NEW", "HOT_SITE_VISIT_BOOKED", "WARM_FOLLOW_UP", "DO_NOT_CALL"
];
const NAMES = [
  "Aarav Sharma", "Simran Kaur", "Rohit Malhotra", "Neha Gupta", "Harpreet Singh", "Ananya Iyer", "Vikas Bansal", "Pooja Verma", "Karan Mehra", "Ishita Joshi",
  "Gurleen Dhillon", "Aditya Rao", "Ritu Aggarwal", "Manish Tiwari", "Sneha Pillai", "Jaspreet Gill", "Rahul Chawla", "Divya Menon", "Amit Saxena", "Tanvi Kapoor",
  "Nikhil Reddy", "Kavita Sood", "Sandeep Yadav", "Megha Arora", "Arjun Nair", "Preeti Sandhu", "Deepak Khanna", "Shreya Das", "Mohit Goyal", "Farah Ansari",
  "Varun Bhatia", "Lakshmi Narayanan", "Tarun Sethi", "Komal Grewal", "Yash Thakur", "Nidhi Bhardwaj", "Imran Qureshi", "Swati Kulkarni", "Gaurav Jain", "Navjot Sidhu",
  "Aisha Khan", "Pranav Deshmukh", "Sunita Rawat", "Rajesh Khurana", "Mansi Trivedi"
];
const SOURCES: Source[] = ["META_LEAD_AD", "MICROSITE", "WHATSAPP", "PORTAL_99ACRES", "META_LEAD_AD", "PORTAL_MAGICBRICKS", "PORTAL_HOUSING", "MANUAL"];
const BHK = ["3 BHK", "2 BHK", "4 BHK", "3 BHK"];
const BUDGETS = ["₹85 lakh", "₹1.2 Cr", "₹65 lakh", "₹1.5 Cr", "₹95 lakh"];
const TIMELINES = ["Within 1 month", "Within 3 months", "In 6 months", "Just looking"];

/** What a call ended with, and what the buyer said, for the statuses that follow a real conversation. */
const TALKED: Partial<Record<Status, { outcome: Outcome; summary: string; said: string }>> = {
  HOT_SITE_VISIT_BOOKED: { outcome: "SITE_VISIT_BOOKED", summary: "Liked the location and agreed to a site visit. Will bring family along.", said: "Yes, we can come and see it. That time works for us." },
  WARM_FOLLOW_UP: { outcome: "INTERESTED_FOLLOW_UP", summary: "Interested, but wants to discuss it at home before booking a visit. Asked about parking.", said: "It sounds good. Let me talk to my family first." },
  COLD_BUDGET_MISMATCH: { outcome: "BUDGET_MISMATCH", summary: "Likes the area, but the price is above what they can spend.", said: "That is more than our budget." },
  NOT_INTERESTED: { outcome: "NOT_INTERESTED", summary: "No longer looking for a property.", said: "We are not looking any more, thank you." },
  DO_NOT_CALL: { outcome: "DO_NOT_CALL", summary: "Asked not to be called again.", said: "Please don't call me again." }
};

const pick = <T>(list: readonly T[], i: number): T => list[i % list.length]!;

async function main() {
  const db = createDb(loadEnv().DATABASE_URL);
  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.slug, "skyline-realty-demo") });
  if (!org) throw new Error('No demo agency yet. Run "npm run seed" first.');
  const listings = await db.query.listings.findMany({ where: (l, { and: andc, eq: eqc }) => andc(eqc(l.orgId, org.id), eqc(l.active, true)), orderBy: (r, { asc: up }) => [up(r.createdAt)] });
  if (listings.length === 0) throw new Error("The demo agency has no active listing. Add one first.");

  await db.transaction(async (tx) => {
    const removed = await deleteRows(tx, schema.leads, and(eq(schema.leads.orgId, org.id), like(schema.leads.phone, `${PHONE_PREFIX}%`)));
    if (removed > 0) console.log(`Removed ${removed} sample leads.`);
    if (process.argv.includes("--remove")) return;

    for (let i = 0; i < COUNT; i++) {
      const status = pick(STATUSES, i);
      const source = pick(SOURCES, i * 3 + Math.floor(i / 8));
      const listing = pick(listings, i);
      const talked = TALKED[status];
      const phone = `${PHONE_PREFIX}${String(i).padStart(2, "0")}`;
      // The first few came in today, the last about three weeks ago.
      const updatedAt = new Date(Date.now() - (i * i * 0.2 + i * 0.4) * HOUR);
      const createdAt = new Date(updatedAt.getTime() - (status === "NEW" ? 0 : 5 * HOUR));
      const attempts = status === "NEW" ? 0 : status === "UNREACHABLE" ? 3 : 1;

      const [lead] = await insertRows(tx, schema.leads, {
        orgId: org.id,
        listingId: listing.id,
        // WhatsApp buyers and a few others haven't given a name.
        name: i % 9 === 8 ? null : NAMES[i - Math.floor(i / 9)]!,
        phone,
        source,
        status,
        dialAttempts: attempts,
        lastContactedAt: attempts ? updatedAt : null,
        qualification: talked
          ? {
              bhkPreference: pick(BHK, i),
              budget: pick(BUDGETS, i),
              budgetMatches: status !== "COLD_BUDGET_MISMATCH",
              timeline: pick(TIMELINES, i),
              endUse: i % 4 === 0 ? "INVESTMENT" : "SELF_USE",
              loanNeeded: i % 3 !== 0,
              callSummary: talked.summary
            }
          : {},
        createdAt,
        updatedAt
      });
      await tx.insert(schema.leadEvents).values({ orgId: org.id, leadId: lead!.id, type: "INQUIRY", source, sourceRef: `sample_${randomUUID()}`, createdAt });

      for (let attempt = 1; attempt <= attempts; attempt++) {
        const at = new Date(updatedAt.getTime() - (attempts - attempt) * HOUR);
        const seconds = talked ? 60 + ((i * 17) % 120) : 0;
        await tx.insert(schema.calls).values({
          orgId: org.id,
          leadId: lead!.id,
          provider: "sample",
          status: talked ? "COMPLETED" : status === "INVALID_NUMBER" ? "FAILED" : "NO_ANSWER",
          attempt,
          toPhone: phone,
          dialedAt: at,
          answeredAt: talked ? at : null,
          endedAt: new Date(at.getTime() + seconds * 1000),
          durationSeconds: seconds,
          outcome: talked?.outcome ?? null,
          transcript: talked ? `Agent: Hello, this is ${org.agentPersonaName} from ${org.name}, about ${listing.projectName}. Is this a good time?\nBuyer: Yes, tell me.\nBuyer: ${talked.said}` : null,
          postCallProcessedAt: at,
          createdAt: at
        });
      }

      if (status === "HOT_SITE_VISIT_BOOKED") {
        // Between 11 am and 4 pm India time, over the coming days.
        const scheduledAt = new Date(Date.now() + (1 + (i % 6)) * 24 * HOUR);
        scheduledAt.setUTCHours(5 + (i % 6), 30, 0, 0);
        await tx.insert(schema.siteVisits).values({ orgId: org.id, leadId: lead!.id, listingId: listing.id, scheduledAt, status: i % 2 ? "CONFIRMED" : "SCHEDULED" });
      }

      // Half of the interested buyers have already had a visit; some still need marking.
      if (status === "WARM_FOLLOW_UP" && i % 2 === 0) {
        const scheduledAt = new Date(Date.now() - (1 + (i % 9)) * 24 * HOUR);
        scheduledAt.setUTCHours(5 + (i % 6), 30, 0, 0);
        const visitStatus = pick(["CONFIRMED", "COMPLETED", "NO_SHOW", "SCHEDULED", "CANCELLED", "COMPLETED"] as const, i / 2);
        await tx.insert(schema.siteVisits).values({ orgId: org.id, leadId: lead!.id, listingId: listing.id, scheduledAt, status: visitStatus });
      }
    }
    console.log(`Added ${COUNT} sample leads to ${org.name}.`);
  });
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
