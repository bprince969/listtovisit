import type { FastifyInstance } from "fastify";

/**
 * Keeps the raw request bytes around (on req.rawBody) so webhook signature checks
 * (Meta's X-Hub-Signature-256) can be verified over the exact bytes Meta sent, not
 * a re-serialized copy of the parsed JSON.
 */
export async function registerRawBodyCapture(app: FastifyInstance) {
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    req.rawBody = body as Buffer;
    if (body.length === 0) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(body.toString("utf8")));
    } catch (err) {
      done(err as Error, undefined);
    }
  });
}
