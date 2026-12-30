import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { char, customType, datetime } from "drizzle-orm/mysql-core";

/** Ids are made here, not by the database, because MySQL can't hand back the row it just inserted. */
export const uuid = (name: string) => char(name, { length: 36 });
export const primaryId = () => uuid("id").primaryKey().$defaultFn(() => randomUUID());

/** Always UTC. Microseconds, so rows made in the same millisecond still sort in the order they were made. */
export const moment = (name: string) => datetime(name, { mode: "date", fsp: 6 });
export const NOW = sql`(utc_timestamp(6))`;

/** MariaDB returns JSON as text and MySQL as a value, so both are accepted. */
export const json = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => "json",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => (typeof value === "string" ? JSON.parse(value) : value)
});

/** A fixed set of allowed values, for `mysqlEnum` and for types elsewhere. */
export const enumOf = <const T extends readonly [string, ...string[]]>(values: T) => ({ enumValues: values as unknown as [...T] });
