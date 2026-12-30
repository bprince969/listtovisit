import { and, eq, gt, inArray } from "drizzle-orm";
import { schema, type Database, type Lead } from "@pt/db";

// WhatsApp allows normal (non-template) messages for 24 hours after the buyer's last message.
// Stop a little early so a message sent at the edge isn't rejected.
const SERVICE_WINDOW_MS = (24 * 60 - 10) * 60 * 1000;

/**
 * True if we can message this phone without an approved template. The window belongs to the phone
 * that wrote to us, so an alternate number the buyer gives on a call never has one.
 */
export async function hasOpenServiceWindow(db: Database, lead: Lead, toPhone: string): Promise<boolean> {
  if (toPhone !== lead.phone) return false;
  const [inbound] = await db
    .select({ id: schema.leadEvents.id })
    .from(schema.leadEvents)
    .where(
      and(
        eq(schema.leadEvents.leadId, lead.id),
        eq(schema.leadEvents.source, "WHATSAPP"),
        inArray(schema.leadEvents.type, ["INQUIRY", "WHATSAPP_INBOUND", "PROPERTY_CHOSEN"]),
        gt(schema.leadEvents.createdAt, new Date(Date.now() - SERVICE_WINDOW_MS))
      )
    )
    .limit(1);
  return Boolean(inbound);
}
