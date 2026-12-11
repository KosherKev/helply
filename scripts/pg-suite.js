"use strict";
/**
 * Runs the whole suite against Postgres: HELPLY_TEST_DATABASE_URL=postgres://localhost/helply_test npm run test:pg
 * Every store the tests open gets its own throwaway schema (t_<random>); this script drops them before and after.
 * Use a scratch database, never one that holds real data.
 */
const { spawnSync } = require("node:child_process");
const { Client } = require("pg");

const url = process.env.HELPLY_TEST_DATABASE_URL;
if (!url) {
  console.error("Set HELPLY_TEST_DATABASE_URL to a scratch Postgres database, e.g. postgres://localhost/helply_test");
  process.exit(2);
}

if (/-pooler\./.test(url)) {
  console.error("Use the direct connection string, not the -pooler one: the tests select a schema with a startup option that poolers reject.");
  process.exit(2);
}

const dropTestSchemas = async () => {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const { rows } = await c.query("SELECT nspname FROM pg_namespace WHERE nspname ~ '^t_[0-9a-f]{12}$'");
    for (const r of rows) await c.query(`DROP SCHEMA ${r.nspname} CASCADE`);
    return rows.length;
  } finally { await c.end(); }
};

(async () => {
  await dropTestSchemas();
  const r = spawnSync(process.execPath, ["--experimental-sqlite", "--test", ...process.argv.slice(2)], { stdio: "inherit", env: process.env });
  const n = await dropTestSchemas();
  console.log(`dropped ${n} test schema(s)`);
  process.exit(r.status ?? 1);
})();
