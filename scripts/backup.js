"use strict";
/**
 * Backs up the database that the app is configured to use. Safe to run while the API is up.
 *   Postgres (DATABASE_URL set): node scripts/backup.js [dir]   -> backups/helply-<time>.dump via pg_dump (restore with pg_restore)
 *   SQLite  (HELPLY_DB_PATH):    node --experimental-sqlite scripts/backup.js [dir]   (default .data/helply.db)
 */
const { backupDb, backupPostgres, backupDirFor } = require("../src/db/backup");
try { require("../src/loadEnv").loadEnv(); } catch { /* optional */ }

const keepDays = Number(process.env.HELPLY_BACKUP_KEEP_DAYS) || 14;
if (process.env.DATABASE_URL) {
  console.log(`backup written: ${backupPostgres(process.env.DATABASE_URL, process.argv[2] || "backups", { keepDays })}`);
} else {
  const { DatabaseSync } = require("node:sqlite");
  const dbPath = process.env.HELPLY_DB_PATH || ".data/helply.db";
  const db = new DatabaseSync(dbPath);
  console.log(`backup written: ${backupDb(db, process.argv[2] || backupDirFor(dbPath), { keepDays })}`);
  db.close();
}
