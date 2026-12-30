import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { connectWhatsAppAccount } from "@pt/app";
import { env } from "../env.ts";
import { requireAdminKey } from "../plugins/require-admin-key.ts";
import type { AppContext } from "../context.ts";

const ConnectSchema = z.object({
  orgId: z.string().uuid(),
  code: z.string().min(1)
});

export async function whatsappConnectRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/admin/whatsapp/connect", { preHandler: requireAdminKey }, async (req, reply) => {
    const parsed = ConnectSchema.safeParse(req.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "Invalid payload", issues: parsed.error.issues });
      return;
    }
    const result = await connectWhatsAppAccount(ctx.db, ctx.providers.whatsapp, env, parsed.data.orgId, parsed.data.code);
    await reply.send(result);
  });
}
