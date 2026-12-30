import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { credit, newLedgerRef, requeueWaitingLeads } from "@pt/app";
import { schema } from "@pt/db";
import { requireAdminKey } from "../plugins/require-admin-key.ts";
import type { AppContext } from "../context.ts";

const TopupSchema = z.object({
  orgId: z.string().uuid(),
  amountPaise: z.number().int().positive(),
  note: z.string().optional()
});

export async function walletRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/admin/wallet/topup", { preHandler: requireAdminKey }, async (req, reply) => {
    const parsed = TopupSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const { orgId, amountPaise, note } = parsed.data;
    await credit(ctx.db, orgId, amountPaise, "TOPUP", newLedgerRef("manual-topup"), note ?? "Manual top-up");

    // spec 7.6: "topping up re-queues it" — re-dial any lead left QUEUED after a DIAL_BLOCKED.
    const requeuedLeads = await requeueWaitingLeads(ctx.db, ctx.queues, orgId);

    const [wallet] = await ctx.db.select().from(schema.walletAccounts).where(eq(schema.walletAccounts.orgId, orgId));
    await reply.send({ ok: true, balancePaise: wallet?.balancePaise ?? 0, requeuedLeads });
  });
}
