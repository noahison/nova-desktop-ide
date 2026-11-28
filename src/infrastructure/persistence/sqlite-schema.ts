import type Database from "better-sqlite3";

const applied = new WeakMap<Database.Database, Set<string>>();

/**
 * Runs idempotent DDL once per connection instead of on every query.
 * A reopened database is a new connection object and is migrated again.
 */
export function ensureSchema(db: Database.Database, name: string, ddl: string): Database.Database {
  let names = applied.get(db);
  if (!names) { names = new Set(); applied.set(db, names); }
  if (!names.has(name)) {
    db.exec(ddl);
    names.add(name);
  }
  return db;
}

export function countRows(db: Database.Database, sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as { n: number }).n;
}
