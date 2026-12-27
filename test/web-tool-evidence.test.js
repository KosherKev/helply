"use strict";
const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../web/src/components/toolEvidence.js");

test("tool evidence is told apart from log lines and shown as named facts", async () => {
  const m = await load();
  assert.equal(m.isToolEvidence({ id: "ev_1", kind: "account", observed_at: "2026-12-27T05:00:00Z", facts: { sms_balance: 0 } }), true);
  assert.equal(m.isToolEvidence({ id: "L1", time: "2026-12-27T05:00:00Z", method: "GET" }), false);
  assert.deepEqual(m.factList({ sms_balance: 0, email_verified: true, low_balance: false, since: null }), [["sms balance", "0"], ["email verified", "yes"], ["low balance", "no"], ["since", "—"]]);
  assert.equal(m.kindLabel("sms_message"), "sms message");
});

test("a missing or unreadable record date shows a dash, never Invalid Date", async () => {
  const { recordDate } = await load();
  for (const bad of [undefined, "", "soon"]) assert.equal(recordDate(bad), "—");
  assert.notEqual(recordDate("2026-12-27T05:00:00Z"), "—");
});
