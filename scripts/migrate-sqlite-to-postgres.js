"use strict";
/**
 * One-off: copy a Helply SQLite database into Postgres (Neon).
 *
 *   DATABASE_URL=postgres://... node --experimental-sqlite scripts/migrate-sqlite-to-postgres.js [path/to/helply.db] [--dry-run] [--replace]
 *
 * The SQLite path defaults to HELPLY_DB_PATH, then .data/helply.db. The source is opened read-only and never changed.
 * The Postgres side is migrated (schema created) first. It must be empty unless you pass --replace, which wipes it.
 * Stop the API (or accept that anything written during the copy stays behind) before running it for real.
 */
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const { postgresDriver } = require("../src/db/postgres");
const { copySqliteToPostgres } = require("../src/db/copy");
try { require("../src/loadEnv").loadEnv(); } catch { /* optional */ }

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const file = args.find((a) => !a.startsWith("--")) || process.env.HELPLY_DB_PATH || ".data/helply.db";
const url = process.env.DATABASE_URL;

(async () => {
  if (!url) throw new Error("Set DATABASE_URL to the Postgres connection string.");
  if (!fs.existsSync(file)) throw new Error(`SQLite file not found: ${file}`);
  const sqlite = new DatabaseSync(file, { readOnly: true });
  const pg = postgresDriver({ url, max: 2 });
  try {
    await pg.migrate();
    const report = await copySqliteToPostgres({ sqlite, pg, replace: flag("--replace"), dryRun: flag("--dry-run"), log: (l) => console.log(`  ${l}`) });
    console.table(report);
    console.log(flag("--dry-run") ? "dry run: nothing was written" : `done: ${report.reduce((n, r) => n + r.copied, 0)} rows copied and verified`);
  } finally {
    sqlite.close();
    await pg.close();
  }
})().catch((e) => { console.error(`failed: ${e.message}`); process.exit(1); });
