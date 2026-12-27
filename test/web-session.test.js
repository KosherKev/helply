"use strict";
const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../web/src/app/session-store.js");
const memory = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const session = { token: "hs_test", user: { id: "u1" }, role: "owner", workspace: { id: "w1" } };

test("dashboard session: survives a reload and is removed on sign out", async () => {
  const { readSession, writeSession } = await load();
  const store = memory();
  writeSession(session, store);
  assert.deepEqual(readSession(store), session);
  writeSession(null, store);
  assert.equal(store.m.size, 0);
  assert.equal(readSession(store), null);
});

test("dashboard session: damaged, partial or blocked storage means signed out, never a crash", async () => {
  const { readSession, writeSession } = await load();
  for (const bad of ["not json", "null", "{}", JSON.stringify({ ...session, token: "" }), JSON.stringify({ ...session, role: undefined })]) {
    assert.equal(readSession({ getItem: () => bad }), null, bad);
  }
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  assert.equal(readSession(blocked), null);
  assert.doesNotThrow(() => { writeSession(session, blocked); writeSession(null, blocked); });
  assert.equal(readSession(null), null);
});
