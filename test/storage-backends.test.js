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
