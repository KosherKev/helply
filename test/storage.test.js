"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { openDb } = require("../src/db/db");
const { backupDb } = require("../src/db/backup");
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
  } finally { await s.close(); }
});
