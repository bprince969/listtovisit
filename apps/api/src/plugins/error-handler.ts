import type { FastifyInstance } from "fastify";

/**
 * Hook point for a real error-tracking service (Sentry, etc.) — wire `reportError` below to
 * call out to one. For now it just logs structured JSON via Fastify's own pino logger, which
 * already includes a per-request `reqId` for correlation.
 */
function reportError(app: FastifyInstance, err: unknown, context: Record<string, unknown> = {}): void {
  app.log.error({ err, ...context }, "Unhandled error");
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    reportError(app, err, { reqId: req.id });
    const statusCode = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    reply.code(statusCode).send({
      error: statusCode < 500 ? err.message : "Internal server error",
      reqId: req.id
    });
  });

  process.on("unhandledRejection", (reason) => {
    reportError(app, reason);
  });
  process.on("uncaughtException", (err) => {
    reportError(app, err);
  });
}
