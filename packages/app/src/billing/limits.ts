import { and, count, eq, ne } from "drizzle-orm";
import { schema, type Database } from "@pt/db";
import { FREE_LIMITS, type FreeLimitKind } from "@pt/core";
import { currentSubscription } from "./subscriptions.ts";

const LIMIT_MESSAGES: Record<FreeLimitKind, string> = {
  listings: `The free trial includes ${FREE_LIMITS.listings} properties. Choose a plan to add more.`,
  posts: `The free trial includes ${FREE_LIMITS.posts} posts. Choose a plan to make more.`,
  videos: `The free trial includes ${FREE_LIMITS.videos} videos. Choose a plan to make more.`,
  whatsappMessages: `The free trial includes ${FREE_LIMITS.whatsappMessages} WhatsApp messages. Choose a plan to send more.`
};

export class FreeLimitError extends Error {
  constructor(public readonly kind: FreeLimitKind) {
    super(LIMIT_MESSAGES[kind]);
    this.name = "FreeLimitError";
  }
}

async function used(db: Database, orgId: string, kind: FreeLimitKind): Promise<number> {
  if (kind === "videos") {
    const org = await db.query.organizations.findFirst({ columns: { videosMade: true }, where: (o, { eq: eqc }) => eqc(o.id, orgId) });
    return org?.videosMade ?? 0;
  }
  const query =
    kind === "listings"
      ? db.select({ n: count() }).from(schema.listings).where(eq(schema.listings.orgId, orgId))
      : kind === "posts"
        ? db.select({ n: count() }).from(schema.posts).where(eq(schema.posts.orgId, orgId))
        : db
            .select({ n: count() })
            .from(schema.whatsappMessages)
            .where(and(eq(schema.whatsappMessages.orgId, orgId), ne(schema.whatsappMessages.status, "FAILED"), ne(schema.whatsappMessages.status, "QUEUED")));
  return (await query)[0]?.n ?? 0;
}

/** True without a working subscription, whether they never had one or it ended. */
export async function isOnFreeTrial(db: Database, orgId: string): Promise<boolean> {
  const org = await db.query.organizations.findFirst({ columns: { fullAccess: true }, where: (o, { eq: eqc }) => eqc(o.id, orgId) });
  return !org?.fullAccess && !(await currentSubscription(db, orgId));
}

/** Throws FreeLimitError if a free agency has used up its allowance. What it already made keeps working. */
export async function assertWithinFreeLimit(db: Database, orgId: string, kind: FreeLimitKind): Promise<void> {
  if ((await used(db, orgId, kind)) < FREE_LIMITS[kind]) return;
  if (await isOnFreeTrial(db, orgId)) throw new FreeLimitError(kind);
}

export async function getFreeUsage(db: Database, orgId: string): Promise<Array<{ kind: FreeLimitKind; used: number; limit: number }> | null> {
  if (!(await isOnFreeTrial(db, orgId))) return null;
  const kinds = Object.keys(FREE_LIMITS) as FreeLimitKind[];
  return Promise.all(kinds.map(async (kind) => ({ kind, used: Math.min(await used(db, orgId, kind), FREE_LIMITS[kind]), limit: FREE_LIMITS[kind] })));
}
