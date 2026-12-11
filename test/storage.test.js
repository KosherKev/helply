"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { openDb } = require("../src/db/db");
const { backupDb, backupPostgres, pgEnv } = require("../src/db/backup");
const { boot } = require("./_helpers");

test("backup: a copy taken while the database is open restores, and old copies are pruned", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helply-bk-"));
  try {
    const db = openDb(path.join(dir, "live.db"));
    db.prepare("INSERT INTO workspaces (id, name, slug, public_key, settings_json, created_at) VALUES ('ws_x', 'Acme', 'acme', 'pk', '{}', 'now')").run();
    const out = path.join(dir, "backups");
    const old = backupDb(db, out, { now: new Date(Date.now() - 20 * 86_400_000) });
    fs.utimesSync(old, new Date(Date.now() - 20 * 86_400_000), new Date(Date.now() - 20 * 86_400_000));
    const fresh = backupDb(db, out, { keepDays: 7 });
    assert.ok(!fs.existsSync(old), "a 20 day old backup is removed");
    assert.ok(fs.existsSync(fresh));
    db.prepare("DELETE FROM workspaces WHERE id = 'ws_x'").run(); // disaster after the backup
    const restored = new DatabaseSync(fresh);
    assert.equal(restored.prepare("SELECT name FROM workspaces WHERE id = 'ws_x'").get().name, "Acme");
    restored.close(); db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("health reports whether the database survives a restart", async () => {
  const s = await boot();
  try {
    assert.equal((await s.call("/health")).data.storage, "memory");
    s.config.dbPath = "x"; s.config.dbDurable = false;
    assert.equal((await s.call("/health")).data.storage, "ephemeral");
    s.config.dbDurable = true;
    assert.equal((await s.call("/health")).data.storage, "durable");
    s.config.dbPath = ""; s.config.dbDurable = false; s.config.databaseUrl = "postgres://x/y";
    assert.equal((await s.call("/health")).data.storage, "durable", "Postgres is durable by nature");
  } finally { await s.close(); }
});

test("postgres backup: pg_dump gets the password through the environment, not the command line, and old dumps are pruned", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helply-pgbk-"));
  try {
    const calls = [];
    const fake = (cmd, args, opts) => { calls.push({ cmd, args, env: opts.env }); fs.writeFileSync(args.find((a) => a.startsWith("--file=")).slice(7), "dump"); };
    const old = path.join(dir, "helply-20200101-000000Z.dump");
    fs.writeFileSync(old, "old");
    fs.utimesSync(old, new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() - 30 * 86_400_000));
    const out = backupPostgres("postgres://helply_user:p%40ss@ep-x.neon.tech/helplydb?sslmode=require", dir, { execFile: fake });
    assert.ok(fs.existsSync(out) && !fs.existsSync(old));
    assert.equal(calls[0].cmd, "pg_dump");
    assert.ok(!calls[0].args.join(" ").includes("p@ss") && !calls[0].args.join(" ").includes("neon"), "no secrets or host on the command line");
    assert.deepEqual([calls[0].env.PGUSER, calls[0].env.PGPASSWORD, calls[0].env.PGHOST, calls[0].env.PGDATABASE, calls[0].env.PGSSLMODE], ["helply_user", "p@ss", "ep-x.neon.tech", "helplydb", "require"]);
    assert.equal(pgEnv("postgres://localhost/x").PGSSLMODE, "prefer");
    assert.equal(pgEnv("postgres://u:p@ep-quiet-sun-pooler.eu-central-1.aws.neon.tech/db").PGHOST, "ep-quiet-sun.eu-central-1.aws.neon.tech", "pg_dump uses the direct host");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
