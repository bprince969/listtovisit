import { randomUUID } from "node:crypto";
import { and, eq, inArray, type SQL } from "drizzle-orm";
import type { MySqlColumn, MySqlTable } from "drizzle-orm/mysql-core";
import { isDuplicate, type Database } from "./client.ts";

/** MySQL can't return the rows a write touched, so these write and then read them, as one step. */

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Executor = Database | Transaction;

type TableWithId = MySqlTable & { id: MySqlColumn };
type Row<T extends MySqlTable> = T["$inferSelect"];
type Insert<T extends MySqlTable> = T["$inferInsert"];
type Changes<T extends MySqlTable> = { [K in keyof Insert<T>]?: Insert<T>[K] | SQL };

// Drizzle's own types can't follow a table that is only known by its type parameter.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

/**
 * Joins the caller's transaction if there is one. Not a nested one: when MySQL cancels a deadlocked
 * transaction the nested part is gone too, and undoing it fails with an error that hides the deadlock.
 */
async function inTransaction<R>(db: Executor, run: (tx: Transaction) => Promise<R>): Promise<R> {
  return "rollback" in db ? run(db) : db.transaction(run);
}

async function read<T extends TableWithId>(db: Executor, table: T, ids: string[]): Promise<Row<T>[]> {
  if (ids.length === 0) return [];
  const rows: Loose[] = await db.select().from(table as Loose).where(inArray(table.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

async function lockIds(tx: Executor, table: TableWithId, where: SQL | undefined): Promise<string[]> {
  if (!where) throw new Error("Refusing to change every row in a table");
  const rows: Loose[] = await tx.select({ id: table.id }).from(table as Loose).where(where).for("update");
  return rows.map((row) => row.id);
}

/** Adds rows and returns them, in the order given. */
export async function insertRows<T extends TableWithId>(db: Executor, table: T, values: Insert<T> | Insert<T>[]): Promise<Row<T>[]> {
  const rows = (Array.isArray(values) ? values : [values]).map((value: Loose) => ({ ...value, id: value.id ?? randomUUID() }));
  if (rows.length === 0) return [];
  await db.insert(table).values(rows as Loose);
  return read(db, table, rows.map((row) => row.id));
}

/** Adds a row unless it would repeat a unique value. Returns whether it was added. */
export async function insertIfNew<T extends MySqlTable>(db: Executor, table: T, value: Insert<T>): Promise<boolean> {
  try {
    await db.insert(table).values(value as Loose);
    return true;
  } catch (err) {
    if (isDuplicate(err)) return false;
    throw err;
  }
}

/** Changes the matching rows and returns them. Of several callers racing for a row, only those it still matches get it. */
export async function updateRows<T extends TableWithId>(db: Executor, table: T, set: Changes<T>, where: SQL | undefined): Promise<Row<T>[]> {
  return inTransaction(db, async (tx) => {
    const ids = await lockIds(tx, table, where);
    if (ids.length > 0) await tx.update(table).set(set as Loose).where(inArray(table.id, ids));
    return read(tx, table, ids);
  });
}

/** Deletes the matching rows and returns how many there were. */
export async function deleteRows(db: Executor, table: TableWithId, where: SQL | undefined): Promise<number> {
  return inTransaction(db, async (tx) => {
    const ids = await lockIds(tx, table, where);
    if (ids.length > 0) await tx.delete(table).where(inArray(table.id, ids));
    return ids.length;
  });
}

/**
 * Adds a row, or changes the one with the same `match` values. Not ON DUPLICATE KEY UPDATE: that
 * also matches the table's other unique columns, and so could change another agency's row.
 */
export async function upsertRow<T extends TableWithId>(
  db: Executor,
  table: T,
  value: Insert<T>,
  options: { match: Array<keyof Insert<T> & string>; set: Changes<T> }
): Promise<Row<T>> {
  const same = and(...options.match.map((key) => eq((table as Loose)[key], (value as Loose)[key])));
  return inTransaction(db, async (tx) => {
    const [existing] = await updateRows(tx, table, options.set, same);
    if (existing) return existing;
    const id = randomUUID();
    try {
      await tx.insert(table).values({ id, ...(value as Loose) });
    } catch (err) {
      // Someone else added it a moment ago, or another unique column is taken, which is a real error.
      const [added] = isDuplicate(err) ? await updateRows(tx, table, options.set, same) : [];
      if (!added) throw err;
      return added;
    }
    return (await read(tx, table, [(value as Loose).id ?? id]))[0]!;
  });
}
