import { and, desc, eq, gt } from "drizzle-orm";
import { schema, type Database, type Lead, type Listing, insertRows } from "@pt/db";
import { decryptSecret, formatSpokenPriceRange, type Env } from "@pt/core";
import type { WhatsAppInboundMessage, WhatsAppProvider } from "@pt/integrations";
import { assertWithinFreeLimit } from "../billing/limits.ts";
import { enqueueDial } from "../calls/dial-service.ts";
import { FOLLOW_UP_CLEARED } from "../follow-ups/schedule.ts";
import { REPEAT_CONTACT_COOLDOWN_MS } from "../leads/ingest-lead.ts";
import type { AppQueues } from "../queues/ports.ts";

/** How long a buyer has to say which property they want before the agent calls anyway. */
export const PROPERTY_ANSWER_WAIT_MS = 10 * 60 * 1000;

const CHOICE_PREFIX = "PROPERTY:";
const OTHER_CHOICE = "OTHER";
// Meta's limits for a list message: 10 rows, 24-character titles, 72-character descriptions.
const MAX_LISTING_ROWS = 9;
const MAX_TITLE = 24;
const MAX_DESCRIPTION = 72;

/** Leads a WhatsApp message never triggers a call to. */
const NO_CALL_STATUSES: Lead["status"][] = ["DIALING", "IN_CALL", "INVALID_NUMBER", "HOT_SITE_VISIT_BOOKED"];

type WhatsappAccount = typeof schema.whatsappAccounts.$inferSelect;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The tapped answer to our question: a listing id, null for "Something else", undefined if not an answer. */
export function parsePropertyChoice(message: WhatsAppInboundMessage): string | null | undefined {
  const id = message.interactive?.list_reply?.id;
  if (!id?.startsWith(CHOICE_PREFIX)) return undefined;
  const choice = id.slice(CHOICE_PREFIX.length);
  return choice === OTHER_CHOICE ? null : choice;
}

async function latestQuestion(db: Database, leadId: string) {
  return db.query.leadEvents.findFirst({
    where: (e, { and: andc, eq: eqc }) => andc(eqc(e.leadId, leadId), eqc(e.type, "PROPERTY_ASKED")),
    orderBy: (e) => [desc(e.createdAt)]
  });
}

export async function wasAskedRecently(db: Database, leadId: string, withinMs = PROPERTY_ANSWER_WAIT_MS): Promise<boolean> {
  const question = await latestQuestion(db, leadId);
  return Boolean(question && Date.now() - question.createdAt.getTime() < withinMs);
}

/** True while our question is unanswered and no call has happened since we asked it. */
export async function isAwaitingAnswer(db: Database, leadId: string): Promise<boolean> {
  const question = await latestQuestion(db, leadId);
  if (!question) return false;
  const [answer] = await db
    .select({ id: schema.leadEvents.id })
    .from(schema.leadEvents)
    .where(and(eq(schema.leadEvents.leadId, leadId), eq(schema.leadEvents.type, "PROPERTY_CHOSEN"), gt(schema.leadEvents.createdAt, question.createdAt)))
    .limit(1);
  const [call] = await db
    .select({ id: schema.calls.id })
    .from(schema.calls)
    .where(and(eq(schema.calls.leadId, leadId), gt(schema.calls.createdAt, question.createdAt)))
    .limit(1);
  return !answer && !call;
}

/** Sends the property list. A free-form message, so it needs no template: the buyer has just messaged us. */
export async function askWhichProperty(
  db: Database,
  whatsapp: WhatsAppProvider,
  env: Pick<Env, "TOKEN_ENCRYPTION_KEY">,
  account: WhatsappAccount,
  lead: Lead,
  listings: Listing[],
  inboundMessageId: string,
  /** The property a returning buyer already has. */
  current?: Listing
): Promise<{ waMessageId: string }> {
  await assertWithinFreeLimit(db, lead.orgId, "whatsappMessages");
  const org = await db.query.organizations.findFirst({ where: (o, { eq: eqc }) => eqc(o.id, lead.orgId) });
  if (!org) throw new Error(`Organization ${lead.orgId} not found`);

  const canCall = !NO_CALL_STATUSES.includes(lead.status);
  const body = current
    ? `Hi! Welcome back to ${org.name}. You were looking at ${current.projectName} in ${current.locality}, ${current.city} (${formatSpokenPriceRange(current.priceMinPaise, current.priceMaxPaise)}). Choose it for the details, or pick another property.`
    : `Hi! Thanks for contacting ${org.name}. Which property are you interested in?`;
  // Keep the buyer's own property on the list even when there are too many to show.
  const shown = [...(current ? [current] : []), ...listings.filter((l) => l.id !== current?.id)].slice(0, MAX_LISTING_ROWS);

  const [question] = await insertRows(db, schema.leadEvents, { orgId: lead.orgId, leadId: lead.id, type: "PROPERTY_ASKED", source: "WHATSAPP", sourceRef: `ask_${inboundMessageId}` });

  try {
    return await whatsapp.sendListMessage(
      { phoneNumberId: account.phoneNumberId, accessToken: decryptSecret(account.encryptedAccessToken, env.TOKEN_ENCRYPTION_KEY) },
      {
        toE164: lead.phone,
        body,
        buttonText: "Choose property",
        rows: [
          ...shown.map((l) => ({
            id: `${CHOICE_PREFIX}${l.id}`,
            title: truncate(l.projectName, MAX_TITLE),
            description: truncate(`${l.locality}, ${l.city} · ${formatSpokenPriceRange(l.priceMinPaise, l.priceMaxPaise)}`, MAX_DESCRIPTION)
          })),
          // Only offered when tapping it really does lead to a call.
          ...(canCall ? [{ id: `${CHOICE_PREFIX}${OTHER_CHOICE}`, title: "Something else", description: "Tell us what you need on a quick call" }] : [])
        ]
      }
    );
  } catch (err) {
    await db.delete(schema.leadEvents).where(eq(schema.leadEvents.id, question!.id));
    throw err;
  }
}

async function isDnd(db: Database, lead: Lead): Promise<boolean> {
  const dnd = await db.query.dndNumbers.findFirst({
    where: (d, { and: andc, eq: eqc }) => andc(eqc(d.orgId, lead.orgId), eqc(d.phone, lead.phone))
  });
  return Boolean(dnd) || lead.status === "DO_NOT_CALL";
}

export async function canMessageLead(db: Database, lead: Lead): Promise<boolean> {
  return !(await isDnd(db, lead));
}

/**
 * Queues a call for a known lead who has messaged us. `answering` means they just answered our
 * property question, which is a request to be called: it overrides the repeat-contact cooldown
 * and brings forward a call that was already waiting.
 */
export async function queueCallForKnownLead(
  db: Database,
  queues: AppQueues,
  lead: Lead,
  opts: { answering: boolean; delayMs?: number }
): Promise<boolean> {
  if (await isDnd(db, lead)) return false;
  if (NO_CALL_STATUSES.includes(lead.status)) return false;
  if (!opts.answering) {
    if (lead.status === "QUEUED") return false;
    if (lead.lastContactedAt && Date.now() - lead.lastContactedAt.getTime() < REPEAT_CONTACT_COOLDOWN_MS) return false;
  }
  await db.update(schema.leads).set({ status: "QUEUED", ...FOLLOW_UP_CLEARED, updatedAt: new Date() }).where(eq(schema.leads.id, lead.id));
  await enqueueDial(queues, lead.id, lead.orgId, opts.delayMs, lead.dialAttempts);
  return true;
}
