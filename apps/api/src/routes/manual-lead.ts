import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { buildManualIngestInput, ingestLead } from "@pt/app";
import { requireAdminKey } from "../plugins/require-admin-key.ts";
import type { AppContext } from "../context.ts";

const ManualLeadSchema = z.object({
  orgId: z.string().uuid(),
  name: z.string().min(1).optional(),
  phone: z.string().min(1),
  email: z.string().email().optional(),
  listingId: z.string().uuid().nullish()
});

export async function manualLeadRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/admin/leads", { preHandler: requireAdminKey }, async (req, reply) => {
    const parsed = ManualLeadSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const result = await ingestLead(ctx.db, ctx.queues, buildManualIngestInput(parsed.data, randomUUID()));
    if (result.outcome === "INVALID_PHONE") {
      await reply.code(400).send({ error: "Invalid phone number", reason: result.reason });
      return;
    }
    await reply.send(result);
  });
}
