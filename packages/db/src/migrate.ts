import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createConnection, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { connectionOptions } from "./client.ts";
import { migrate } from "drizzle-orm/mysql2/migrator";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "../../../.env") });

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");

  const connection = await createConnection(connectionOptions(connectionString));
  console.log(`Running migrations against ${connectionString.replace(/:[^:@/]+@/, ":****@")}`);
  // New tables take this from the database: every language and emoji, and exact matching, because ids
  // and tokens that differ only in capital letters are different.
  await connection.query("ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
  await migrate(drizzle(connection), { migrationsFolder: resolve(__dirname, "../migrations") });
  console.log("Migrations complete.");

  const [rows] = await connection.query<RowDataPacket[]>("SELECT version() AS version, @@global.max_allowed_packet AS packet");
  const { version, packet } = rows[0] as { version: string; packet: number };
  console.log(`Database server: ${version}`);
  // While DEMO_MODE=true files are kept in the database, and a 100 MB video takes 134 MB as text.
  if (packet < 160 * 1024 * 1024) {
    console.warn(`max_allowed_packet is ${Math.round(packet / 1024 / 1024)} MB, so videos over about ${Math.floor((packet / 1024 / 1024) * 0.74)} MB can't be saved while DEMO_MODE=true. Set it to 256M in the MySQL settings.`);
  }
  await connection.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
