"use strict";
/**
 * Picks the storage backend (one file, behind one interface):
 *   DATABASE_URL (postgres://...)  -> Postgres (production, Neon)
 *   HELPLY_DB_PATH                 -> SQLite file
 *   neither                        -> in-memory SQLite (tests, quick demos)
 * HELPLY_TEST_DATABASE_URL (tests only) swaps the in-memory default for a throwaway Postgres schema, so the whole suite can run on both.
 */
const crypto = require("node:crypto");
const { openDb } = require("./db");
const { sqliteDriver } = require("./sqlite");

/** @returns {object} a driver; call `await driver.ready` before the first query (migrations). */
const openDriver = ({ databaseUrl = "", dbPath = "" } = {}) => {
  const testUrl = !databaseUrl && !dbPath ? process.env.HELPLY_TEST_DATABASE_URL : "";
  const url = databaseUrl || testUrl;
  if (url) {
    const { postgresDriver } = require("./postgres"); // lazy: SQLite-only installs never load `pg`
    const d = postgresDriver({ url, schema: testUrl ? `t_${crypto.randomBytes(6).toString("hex")}` : null, max: testUrl ? 3 : 10 });
    d.ready = d.migrate();
    d.ready.catch(() => {}); // surfaced by the first query / the entrypoint
    return d;
  }
  const d = sqliteDriver(openDb(dbPath || ":memory:"));
  d.ready = Promise.resolve();
  return d;
};

module.exports = { openDriver, sqliteDriver };
