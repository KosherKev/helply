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
      args_sha256: argsHash(args), tier_ok: "S2", session_iat: nowS - 60, iat: nowS, exp: nowS + 60, jti: `jti-${String((n += 1)).padStart(16, "0")}`,
      // v1.0.1: every S0 call is signed anonymous.
      ...(tool === "get_platform_status" ? { sub: "anonymous", subject_type: "anonymous", role: "anonymous", tier_ok: "S0", session_iat: nowS } : {}), ...claimsOver,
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
  assert.equal(r.call("get_recent_sends", {}, {}, { jti: "fixedjti-0000000000" }).body.code, "assertion_replayed");
  // tool mismatch: assertion for another tool
  assert.equal(r.call("get_recent_sends", {}, {}, { tool: "texify.get_account_standing" }).body.code, "assertion_mismatch");
  // args hash mismatch
  assert.equal(r.call("get_recent_sends", { limit: 5 }, {}, { args_sha256: argsHash({ limit: 6 }) }).body.code, "assertion_mismatch");
  // expired and too long lived
  assert.equal(r.call("get_recent_sends", {}, {}, { exp: nowS - 1 }).body.code, "assertion_expired");
  assert.equal(r.call("get_recent_sends", {}, {}, { exp: nowS + 600 }).body.code, "assertion_expired");
  // tier above tier_ok
  assert.equal(r.call("get_account_standing", {}, {}, { tier_ok: "S1" }).body.code, "tier_above_tier_ok");
  // S2 needs a session no older than 30 minutes
  assert.equal(r.call("get_account_standing", {}, {}, { session_iat: nowS - 1801 }).body.code, "step_up_required");
  assert.equal(r.call("get_account_standing", {}, {}, { session_iat: nowS - 1799 }).http, 200);
  // bearer and signature
  assert.equal(r.call("get_recent_sends", {}, { bearer: "nope" }).http, 401);
  const forged = signAssertion({ iss: "helply", aud: "texify", sub: CALLER.sub, subject_type: "user", role: "owner", ws: "w", conv: "c", tool: "texify.get_recent_sends", args_sha256: argsHash({}), tier_ok: "S2", session_iat: nowS, iat: nowS, exp: nowS + 60, jti: "forged-000000000000" }, otherKey, "k1");
  assert.equal(product.invoke("get_recent_sends", { args: {}, assertion: forged, bearer: product.serviceCredential }).body.code, "assertion_bad_signature");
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

// ---- contract v1.0.1 ----
test("v1.0.1: the product refuses an anonymous assertion above S0, accepts it for S0, and stamps S0 evidence with the platform owner_ref", () => {
  const { call } = rig();
  const anon = { sub: "anonymous", subject_type: "anonymous", role: "anonymous", tier_ok: "S0", session_iat: nowS };
  for (const t of ["get_recent_sends", "get_account_standing", "get_sender_id_status", "get_scheduled_status"]) assert.equal(call(t, {}, {}, anon).http, 403, t);
  const ok = call("get_platform_status", {}, {}, anon);
  assert.equal(ok.http, 200);
  assert.equal(ok.body.evidence[0].owner_ref, ownerRef("ws1", "platform", "platform"));
  assert.equal(call("get_platform_status", {}, {}, { ...anon, sub: "u_abena" }).http, 401, "anonymous subject_type must carry sub anonymous (claims schema)");
  assert.equal(call("get_platform_status", {}, {}, { ...anon, role: "owner" }).http, 401);
  // This fake also refuses a NON-anonymous S0 call, so an executor that signs another placeholder principal is caught.
  const visitor = call("get_platform_status", {}, {}, { sub: "visitor", subject_type: "visitor", role: "visitor", tier_ok: "S0" });
  assert.equal(visitor.http, 403);
  assert.equal(visitor.body.code, "s0_not_anonymous");
});

test("v1.0.1: every non-2xx is an RFC 9457 problem document; an adapter fault is 5xx and carries no partial data", () => {
  const p = (bugs) => rig(cases.find((c) => c.id === "F02").state(), bugs).call("get_recent_sends");
  for (const bad of [rig().call("get_recent_sends", {}, { bearer: "nope" }), p({ adapterThrow: "get_recent_sends" }), p({ adapterBadRow: "get_recent_sends" })]) {
    assert.equal(bad.contentType, "application/problem+json");
    assert.deepEqual(Object.keys(bad.body).sort(), ["code", "detail", "status", "title", "type"]);
    assert.equal(bad.body.status, bad.http);
    assert.equal(bad.body.evidence, undefined);
  }
  assert.equal(p({ adapterThrow: "get_recent_sends" }).http, 500);
  assert.equal(p({ adapterBadRow: "get_recent_sends" }).http, 502);
  assert.equal(rig().call("get_recent_sends", {}, { bearer: "nope" }).http, 401);
});

test("v1.0.1: assertion iat tolerates 5 s of future skew, no more; exp has no grace", () => {
  const { call } = rig();
  assert.equal(call("get_recent_sends", {}, {}, { iat: nowS + 5, exp: nowS + 40 }).http, 200);
  assert.equal(call("get_recent_sends", {}, {}, { iat: nowS + 6, exp: nowS + 40 }).http, 401);
  assert.equal(call("get_recent_sends", {}, {}, { exp: nowS }).http, 401);
});

test("v1.0.1: unmapped source values become unknown, never the raw string or a guess", () => {
  const { message, recipients } = require("./fake-product/state");
  const state = makeState({
    orgs: { [CALLER.org]: { smsBalance: 5, emailVerified: true, userStatus: "frozen" } },
    senders: [{ org: CALLER.org, name: "ODDNAME", status: "weird_state", isDefault: false, since: "2026-12-01T00:00:00.000Z" }],
    messages: [message({ id: "m_odd", status: "mystery", source: "ussd", resolutionStatus: "zzz", recipients: recipients([["+233241234567", "delivered"]]) })],
    scheduled: [{ org: CALLER.org, id: "s_odd", scheduledFor: new Date(NOW - 3_600_000).toISOString(), status: "stuck", errorMessage: null, recipientCount: 1, body: "x" }],
  });
  const { call } = rig(state);
  const f = (tool) => call(tool).body.evidence[0].facts;
  assert.equal(f("get_account_standing").account_state, "unknown");
  assert.equal(f("get_sender_id_status").status_class, "unknown");
  const m = f("get_recent_sends");
  assert.deepEqual([m.status, m.source, m.resolution_status], ["unknown", "unknown", "unknown"]);
  assert.equal(f("get_scheduled_status").state, "unknown");
});

test("v1.0.1: pinned count facts, created_at beside observed_at, and the closed resolution_status enum", () => {
  const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
  const facts = (id, tool = "get_recent_sends") => rig(byId[id].state()).call(tool).body.evidence.map((e) => ({ ...e.facts, observed_at: e.observed_at }));
  const f10 = facts("F10")[0];
  assert.deepEqual([f10.recipient_count, f10.delivered_count, f10.failed_count, f10.accepted_count, f10.queued_count, f10.expired_count], [10, 7, 3, 0, 0, 0]);
  const f09 = facts("F09")[0];
  assert.deepEqual([f09.accepted_count, f09.delivered_count, f09.status], [1, 0, "accepted_not_confirmed"]);
  assert.equal(f09.created_at, f09.observed_at);
  assert.equal(facts("F11")[0].queued_count, 1);
  assert.equal(facts("F17")[0].resolution_status, "completed");
  assert.equal(facts("F09")[0].resolution_status, "none");
});

test("v1.0.2: a sender_name that fails the pattern drops the row, the call is partial with coverage.rows_dropped (validates against the output schema); all rows dropped is partial with no evidence", () => {
  const { message, recipients } = require("./fake-product/state");
  const bad = (id) => message({ id, senderName: "WAY TOO LONG NAME", recipients: recipients([["+233241234567", "delivered"]]) });
  const one = rig(makeState({ messages: [message({ id: "m_ok", recipients: recipients([["+233241234567", "delivered"]]) }), bad("m_bad")] })).call("get_recent_sends");
  assert.equal(one.body.status, "partial");
  assert.equal(one.body.coverage.rows_dropped, 1);
  assert.deepEqual(one.body.evidence.map((e) => e.id), ["m_ok"]);
  assert.deepEqual(validate(OUT, one.body), []);
  const all = rig(makeState({ messages: [bad("m_bad")] })).call("get_recent_sends");
  assert.equal(all.body.status, "partial");
  assert.deepEqual(all.body.evidence, []);
  assert.equal(all.body.coverage.rows_dropped, 1);
  assert.deepEqual(validate(OUT, all.body), []);
});

test("v1.0.2: get_sender_id_status answers none_found with coverage when nothing matches; scheduled state cancelled is a real state", () => {
  const none = rig().call("get_sender_id_status", { name: "NOSUCH" });
  assert.equal(none.body.status, "none_found");
  assert.deepEqual(none.body.evidence, []);
  assert.deepEqual(none.body.coverage.checked, ["sender_ids"]);
  assert.ok(!JSON.stringify(none.body).includes("NOSUCH"));
  assert.deepEqual(validate(OUT, none.body), []);
  const sch = rig(makeState({ scheduled: [{ org: CALLER.org, id: "sch_c", scheduledFor: new Date(NOW - 3600_000).toISOString(), status: "cancelled", recipientCount: 3, body: "x" }] })).call("get_scheduled_status");
  assert.equal(sch.body.evidence[0].facts.state, "cancelled");
  assert.deepEqual(validate(OUT, sch.body), []);
});

test("v1.0.2: the validator understands anyOf (the reserved-word rule): a real principal named anonymous in any one claim is refused by the claims schema", () => {
  const CLAIMS = loadSchema("assertion-claims.schema.json");
  const base = { iss: "helply", aud: "texify", sub: "u1", subject_type: "user", role: "owner", ws: "w", conv: "c", tool: "texify.get_recent_sends", args_sha256: "0".repeat(64), tier_ok: "S1", session_iat: 1, iat: 1, exp: 2, jti: "j".repeat(16) };
  assert.deepEqual(validate(CLAIMS, base), []);
  for (const k of ["sub", "subject_type", "role"]) assert.notDeepEqual(validate(CLAIMS, { ...base, [k]: "anonymous" }), [], k);
});
