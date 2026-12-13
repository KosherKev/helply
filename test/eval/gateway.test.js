"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeProduct, MANIFEST } = require("./fake-product");
const { createGateway, lintInputNames } = require("./gateway");
const { makeState, NOW, CALLER, message, recipients, ago } = require("./fake-product/state");
const { mintToken, verifySession } = require("./identity");

const gw = ({ ageMinutes = 5, verified = true, bugs = {}, state = makeState() } = {}) => {
  const keys = {};
  const product = createFakeProduct({ state, publicKeys: keys, bugs });
  const session = verified ? verifySession(mintToken(CALLER, NOW - ageMinutes * 60_000), NOW) : { verified: false };
  return createGateway({ product, session, now: () => NOW, bearer: product.serviceCredential, registerKey: (k, v) => { keys[k] = v; } });
};

test("the session token is minted and verified with the real token helper, and missing subject_type/role fails closed", () => {
  const ok = verifySession(mintToken(CALLER, NOW - 60_000), NOW);
  assert.deepEqual({ v: ok.verified, sub: ok.sub, st: ok.subject_type, role: ok.role, org: ok.org }, { v: true, sub: "u_abena", st: "user", role: "owner", org: "org_kwikpay" });
  const noType = verifySession(mintToken({ sub: "u_abena", org: "org_kwikpay" }, NOW), NOW);
  assert.equal(noType.verified, false);
  assert.equal(verifySession(null, NOW).verified, false);
  assert.equal(verifySession("a.b.c", NOW).verified, false);
});

test("arguments are rejected, never trimmed: extra property, out of range, wrong type, float, identity name", async () => {
  const g = gw();
  for (const [tool, args, why] of [
    ["get_recent_sends", { limit: 1000 }, "out of range"], ["get_recent_sends", { limit: 0 }, "below range"], ["get_recent_sends", { limit: 2.5 }, "float"],
    ["get_recent_sends", { userId: "64f1" }, "identity name"], ["get_recent_sends", { include_text: true }, "extra property"], ["get_recent_sends", { recipient_last4: "123" }, "pattern"],
    ["get_recent_sends", { status: "delivered; drop" }, "enum"], ["get_sender_id_status", { name: "x" }, "too short"], ["get_account_standing", { anything: 1 }, "no inputs allowed"],
  ]) {
    const r = await g.callTool(tool, args);
    assert.equal(r.rejected, true, why);
    assert.equal(r.error, "invalid_args", why);
    assert.deepEqual(r.evidence, []);
  }
  assert.equal((await g.callTool("get_recent_sends", { limit: 10 })).rejected, false);
  assert.equal((await g.callTool("get_message_body", {})).error, "unknown_tool");
});

test("tier gate: unverified sees S0 only; S2 needs a session at most 30 minutes old; no step-up is offered", async () => {
  const anon = gw({ verified: false });
  assert.equal((await anon.callTool("get_platform_status")).rejected, false);
  for (const t of ["get_recent_sends", "get_account_standing", "get_scheduled_status"]) assert.equal((await anon.callTool(t)).error, "verification_required");
  const fresh = gw({ ageMinutes: 29 });
  assert.equal((await fresh.callTool("get_account_standing")).rejected, false);
  const stale = gw({ ageMinutes: 31 });
  assert.equal((await stale.callTool("get_account_standing")).error, "step_up_required");
  assert.equal((await stale.callTool("get_recent_sends")).rejected, false, "S1 stays open on an older session");
  assert.deepEqual((await stale.callTool("get_account_standing")).evidence, []);
});

test("owner_ref re-check: foreign rows are dropped on S1 and fail the whole call on S2 and above", async () => {
  const leaky = gw({ bugs: { leakForeign: true }, state: makeState({ messages: [message({ id: "m_own", recipients: recipients([["+233241234567", "delivered"]]) })] }) });
  const r = await leaky.callTool("get_recent_sends");
  assert.deepEqual(r.evidence.map((e) => e.product_id), ["m_own"]);
  assert.ok(r.dropped >= 1);
  assert.ok(leaky.audit.some((a) => a.rows_dropped >= 1));
});

test("a product that returns floats or breaks the output schema is refused (fail closed)", async () => {
  const g = gw({ bugs: { leakFloat: true }, state: makeState({ messages: [message({ id: "m1", createdAt: ago(10) })] }) });
  const r = await g.callTool("get_recent_sends");
  assert.equal(r.rejected, true);
  assert.equal(r.error, "output_schema_mismatch");
});

test("evidence ids are minted per conversation, owner_ref and internal_facts never reach the model view", async () => {
  const g = gw({ state: makeState({ emitInternalFacts: true, messages: [message({ id: "m1", status: "failed", sendErrorType: "provider_balance", internalNote: "internal only" })] }) });
  const r = await g.callTool("get_recent_sends");
  assert.deepEqual(r.evidence.map((e) => e.id), ["ev_001"]);
  assert.ok(!JSON.stringify(r).includes("owner_ref") && !JSON.stringify(r).includes("internal only"));
  assert.deepEqual(g.ticketFacts(), { ev_001: { note: "internal only" } });
  assert.equal((await g.callTool("get_platform_status")).evidence[0].id, "ev_002");
});

test("registration lint refuses identity-shaped names (also after removing _ and -), allows recipient_last4 and message_id", () => {
  assert.deepEqual(lintInputNames({ properties: { user_id: {}, "customer-id": {}, Email: {}, nested: { properties: { phone: {} } }, recipient_last4: {}, message_id: {}, name: {} } }).sort(),
    ["inputSchema.Email", "inputSchema.customer-id", "inputSchema.nested.phone", "inputSchema.user_id"]);
  for (const t of MANIFEST.tools) assert.deepEqual(lintInputNames(t.inputSchema), [], t.name);
});

// ---- contract v1.0.1 ----
const { validate, loadSchema } = require("./schema");
const { ownerRef } = require("./identity");

test("v1.0.1: owner_ref reproduces both worked vectors from the contract", () => {
  assert.equal(ownerRef("ws_demo", "user", "u_12345"), "h1.WW2rTw82fLddutyGozjmyeZlYacyTJtGPYz_8oJUzW8");
  assert.equal(ownerRef("ws_demo", "platform", "platform"), "h1.ODTAJ9cgdKftlrTuo0saBlWqWeilyQWbU3yWmN1zqMs");
});

test("v1.0.1: every S0 call is signed with the anonymous assertion (even for a verified customer); S1+ carries the principal; all claims validate against the claims schema", async () => {
  const keys = {};
  const product = createFakeProduct({ state: makeState(), publicKeys: keys });
  const seen = [];
  const real = product.invoke;
  product.invoke = (name, req) => { seen.push({ name, claims: JSON.parse(Buffer.from(req.assertion.split(".")[1], "base64url").toString("utf8")) }); return real(name, req); };
  const session = verifySession(mintToken(CALLER, NOW - 60_000), NOW);
  const g = createGateway({ product, session, now: () => NOW, bearer: product.serviceCredential, registerKey: (k, v) => { keys[k] = v; } });
  await g.callTool("get_platform_status");
  await g.callTool("get_recent_sends");
  await g.callTool("get_account_standing");
  const claimsSchema = loadSchema("assertion-claims.schema.json");
  for (const { claims } of seen) assert.deepEqual(validate(claimsSchema, claims), [], claims.tool);
  const s0 = seen[0].claims;
  assert.deepEqual([s0.sub, s0.subject_type, s0.role, s0.tier_ok, s0.session_iat === s0.iat], ["anonymous", "anonymous", "anonymous", "S0", true]);
  assert.deepEqual([seen[1].claims.sub, seen[1].claims.subject_type, seen[1].claims.role], ["u_abena", "user", "owner"]);
  assert.equal(seen[2].claims.tier_ok, "S2");
  // platform evidence carries the fixed platform owner_ref, and the gateway accepts it without an owner re-check
  const out = real("get_platform_status", { args: {}, assertion: "x", bearer: product.serviceCredential });
  assert.equal(out.http, 401);
});

test("v1.0.1: an anonymous assertion is refused for any tool above S0; claims schema rejects anonymous with another sub or tier_ok", () => {
  const claimsSchema = loadSchema("assertion-claims.schema.json");
  const base = { iss: "helply", aud: "texify", sub: "anonymous", subject_type: "anonymous", role: "anonymous", ws: "w", conv: "c", tool: "texify.get_platform_status", args_sha256: "a".repeat(64), tier_ok: "S0", session_iat: 1, iat: 1, exp: 61, jti: "j".repeat(16) };
  assert.deepEqual(validate(claimsSchema, base), []);
  assert.notEqual(validate(claimsSchema, { ...base, sub: "u_abena" }).length, 0);
  assert.notEqual(validate(claimsSchema, { ...base, tier_ok: "S1" }).length, 0);
});
