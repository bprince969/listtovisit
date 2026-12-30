import postgres from "postgres";
import { createConnection } from "mysql2/promise";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import { connectionOptions, schema } from "@pt/db";

/**
 * Copies everything from the old PostgreSQL database into an empty MySQL one. The old database is only read.
 *   POSTGRES_URL=postgres://... npm run copy:from-postgres
 * Stop the app first, so nothing changes halfway. DATABASE_URL (MySQL) must have been migrated already.
 */
async function main() {
  const from = process.env.POSTGRES_URL;
  if (!from) throw new Error("Set POSTGRES_URL to the old database's address");
  const source = postgres(from, { max: 1, onnotice: () => {} });
  const target = await createConnection(connectionOptions(process.env.DATABASE_URL ?? ""));
  const tables = Object.values(schema).filter((value) => value instanceof MySqlTable).map((table) => getTableConfig(table));

  try {
    for (const { name } of tables) {
      const [rows] = await target.query("SELECT 1 FROM ?? LIMIT 1", [name]);
      if ((rows as unknown[]).length > 0) throw new Error(`The MySQL table ${name} already has data in it. Nothing was copied.`);
    }
    await target.query("SET SESSION time_zone = '+00:00', foreign_key_checks = 0");
    await target.beginTransaction();
    await source.begin("isolation level repeatable read read only", async (tx) => {
      for (const { name, columns } of tables) {
        const names = columns.map((c) => c.name);
        // Times are copied as text, in UTC, to keep every digit.
        const picks = columns.map((c) => (c.getSQLType().startsWith("datetime") ? `to_char("${c.name}" at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') as "${c.name}"` : `"${c.name}"`));
        let copied = 0;
        for await (const rows of tx.unsafe(`select ${picks.join(", ")} from "${name}"`).cursor(20)) {
          for (const row of rows) {
            const values = columns.map((c) => (c.getSQLType() === "json" ? JSON.stringify(row[c.name]) : row[c.name]));
            await target.query("INSERT INTO ?? (??) VALUES (?)", [name, names, values]);
            copied++;
          }
        }
        const [[count]] = (await target.query("SELECT count(*) AS n FROM ??", [name])) as unknown as [[{ n: number }]];
        if (count.n !== copied) throw new Error(`${name}: read ${copied} rows but saved ${count.n}`);
        console.log(`${name}: ${copied}`);
      }
    });
    await target.query("SET SESSION foreign_key_checks = 1");
    for (const { name, foreignKeys } of tables) {
      for (const key of foreignKeys) {
        const { columns, foreignColumns, foreignTable } = key.reference();
        const [[lost]] = (await target.query("SELECT count(*) AS n FROM ?? a LEFT JOIN ?? b ON b.?? = a.?? WHERE a.?? IS NOT NULL AND b.?? IS NULL", [
          name, getTableConfig(foreignTable).name, foreignColumns[0]!.name, columns[0]!.name, columns[0]!.name, foreignColumns[0]!.name
        ])) as unknown as [[{ n: number }]];
        if (lost.n > 0) throw new Error(`${name}.${columns[0]!.name}: ${lost.n} rows point to something that wasn't copied`);
      }
    }
    await target.commit();
    console.log("Everything was copied.");
  } catch (err) {
    await target.rollback();
    throw err;
  } finally {
    await target.end();
    await source.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
