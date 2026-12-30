import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  handleBookSiteVisit,
  handleGetListingDetails,
  handleListNearbyListings,
  handleMarkDoNotCall,
  handleOnEnd,
  handleOnStart,
  handleSearchListings,
  handleSendPropertyPack
} from "@pt/app";
import { env } from "../env.ts";
import { requireSarvamToken } from "../plugins/require-sarvam-token.ts";
import type { AppContext } from "../context.ts";

const CallIdSchema = z.object({
  interaction_id: z.string().nullish(),
  user_identifier: z.string().nullish(),
  call_ref: z.string().nullish()
});

function toIds(body: z.infer<typeof CallIdSchema>) {
  return { interactionId: body.interaction_id, phone: body.user_identifier, callRef: body.call_ref };
}

export async function sarvamRoutes(app: FastifyInstance, ctx: AppContext) {
  app.addHook("preHandler", requireSarvamToken);

  app.post("/sarvam/on-start", async (req, reply) => {
    const body = CallIdSchema.parse(req.body);
    const result = await handleOnStart(ctx.db, ctx.queues, toIds(body));
    if (!result) {
      await reply.code(404).send({ error: "Call not found" });
      return;
    }
    await reply.send(result.variables);
  });

  app.post("/sarvam/tools/send-property-pack", async (req, reply) => {
    const body = CallIdSchema.extend({ whatsapp_number: z.string().nullish(), project_name: z.string().nullish() }).parse(req.body);
    const result = await handleSendPropertyPack(
      ctx.db,
      ctx.providers.whatsapp,
      env,
      toIds(body),
      body.whatsapp_number ?? undefined,
      body.project_name ?? undefined
    );
    await reply.send(result);
  });

  app.post("/sarvam/tools/list-nearby-listings", async (req, reply) => {
    const body = CallIdSchema.parse(req.body);
    const result = await handleListNearbyListings(ctx.db, toIds(body));
    await reply.send(result);
  });

  app.post("/sarvam/tools/search-listings", async (req, reply) => {
    const body = CallIdSchema.extend({
      property_type: z.string().nullish(),
      budget: z.union([z.string(), z.number()]).nullish(),
      location: z.string().nullish()
    }).parse(req.body);
    const result = await handleSearchListings(ctx.db, toIds(body), {
      propertyType: body.property_type,
      budget: body.budget == null ? null : String(body.budget),
      location: body.location
    });
    await reply.send(result);
  });

  app.post("/sarvam/tools/get-listing-details", async (req, reply) => {
    const body = CallIdSchema.extend({ project_name: z.string() }).parse(req.body);
    const result = await handleGetListingDetails(ctx.db, toIds(body), body.project_name);
    await reply.send(result);
  });

  app.post("/sarvam/tools/book-site-visit", async (req, reply) => {
    const body = CallIdSchema.extend({ visit_datetime: z.string(), project_name: z.string().nullish() }).parse(req.body);
    const result = await handleBookSiteVisit(ctx.db, ctx.queues, toIds(body), body.visit_datetime, body.project_name ?? undefined);
    await reply.send(result);
  });

  app.post("/sarvam/tools/mark-do-not-call", async (req, reply) => {
    const body = CallIdSchema.parse(req.body);
    const result = await handleMarkDoNotCall(ctx.db, toIds(body));
    await reply.send(result);
  });

  app.post("/sarvam/on-end", async (req, reply) => {
    const body = CallIdSchema.extend({
      call_length: z.union([z.string(), z.number()]).nullish(),
      call_outcome: z.string().nullish(),
      transcript: z.string().nullish(),
      recording_url: z.string().nullish()
    }).parse(req.body);

    const result = await handleOnEnd(ctx.db, ctx.queues, toIds(body), {
      callLength: body.call_length,
      callOutcome: body.call_outcome,
      transcript: body.transcript,
      recordingUrl: body.recording_url
    });
    await reply.send({ ok: Boolean(result) });
  });
}
