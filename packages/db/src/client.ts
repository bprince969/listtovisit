import { createPool, type ConnectionOptions, type Pool } from "mysql2";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import * as schema from "./schema/index.ts";

export type Database = MySql2Database<typeof schema>;

let pool: Pool | null = null;

const errorCode = (err: unknown): string | undefined => (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
export const isDuplicate = (err: unknown): boolean => errorCode(err) === "ER_DUP_ENTRY";

/** Two transactions can each hold a row the other needs. MySQL then cancels one completely, so it's safe to run again. */
async function retryDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (errorCode(err) !== "ER_LOCK_DEADLOCK" || attempt === 5) throw err;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 25 * attempt));
    }
  }
}

/**
 * MySQL 8 sends the key that protects the password over the connection itself, which is only safe
 * when nobody can sit in between. For a database on another machine, turn on encryption by adding
 * ?ssl={"rejectUnauthorized":true} to the address.
 */
export function connectionOptions(connectionString: string): ConnectionOptions {
  if (!connectionString.startsWith("mysql://")) throw new Error("DATABASE_URL must look like mysql://user:password@localhost:3306/database");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname);
  return { uri: connectionString, timezone: "Z", charset: "utf8mb4", ...(local ? { allowPublicKeyRetrieval: true } : {}) };
}

export function createDb(connectionString: string): Database {
  pool = createPool({ ...connectionOptions(connectionString), connectionLimit: 10 });
  pool.on("connection", (connection) => {
    // READ COMMITTED: after waiting for a lock, a transaction must see what the other one saved.
    // Strict mode: refuse values that don't fit, where MySQL could otherwise cut them short.
    connection.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
    connection.query("SET SESSION time_zone = '+00:00', sql_mode = 'STRICT_TRANS_TABLES,ONLY_FULL_GROUP_BY,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO'");
  });
  const db: Database = drizzle(pool, { schema, mode: "default" });
  const transaction = db.transaction.bind(db);
  db.transaction = (run, config) => retryDeadlock(() => transaction(run, config));
  return db;
}

export async function closeDb(): Promise<void> {
  const closing = pool;
  pool = null;
  if (closing) await closing.promise().end();
}

export { schema };
