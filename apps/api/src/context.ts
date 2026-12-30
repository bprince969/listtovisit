import { Redis } from "ioredis";
import { createDb, type Database } from "@pt/db";
import { createBullMqQueues, type AppQueues } from "@pt/app";
import { buildProviders, type Providers } from "@pt/integrations";
import { env } from "./env.ts";

export interface AppContext {
  db: Database;
  queues: AppQueues;
  providers: Providers;
}

let context: AppContext | null = null;

export function buildContext(): AppContext {
  if (context) return context;
  const db = createDb(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const { queues } = createBullMqQueues(redis);
  const providers = buildProviders(env);
  context = { db, queues, providers };
  return context;
}
