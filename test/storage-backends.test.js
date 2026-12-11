"use strict";
/** Behaviour that must be identical on SQLite and Postgres. The Postgres-only checks run when HELPLY_TEST_DATABASE_URL is set (npm run test:pg). */
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./_helpers");
const { createStore } = require("../src/store/store");

test("concurrent tickets in one workspace get distinct sequential ids", async () => {
  const store = createStore();
  try {
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => store.repo.createTicket("ws_default", { title: `T${i}` })));
    const ids = made.map((t) => t.id).sort();
    assert.equal(new Set(ids).size, 12, "no duplicate ids");
    assert.equal(ids[0], "T-0001");
    assert.equal(ids[11], "T-0012");
  } finally { await store.close(); }
});

test("text search ignores case and treats % and _ literally", async () => {
  const s = await boot();
  try {
    const o = await s.register();
    await s.repo.createTicket(o.ws, { title: "Refund for ORDER 100%", customerMessage: "please" });
    await s.repo.createTicket(o.ws, { title: "Something else", customerMessage: "please" });
    assert.equal((await s.call("/v1/tickets?q=order", { token: o.token })).data.data.length, 1, "case-insensitive");
    assert.equal((await s.call("/v1/tickets?q=100%25", { token: o.token })).data.data.length, 1, "% is literal");
    assert.equal((await s.call("/v1/tickets?q=%25", { token: o.token })).data.data.length, 1, "a bare % does not match everything");
  } finally { await s.close(); }
});

test("a failed erasure rolls back completely", async () => {
  const s = await boot();
  try {
    const o = await s.register();
    const conv = await s.repo.createConversation(o.ws, { customerId: "usr_x" });
    await s.repo.addMessage(o.ws, conv.id, { role: "customer", text: "hi" });
    await assert.rejects(s.repo.driver.tx(async (t) => {
      await t.run("DELETE FROM messages WHERE workspace_id = ?", [o.ws]);
      throw new Error("boom");
    }), /boom/);
    assert.equal((await s.repo.listMessages(o.ws, conv.id)).length, 1, "the delete was rolled back");
  } finally { await s.close(); }
});

const PG = process.env.HELPLY_TEST_DATABASE_URL;

test("postgres: every SQLite table and column exists, tenant tables carry workspace_id, audit events are immutable", { skip: !PG }, async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { DatabaseSync } = require("node:sqlite");
  const { openDb } = require("../src/db/db");
  const lite = openDb(":memory:");
  const store = createStore();
  try {
    await store.ready;
    assert.equal(store.driver.dialect, "postgres");
    const liteTables = lite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'").all().map((r) => r.name);
    for (const t of liteTables) {
      const want = lite.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).sort();
      const got = (await store.driver.all("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?", [t])).map((r) => r.column_name).sort();
      assert.deepEqual(got, want, `columns of ${t}`);
    }
    const tenant = (await store.driver.all("SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'workspace_id'", [])).map((r) => r.table_name);
    for (const t of liteTables.filter((x) => !["workspaces", "users", "password_resets"].includes(x))) assert.ok(tenant.includes(t), `${t} has workspace_id`);
    await store.driver.run("INSERT INTO audit_events (id, workspace_id, actor_type, action, created_at) VALUES ('e','ws_default','system','x','t')", []);
    await assert.rejects(store.driver.run("UPDATE audit_events SET action = 'y'", []), /immutable/);
    await assert.rejects(store.driver.run("DELETE FROM audit_events", []), /immutable/);
    assert.ok(fs.readdirSync(path.join(__dirname, "..", "migrations", "postgres")).length >= 1);
    assert.ok(DatabaseSync);
  } finally { lite.close(); await store.close(); }
});

test("postgres: copying a SQLite database moves every row, keeps ticket numbering, and refuses a non-empty target", { skip: !PG }, async () => {
  const { openDb } = require("../src/db/db");
  const { sqliteDriver } = require("../src/db/sqlite");
  const { postgresDriver } = require("../src/db/postgres");
  const { copySqliteToPostgres } = require("../src/db/copy");
  const { createRepo } = require("../src/store/repo");
  const crypto = require("node:crypto");

  const lite = openDb(":memory:");
  const from = createRepo(sqliteDriver(lite));
  await from.createWorkspace({ id: "ws_a", name: "Acme", slug: "acme" });
  const conv = await from.createConversation("ws_a", { customerId: "usr_1" });
  await from.addMessage("ws_a", conv.id, { role: "customer", text: "hello", meta: { releasedAt: "2026-01-01T00:00:00.000Z" } });
  await from.createTicket("ws_a", { title: "one", conversationId: conv.id, rootCause: { summary: "Gateway timeout." } });
  await from.createTicket("ws_a", { title: "two" });
  await from.addAudit("ws_a", { action: "x", detail: { a: 1 } });
  await from.addKnowledge("ws_a", { title: "Returns", text: "Returns accepted within seven days of delivery." });

  const schema = `t_${crypto.randomBytes(6).toString("hex")}`;
  const pg = postgresDriver({ url: PG, schema, max: 2 });
  try {
    await pg.migrate();
    const report = await copySqliteToPostgres({ sqlite: lite, pg });
    assert.ok(report.every((r) => r.source === r.copied));
    const to = createRepo(pg);
    assert.equal((await to.listTickets("ws_a", {})).data.length, 2);
    assert.equal((await to.getTicket("ws_a", "T-0002")).title, "two");
    assert.equal((await to.createTicket("ws_a", { title: "three" })).id, "T-0003", "numbering continues");
    assert.equal((await to.listMessages("ws_a", conv.id))[0].meta.releasedAt, "2026-01-01T00:00:00.000Z");
    assert.match((await to.retrieve("ws_a", "returns accepted within seven days", 1))[0].text, /seven days/);
    assert.equal((await to.listAudit("ws_a", {})).data[0].detail.a, 1);
    // a new row after the copy must get a fresh serial value, not collide with the copied ones
    const c2 = await to.createConversation("ws_a", { customerId: "usr_2" });
    assert.ok(c2.id);
    await assert.rejects(copySqliteToPostgres({ sqlite: lite, pg }), /not empty/);
    await copySqliteToPostgres({ sqlite: lite, pg, replace: true });
    assert.equal((await to.listTickets("ws_a", {})).data.length, 2, "--replace starts over");
  } finally {
    await pg.run(`DROP SCHEMA ${schema} CASCADE`, []).catch(() => {});
    await pg.close();
    lite.close();
  }
});

test("postgres connection settings: full TLS verification, bounded connect time, small pool, startup options only for test schemas", () => {
  const { poolConfig, strictTls } = require("../src/db/postgres");
  assert.equal(strictTls("postgres://u:p@h/db?sslmode=require&channel_binding=require"), "postgres://u:p@h/db?sslmode=verify-full&channel_binding=require");
  assert.equal(strictTls("postgres://u:p@h/db?sslmode=disable"), "postgres://u:p@h/db?sslmode=disable");
  assert.equal(strictTls("postgres://localhost/db"), "postgres://localhost/db");
  const c = poolConfig({ url: "postgres://localhost/db" });
  assert.equal(c.max, 5);
  assert.ok(c.connectionTimeoutMillis > 0 && c.idleTimeoutMillis < 60_000);
  assert.equal(c.options, undefined, "production sends no startup options (transaction-mode poolers reject them)");
  assert.match(poolConfig({ url: "postgres://localhost/db", schema: "t_abc" }).options, /search_path=t_abc/);
});

test("postgres: several instances migrating at once all succeed, and no advisory lock is left behind", { skip: !PG }, async () => {
  const { postgresDriver } = require("../src/db/postgres");
  const schema = `t_${require("node:crypto").randomBytes(6).toString("hex")}`;
  const drivers = Array.from({ length: 3 }, () => postgresDriver({ url: PG, schema, max: 1 }));
  try {
    await Promise.all(drivers.map((d) => d.migrate()));
    const files = require("node:fs").readdirSync(require("../src/db/postgres").PG_MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).length;
    assert.equal((await drivers[0].get("SELECT COUNT(*) AS n FROM schema_migrations", [])).n, files, "each migration recorded once");
    // Only this test's own backends: other test processes may be migrating right now and legitimately hold the lock.
    for (const d of drivers) {
      const held = await d.get("SELECT COUNT(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()", []);
      assert.equal(held.n, 0, "no lock left on a pooled connection");
    }
  } finally {
    await drivers[0].run(`DROP SCHEMA ${schema} CASCADE`, []).catch(() => {});
    await Promise.all(drivers.map((d) => d.close()));
  }
});

test("postgres: a distant database is given more than Node's 250 ms per address to connect", async () => {
  const net = require("node:net");
  const { postgresDriver } = require("../src/db/postgres");
  net.setDefaultAutoSelectFamilyAttemptTimeout(250);
  await postgresDriver({ url: "postgres://127.0.0.1:1/none" }).close(); // never connects
  assert.ok(net.getDefaultAutoSelectFamilyAttemptTimeout() >= 5000);
});
