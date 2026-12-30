import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { buildPortalEmailIngestInput, ingestLead } from "@pt/app";
import { parsePortalEmail } from "@pt/integrations";
import { env } from "../env.ts";
import type { AppContext } from "../context.ts";

const InboundEmailSchema = z.object({
  to: z.string().email(),
  from: z.string().min(1),
  subject: z.string().default(""),
  text: z.string().nullish(),
  html: z.string().nullish(),
  messageId: z.string().min(1)
});

export async function inboundEmailRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/webhooks/inbound-email", async (req, reply) => {
    if (req.headers["x-inbound-secret"] !== env.INBOUND_EMAIL_SECRET) {
      await reply.code(401).send({ error: "Unauthorized" });
      return;
    }

    const parsed = InboundEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const email = parsed.data;

    const inboundToken = email.to.split("@")[0];
    const org = await ctx.db.query.organizations.findFirst({
      where: (o, { eq }) => eq(o.inboundEmailToken, inboundToken ?? "")
    });
    if (!org) {
      await reply.code(404).send({ error: "Unknown inbound email address" });
      return;
    }

    const parsedLead = parsePortalEmail(email);

    // Fuzzy project-name matching is intentionally simple for this build (see docs/verify.md):
    // fetch the org's active listings and find one whose name is contained in, or contains,
    // the guessed project name from the email.
    let listingId: string | null = null;
    if (parsedLead.projectNameGuess) {
      const guess = parsedLead.projectNameGuess.toLowerCase();
      const activeListings = await ctx.db.query.listings.findMany({
        where: (l, { eq, and }) => and(eq(l.orgId, org.id), eq(l.active, true)), orderBy: (r, { asc: up }) => [up(r.createdAt)]
      });
      const match = activeListings.find(
        (l) => guess.includes(l.projectName.toLowerCase()) || l.projectName.toLowerCase().includes(guess)
      );
      if (match) listingId = match.id;
    }

    const result = await ingestLead(ctx.db, ctx.queues, buildPortalEmailIngestInput(org.id, listingId, parsedLead, email.messageId));

    if (result.outcome === "INVALID_PHONE") {
      req.log.warn({ parsedLead, reason: result.reason }, "Inbound portal email had no valid phone number");
      await reply.send({ ok: false, reason: "NO_VALID_PHONE" });
      return;
    }
    await reply.send({ ok: true, outcome: result.outcome });
  });
}
