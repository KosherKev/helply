"use strict";
/** node --experimental-sqlite scripts/backup.js [dir]   Backs up HELPLY_DB_PATH (default .data/helply.db). Safe to run while the API is up. */
const { DatabaseSync } = require("node:sqlite");
const { backupDb, backupDirFor } = require("../src/db/backup");
const dbPath = process.env.HELPLY_DB_PATH || ".data/helply.db";
const db = new DatabaseSync(dbPath);
console.log(`backup written: ${backupDb(db, process.argv[2] || backupDirFor(dbPath), { keepDays: Number(process.env.HELPLY_BACKUP_KEEP_DAYS) || 14 })}`);
db.close();
