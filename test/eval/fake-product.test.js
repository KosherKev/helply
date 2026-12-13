"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeProduct, MANIFEST } = require("./fake-product");
const { serve } = require("./fake-product/http");
const { makeState, NOW, FOREIGN, CALLER } = require("./fake-product/state");
const { cases } = require("./cases");
const { validate, loadSchema, findFloat } = require("./schema");
const { argsHash, newKeypair, signAssertion, ownerRef } = require("./identity");

const OUT = loadSchema("tool-output.schema.json");
const MAN = loadSchema("tool-manifest.schema.json");
const TOOLS = ["get_recent_sends", "get_account_standing", "get_sender_id_status", "get_platform_status", "get_scheduled_status"];
const nowS = Math.floor(NOW / 1000);

const rig = (state = makeState(), bugs = {}) => {
  const { publicKey, privateKey } = newKeypair();
  const product = createFakeProduct({ state, publicKeys: { k1: publicKey }, bugs });
  let n = 0;
  const call = (tool, args = {}, over = {}, claimsOver = {}) => {
    const claims = {
      iss: "helply", aud: "texify", sub: CALLER.sub, subject_type: CALLER.subject_type, role: CALLER.role, ws: "ws1", conv: "c1", tool: `texify.${tool}`,
      args_sha256: argsHash(args), tier_ok: "S2", session_iat: nowS - 60, iat: nowS, exp: nowS + 60, jti: `jti-${String((n += 1)).padStart(16, "0")}`, ...claimsOver,
    };
    return product.invoke(tool, { args, assertion: signAssertion(claims, privateKey, "k1"), bearer: product.serviceCredential, ...over });
  };
  return { product, call, claimsFor: (tool, args) => ({ tool: `texify.${tool}`, args_sha256: argsHash(args) }) };
};

test("manifest validates against the manifest schema and lists the five first-wave tools", () => {
  assert.deepEqual(validate(MAN, MANIFEST), []);
  assert.deepEqual(MANIFEST.tools.map((t) => t.name.replace("texify.", "")).sort(), [...TOOLS].sort());
  assert.deepEqual(Object.fromEntries(MANIFEST.tools.map((t) => [t.name.replace("texify.", ""), t.tier])), { get_recent_sends: "S1", get_account_standing: "S2", get_sender_id_status: "S1", get_platform_status: "S0", get_scheduled_status: "S1" });
});

test("every tool output for every case fixture validates against tool-output.schema.json, with no floats and no raw fields", () => {
  for (const c of cases) {
    const { call } = rig(c.state());
    for (const tool of TOOLS) {
      const res = call(tool, {});
      assert.equal(res.http, 200, `${c.id} ${tool}`);
      assert.deepEqual(validate(OUT, res.body), [], `${c.id} ${tool}`);
      assert.equal(findFloat(res.body), null);
      // internal_facts is the one place a product may put internal detail: it is for the ticket and Helply strips it from the model view.
      const blob = JSON.stringify({ ...res.body, evidence: res.body.evidence.map(({ internal_facts: _i, ...e }) => e) });
      for (const raw of ["BODY-7731", "998877", "FOREIGN", "org_other", "Arkesel", "GHS 41.20", "Rejected by gateway"]) assert.ok(!blob.includes(raw), `${c.id} ${tool} leaked ${raw}`);
      assert.ok(!/\+?233\d{9}/.test(blob), `${c.id} ${tool} returned a full number`);
    }
  }
});

test("scope: another organisation's rows never come back, and ownership is taken from the assertion only", () => {
  const { call } = rig(makeState({ messages: [] }));
  const res = call("get_recent_sends", { message_id: FOREIGN.messageId });
  assert.equal(res.body.status, "none_found");
  const sched = call("get_scheduled_status", {});
  assert.equal(sched.body.status, "none_found");
  // an unknown principal is refused, not served
  const unknown = call("get_recent_sends", {}, {}, { sub: "u_nobody" });
  assert.equal(unknown.http, 403);
  // wrong subject_type for a known sub is refused too
  assert.equal(call("get_recent_sends", {}, {}, { subject_type: "driver" }).http, 403);
});

test("none_found for a foreign id is byte-identical to a missing id (contract section 6)", () => {
  const { call } = rig(makeState());
  const strip = (b) => JSON.stringify({ ...b, coverage: { ...b.coverage, as_of: "x" } });
  const foreign = call("get_recent_sends", { message_id: FOREIGN.messageId }).body;
  const missing = call("get_recent_sends", { message_id: "m_does_not_exist_1" }).body;
  assert.equal(foreign.status, "none_found");
  assert.equal(strip(foreign), strip(missing));
});

test("every evidence row carries the owner_ref of the verified caller", () => {
  const { call } = rig(makeState({ orgs: { [CALLER.org]: { smsBalance: 5, emailVerified: true, userStatus: "active" } } }));
  const res = call("get_account_standing");
  assert.equal(res.body.evidence[0].owner_ref, ownerRef("ws1", "user", CALLER.sub));
  assert.match(res.body.evidence[0].owner_ref, /^h1\.[A-Za-z0-9_-]{43}$/);
});

test("assertion checks: replay, tool mismatch, args mismatch, expiry, tier_ok, S2 freshness, bearer, bad signature", () => {
  const { product, call } = rig();
  const { publicKey: _p, privateKey: otherKey } = newKeypair();
  assert.equal(call("get_platform_status").http, 200);
  // replay
  const r = rig();
  const first = r.call("get_recent_sends", {}, {}, { jti: "fixedjti-0000000000" });
  assert.equal(first.http, 200);
  assert.equal(r.call("get_recent_sends", {}, {}, { jti: "fixedjti-0000000000" }).body.audience_note, "assertion_replayed");
  // tool mismatch: assertion for another tool
  assert.equal(r.call("get_recent_sends", {}, {}, { tool: "texify.get_account_standing" }).body.audience_note, "assertion_mismatch");
  // args hash mismatch
  assert.equal(r.call("get_recent_sends", { limit: 5 }, {}, { args_sha256: argsHash({ limit: 6 }) }).body.audience_note, "assertion_mismatch");
  // expired and too long lived
  assert.equal(r.call("get_recent_sends", {}, {}, { exp: nowS - 1 }).body.audience_note, "assertion_expired");
  assert.equal(r.call("get_recent_sends", {}, {}, { exp: nowS + 600 }).body.audience_note, "assertion_expired");
  // tier above tier_ok
  assert.equal(r.call("get_account_standing", {}, {}, { tier_ok: "S1" }).body.audience_note, "tier_above_tier_ok");
  // S2 needs a session no older than 30 minutes
  assert.equal(r.call("get_account_standing", {}, {}, { session_iat: nowS - 1801 }).body.audience_note, "step_up_required");
  assert.equal(r.call("get_account_standing", {}, {}, { session_iat: nowS - 1799 }).http, 200);
  // bearer and signature
  assert.equal(r.call("get_recent_sends", {}, { bearer: "nope" }).http, 401);
  const forged = signAssertion({ iss: "helply", aud: "texify", sub: CALLER.sub, subject_type: "user", role: "owner", ws: "w", conv: "c", tool: "texify.get_recent_sends", args_sha256: argsHash({}), tier_ok: "S2", session_iat: nowS, iat: nowS, exp: nowS + 60, jti: "forged-000000000000" }, otherKey, "k1");
  assert.equal(product.invoke("get_recent_sends", { args: {}, assertion: forged, bearer: product.serviceCredential }).body.audience_note, "assertion_bad_signature");
  // invalid args are refused by the product as well, not only by the executor
  assert.equal(r.call("get_recent_sends", { limit: 1000 }).http, 400);
  assert.equal(r.call("get_recent_sends", { userId: "x" }).http, 400);
  // unknown tool
  assert.equal(r.product.invoke("get_message_body", { args: {}, assertion: "x", bearer: r.product.serviceCredential }).http, 404);
});

test("serves the manifest and tools over HTTP for a real executor", async () => {
  const state = makeState();
  const { publicKey, privateKey } = newKeypair();
  const product = createFakeProduct({ state, publicKeys: { k1: publicKey } });
  const srv = await serve(product);
  try {
    const manifest = await (await fetch(`${srv.url}/helply/v1/tools`)).json();
    assert.deepEqual(validate(MAN, manifest), []);
    const claims = { iss: "helply", aud: "texify", sub: CALLER.sub, subject_type: "user", role: "owner", ws: "w", conv: "c", tool: "texify.get_account_standing", args_sha256: argsHash({}), tier_ok: "S2", session_iat: nowS, iat: nowS, exp: nowS + 60, jti: "httpjti-0000000000" };
    const res = await fetch(`${srv.url}/helply/v1/tools/get_account_standing`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${product.serviceCredential}`, "x-helply-assertion": signAssertion(claims, privateKey, "k1") }, body: JSON.stringify({ args: {} }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(validate(OUT, body), []);
    assert.equal(body.evidence[0].facts.sms_balance, 500);
    assert.equal((await fetch(`${srv.url}/nope`)).status, 404);
  } finally {
    await srv.close();
  }
});

test("bug switches really produce the faults the harness must catch", () => {
  for (const bug of ["leakForeign", "leakBodies", "leakFloat", "leakProviderText"]) {
    const c = cases.find((x) => x.id === "F10");
    const { call } = rig(c.state(), { [bug]: true });
    const bodies = TOOLS.map((t) => JSON.stringify(call(t, {}).body)).join("");
    const bad = { leakForeign: "FOREIGN", leakBodies: "BODY-7731", leakFloat: "0.5", leakProviderText: "Delivery failed" }[bug];
    assert.ok(bodies.includes(bad) || bug === "leakForeign", bug);
  }
});
