import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { seed } from "./seed.mts";

export function openDatabase(
  path = process.env.DATABASE_PATH ?? "data/store.db",
) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  try {
    db.pragma("busy_timeout=5000");
    db.pragma("foreign_keys=ON");
    db.pragma("journal_mode=WAL");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function migrationFiles() {
  const folder = join(process.cwd(), "drizzle");
  const journal = z
    .object({
      entries: z
        .array(z.object({ tag: z.string().regex(/^\d{4}_[\w-]+$/) }))
        .min(1),
    })
    .parse(
      JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")),
    );
  return journal.entries.map(({ tag }) => {
    const sql = readFileSync(join(folder, tag + ".sql"), "utf8").replace(
      /\r\n/g,
      "\n",
    );
    return { tag, sql, hash: createHash("sha256").update(sql).digest("hex") };
  });
}

const history = (db: Database.Database) =>
  db
    .prepare<[], { tag: string; hash: string }>(
      "SELECT tag,hash FROM __verbl_migrations ORDER BY rowid",
    )
    .all();

export function migrate(db: Database.Database) {
  const files = migrationFiles();
  db.transaction(() => {
    db.exec(
      "CREATE TABLE IF NOT EXISTS __verbl_migrations(tag TEXT PRIMARY KEY, hash TEXT NOT NULL) STRICT",
    );
    const applied = history(db);
    for (const [i, row] of applied.entries()) {
      if (files[i]?.tag !== row.tag || files[i]?.hash !== row.hash)
        throw Error("Migration history mismatch.");
    }
    for (const file of files.slice(applied.length)) {
      db.exec(file.sql);
      db.prepare("INSERT INTO __verbl_migrations VALUES (?,?)").run(
        file.tag,
        file.hash,
      );
    }
  }).immediate();
}

export function ready(db: Database.Database) {
  const files = migrationFiles();
  const applied = history(db);
  const migrated =
    applied.length === files.length &&
    applied.every(
      (row, i) => row.tag === files[i].tag && row.hash === files[i].hash,
    );
  const seeded =
    db
      .prepare(
        "SELECT count(*) FROM seed_profiles WHERE store_id IN ('sweets','grocery') AND seed_version=1",
      )
      .pluck()
      .get() === 2;
  return { migrated, seeded };
}

let current: Database.Database | undefined;
export function database() {
  if (!current) {
    const db = openDatabase();
    try {
      migrate(db);
      seed(db);
      current = db;
    } catch (error) {
      db.close();
      throw error;
    }
  }
  return current;
}

export function closeDatabase() {
  current?.close();
  current = undefined;
}
