"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, identityFor, WS } = require("./_tools-setup");
const { tool, manifest, defaultTools, row, found, coverage, WINDOW } = require("./_fake-product");
const { lintManifest, isIdentityShaped, TIERS } = require("../src/tools/lint");
const { canonicalize, argsSha256 } = require("../src/tools/jcs");
const { ownerRef } = require("../src/tools");

const ready = async (opts) => { const s = await setup(opts); await s.connect(); await s.enableAll(); return s; };
const ownRows = (s, ids = ["m1"]) => (c) => found(ids.map((i) => row(i, s.fake.ownerFor(c))));

// ── The three invariant tests (CLAUDE.md invariant 2). Each must fail the build if its guard is removed. ──

test("INVARIANT 2.1: no registered tool input schema contains an identity-shaped field", async () => {
  const s = await ready();
  try {
    const walk = (schema, out = []) => {
      for (const [k, v] of Object.entries(schema.properties || {})) { out.push(k); walk(v, out); }
      if (schema.items) walk(schema.items, out);
      return out;
    };
    const registered = await s.tools.registry.list(WS);
    assert.ok(registered.length >= 3);
    for (const t of registered) {
      for (const name of walk(t.inputSchema)) {
        assert.ok(!/userid|customerid|orgid|accountid|email|phone/.test(name.toLowerCase().replace(/[_-]/g, "")), `${t.name} has identity-shaped input "${name}"`);
      }
    }
    // And the guard itself: a manifest that tries to register one stores nothing.
    for (const bad of ["userId", "customer_id", "ORG-ID", "accountId", "Email", "phone", "customer_email", "phone_number"]) {
      s.fake.state.manifest = manifest([...defaultTools(), tool("texify.get_other", "S1", { [bad]: { type: "string", maxLength: 40, pattern: "^[a-z0-9]+$" } })]);
      await assert.rejects(() => s.tools.registry.sync(WS, "texify"), (e) => e.code === "manifest_rejected" && /identity-shaped/.test(e.message), `registered ${bad}`);
    }
    assert.equal((await s.tools.registry.list(WS)).length, 3, "a rejected manifest stores nothing, not even its good tools");
  } finally { await s.close(); }
});

test("INVARIANT 2.2: extra or out-of-range arguments are rejected, not trimmed, and nothing is fetched", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s);
    const id = identityFor(s.clock);
    const bad = [
      { window_hours: 1000 }, // out of range (the model's "limit 1000")
      { window_hours: 0 },
      { window_hours: 5.5 }, // float
      { window_hours: "5" }, // wrong type, not coerced
      { include_body: true }, // extra property
      { recipient_last4: " 1234" }, // not trimmed
      { recipient_last4: "12345" },
      { recipient_last4: "12a4" },
      { userId: "someone_else" }, // identity smuggled in as an extra property
    ];
    for (const args of bad) {
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args }], { identity: id, conv: `c_${JSON.stringify(args)}` });
      assert.equal(r.status, "refused", JSON.stringify(args));
      assert.equal(r.refusal, "invalid_arguments", JSON.stringify(args));
      assert.deepEqual(r.evidence, []);
    }
    assert.equal(s.fake.calls.length, 0, "the product was never called");
    const ok = await s.run([{ tool: "texify.get_recent_sends", args: { window_hours: 72, recipient_last4: "1234" } }], { identity: id, conv: "c_ok" });
    assert.equal(ok[0].status, "found");
    assert.deepEqual(s.fake.calls[0].args, { window_hours: 72, recipient_last4: "1234" }, "valid args pass through unchanged");
    const rejected = (await s.audit()).filter((a) => a.refusal === "invalid_arguments");
    assert.equal(rejected.length, bad.length, "every rejection is audited");
  } finally { await s.close(); }
});

test("INVARIANT 2.3: a tier above the session level returns step_up_required and fetches nothing", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s);
    // S1 without any verified identity, S1 with a token missing subject_type/role, S2 with a token older than 30 minutes.
    const cases = [
      ["texify.get_recent_sends", null, "identity_required"],
      ["texify.get_recent_sends", identityFor(s.clock, { subject_type: undefined, role: undefined }), "missing_subject_type_or_role"],
      ["texify.get_recent_sends", { ok: false, reason: "expired" }, "identity_required"],
      ["texify.get_account_standing", null, "identity_required"],
      ["texify.get_account_standing", identityFor(s.clock, {}, { ageMs: 31 * 60_000 }), "session_too_old"],
    ];
    // a token cannot be minted 31 minutes old and still verify (15 min lifetime), so check the gate with the claims a long-lived session would hold
    cases[4][1] = { ok: true, claims: { userId: "cust_1", subjectType: "user", role: "owner", iat: Math.floor((s.clock.t - 31 * 60_000) / 1000) } };
    for (const [name, identity, reason] of cases) {
      const [r] = await s.run([{ tool: name, args: {} }], { identity, conv: `c_${name}_${reason}` });
      assert.equal(r.status, "refused");
      assert.equal(r.refusal, "step_up_required", `${name} ${reason}`);
      assert.equal(r.detail.reason, reason);
      assert.deepEqual(r.evidence, []);
    }
    assert.equal(s.fake.calls.length, 0, "nothing was fetched");
    const fresh = { ok: true, claims: { userId: "cust_1", subjectType: "user", role: "owner", iat: Math.floor((s.clock.t - 29 * 60_000) / 1000) } };
    s.fake.state.handler = (c) => found([row("a1", s.fake.ownerFor(c), { account_state: "active", sms_balance: 120 })]);
    const [ok] = await s.run([{ tool: "texify.get_account_standing", args: {} }], { identity: fresh, conv: "c_fresh" });
    assert.equal(ok.status, "found", "29 minutes old is still inside the S2 window");
    assert.equal(s.fake.calls.length, 1);
  } finally { await s.close(); }
});

// ── Lint ────────────────────────────────────────────────────────────────

test("lint: identity-shaped names are caught case-insensitively and after removing _ and -, ids that are not identities pass", () => {
  for (const n of ["userId", "USER_ID", "user-id", "customerId", "orgId", "accountId", "email", "phone", "customer_email", "phone_number"]) assert.equal(isIdentityShaped(n), true, n);
  for (const n of ["recipient_last4", "message_id", "name", "window_hours", "status", "limit", "sender_name"]) assert.equal(isIdentityShaped(n), false, n);
});

test("lint: S3 tools are refused at registration; unbounded or free-form inputs are refused", () => {
  const lint = (t) => lintManifest(manifest([t]));
  assert.equal(lint(tool("texify.a_tool", "S1", WINDOW)).ok, true);
  assert.match(lint(tool("texify.a_tool", "S3")).errors.join(), /S3 tools are refused/);
  assert.equal(TIERS.includes("S3"), true);
  const refuse = (props, re) => assert.match(lint(tool("texify.a_tool", "S1", props)).errors.join(), re);
  refuse({ q: { type: "string", maxLength: 20 } }, /pattern or an enum/);
  refuse({ q: { type: "string", pattern: "^a$" } }, /maxLength/);
  refuse({ n: { type: "integer", minimum: 1 } }, /minimum and maximum/);
  refuse({ n: { type: "number", minimum: 1, maximum: 2 } }, /not allowed/);
  refuse({ l: { type: "array", items: { type: "integer", minimum: 1, maximum: 2 } } }, /maxItems/);
  refuse({ o: { oneOf: [{ type: "string" }] } }, /not allowed/);
  const open = tool("texify.a_tool", "S1"); open.inputSchema.additionalProperties = true;
  assert.match(lint(open).errors.join(), /additionalProperties must be false/);
  assert.match(lintManifest(manifest([tool("other.a_tool", "S1")])).errors.join(), /must start with "texify\."/);
  assert.equal(lintManifest({ ...manifest([]), contract_version: "2.0" }).ok, false);
});

// ── Registry ────────────────────────────────────────────────────────────

test("registry: tools are off by default, enabling needs the exact current hash, and a changed tool is parked until re-approved", async () => {
  const s = await setup();
  try {
    await s.connect();
    s.fake.state.handler = ownRows(s);
    const id = identityFor(s.clock);
    let [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id });
    assert.equal(r.refusal, "tool_not_available", "default off");

    const listed = await s.tools.registry.list(WS);
    const t = listed.find((x) => x.name === "texify.get_recent_sends");
    assert.equal(t.state, "disabled");
    await assert.rejects(() => s.tools.registry.setEnabled(WS, t.name, { enabled: true, approveHash: "0".repeat(64) }), (e) => e.code === "approval_mismatch");
    await assert.rejects(() => s.tools.registry.setEnabled(WS, t.name, { enabled: true }), (e) => e.code === "approval_mismatch");
    await s.tools.registry.setEnabled(WS, t.name, { enabled: true, approveHash: t.manifestHash });
    [r] = await s.run([{ tool: t.name, args: {} }], { identity: id, conv: "c2" });
    assert.equal(r.status, "found");

    // The product widens the tool (a new input): same name, new hash.
    s.fake.state.manifest = manifest(defaultTools().map((x) => (x.name === t.name ? { ...x, inputSchema: { ...x.inputSchema, properties: { ...x.inputSchema.properties, window_hours: { type: "integer", minimum: 1, maximum: 720 } } } } : x)));
    await s.tools.registry.sync(WS, "texify");
    const changed = (await s.tools.registry.list(WS)).find((x) => x.name === t.name);
    assert.equal(changed.state, "needs_reapproval");
    assert.equal(changed.changed, true);
    const before = s.fake.calls.length;
    [r] = await s.run([{ tool: t.name, args: {} }], { identity: id, conv: "c3" });
    assert.equal(r.refusal, "tool_not_available");
    assert.equal(s.fake.calls.length, before, "a changed tool fetches nothing until re-approved");
    await assert.rejects(() => s.tools.registry.setEnabled(WS, t.name, { enabled: true, approveHash: t.manifestHash }), (e) => e.code === "approval_mismatch", "the OLD hash cannot approve the new tool");
    await s.tools.registry.setEnabled(WS, t.name, { enabled: true, approveHash: changed.manifestHash });
    [r] = await s.run([{ tool: t.name, args: { window_hours: 72 } }], { identity: id, conv: "c4" });
    assert.equal(r.status, "found");

    // A tool the product stops publishing is switched off.
    s.fake.state.manifest = manifest(defaultTools().filter((x) => x.name !== t.name));
    await s.tools.registry.sync(WS, "texify");
    assert.equal((await s.tools.registry.list(WS)).find((x) => x.name === t.name).state, "disabled");
  } finally { await s.close(); }
});

test("registry: a tier can be raised by an admin, never lowered, and never to S3; workspaces do not share registries", async () => {
  const s = await setup();
  try {
    await s.connect();
    await s.enableAll();
    const n = "texify.get_recent_sends";
    const up = await s.tools.registry.setEnabled(WS, n, { tierFloor: "S2" });
    assert.equal(up.tier, "S2");
    assert.equal(up.declaredTier, "S1");
    await assert.rejects(() => s.tools.registry.setEnabled(WS, n, { tierFloor: "S1" }), (e) => e.code === "tier_cannot_be_lowered");
    await assert.rejects(() => s.tools.registry.setEnabled(WS, "texify.get_account_standing", { tierFloor: "S1" }), (e) => e.code === "tier_cannot_be_lowered");
    await assert.rejects(() => s.tools.registry.setEnabled(WS, n, { tierFloor: "S3" }), (e) => e.status === 400);
    // the raised tier is what the gate uses: a stale session is now refused on this tool
    s.fake.state.handler = ownRows(s);
    const stale = { ok: true, claims: { userId: "cust_1", subjectType: "user", role: "owner", iat: Math.floor((s.clock.t - 40 * 60_000) / 1000) } };
    const [r] = await s.run([{ tool: n, args: {} }], { identity: stale });
    assert.equal(r.refusal, "step_up_required");

    await s.store.repo.createWorkspace({ id: "ws_other", name: "Other", slug: "other" });
    assert.deepEqual(await s.tools.registry.list("ws_other"), []);
    const [x] = await s.run([{ tool: "texify.get_platform_status", args: {} }], { ws: "ws_other" });
    assert.equal(x.refusal, "tool_not_available");
  } finally { await s.close(); }
});

// ── Assertion signing ───────────────────────────────────────────────────

test("assertion: signed with the workspace key, identity from the token only, args hash over canonical JSON, short and single-use", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s);
    const id = identityFor(s.clock, { sub: "cust_77", subject_type: "student", role: "member" });
    await s.run([{ tool: "texify.get_recent_sends", args: { recipient_last4: "0042", window_hours: 24 } }], { identity: id, conv: "c_sign" });
    await s.run([{ tool: "texify.get_recent_sends", args: { recipient_last4: "0042", window_hours: 24 } }], { identity: id, conv: "c_sign" });
    const [a, b] = s.fake.calls;
    assert.equal(a.claims.sub, "cust_77");
    assert.equal(a.claims.subject_type, "student");
    assert.equal(a.claims.role, "member");
    assert.equal(a.claims.ws, WS);
    assert.equal(a.claims.conv, "c_sign");
    assert.equal(a.claims.aud, "texify");
    assert.equal(a.claims.iss, "helply");
    assert.equal(a.claims.tier_ok, "S1");
    assert.equal(a.claims.session_iat, id.claims.iat);
    assert.ok(a.claims.exp - a.claims.iat <= 60);
    assert.equal(a.kid, s.firstKid);
    assert.equal(a.claims.args_sha256, argsSha256({ window_hours: 24, recipient_last4: "0042" }), "key order does not matter");
    assert.notEqual(a.claims.jti, b.claims.jti);
    assert.ok(a.claims.jti.length >= 16 && a.claims.jti.length <= 64);
    // the product's replay store refuses a repeat of the same jti: that is what single-use means here
    assert.equal(s.fake.seenJti.size, 2);
  } finally { await s.close(); }
});

test("assertion: every S0 call is anonymous, verified customers included, and S0 rows are not re-checked", async () => {
  const s = await ready();
  try {
    const platform = ownerRef({ ws: WS, subjectType: "platform", id: "platform" });
    s.fake.state.handler = () => ({ ok: true, status: "found", evidence: [row("p1", platform, { sms_sending: "normal", kind: "none" })], coverage: coverage(1) });
    const [r] = await s.run([{ tool: "texify.get_platform_status", args: {} }], { identity: identityFor(s.clock) });
    assert.equal(r.status, "found", "the platform row survives: S0 has no owner re-check");
    assert.equal(r.evidence.length, 1);
    const c = s.fake.calls[0].claims;
    assert.deepEqual([c.sub, c.subject_type, c.role, c.tier_ok], ["anonymous", "anonymous", "anonymous", "S0"]);
    assert.notEqual(c.sub, "u_12345", "a verified customer id never rides on an S0 call");
    const [r2] = await s.run([{ tool: "texify.get_platform_status", args: {} }], { identity: null, conv: "c_anon" });
    assert.equal(r2.status, "found", "an unverified visitor may call S0");
    assert.equal(s.fake.calls[1].claims.sub, "anonymous");
    // a customer-owned ref on an S0 row is not compared (nothing to compare against), but a malformed one fails the call
    s.fake.state.handler = () => ({ ok: true, status: "found", evidence: [row("p1", "not-an-owner-ref", { sms_sending: "normal" })], coverage: coverage(1) });
    s.clock.advance(61_000);
    const [bad] = await s.run([{ tool: "texify.get_platform_status", args: {} }], { identity: null, conv: "c_anon2" });
    assert.equal(bad.status, "error");
    assert.equal(bad.refusal, "schema_mismatch");
  } finally { await s.close(); }
});

test("a customer token using anonymous as sub, subject_type or role is refused at verify, and again by the executor", async () => {
  const s = await ready();
  try {
    for (const claims of [{ subject_type: "anonymous" }, { role: "anonymous" }, { sub: "anonymous" }]) {
      const id = identityFor(s.clock, claims);
      assert.equal(id.ok, false, JSON.stringify(claims));
      assert.equal(id.reason, "anonymous_principal");
    }
    // a token without principal claims is the old log-path token and still verifies
    assert.equal(identityFor(s.clock, { subject_type: undefined, role: undefined, sub: "anonymous" }).ok, true);
    // executor guard on its own, with claims that skipped verify
    for (const bad of [{ subjectType: "anonymous" }, { role: "anonymous" }, { userId: "anonymous" }]) {
      const id = { ok: true, claims: { userId: "cust_1", subjectType: "user", role: "owner", iat: Math.floor(s.clock.t / 1000), ...bad } };
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: { window_hours: 24 } }], { identity: id });
      assert.equal(r.refusal, "step_up_required", JSON.stringify(bad));
    }
    assert.equal(s.fake.calls.length, 0, "nothing was fetched");
  } finally { await s.close(); }
});

test("fake product: an S0 tool refuses a non-anonymous assertion and an anonymous one is refused above S0", async () => {
  const s = await ready();
  try {
    const key = await s.tools.keyring.signingKey(WS);
    const call = async (tool, claims) => {
      const a = s.tools.keyring.signAssertion(key, { product: "texify", ws: WS, conv: "c", tool, args: {}, tierOk: claims.tierOk, ...claims });
      return s.fake.fetchImpl(`http://texify.test/helply/v1/tools/${tool}`, { method: "POST", headers: { Authorization: `Bearer ${s.fake.credential}`, "X-Helply-Assertion": a.jwt }, body: JSON.stringify({ args: {} }) });
    };
    const anon = { sub: "anonymous", subjectType: "anonymous", role: "anonymous", sessionIat: 1 };
    assert.equal((await call("texify.get_platform_status", { ...anon, tierOk: "S0" })).status, 200);
    assert.equal((await call("texify.get_platform_status", { sub: "cust_1", subjectType: "user", role: "owner", sessionIat: 1, tierOk: "S0" })).status, 401);
    assert.equal((await call("texify.get_recent_sends", { ...anon, tierOk: "S0" })).status, 401);
  } finally { await s.close(); }
});

test("owner_ref: pinned vectors, and an empty or NUL part is an error", () => {
  assert.equal(ownerRef({ ws: "ws_demo", subjectType: "user", id: "u_12345" }), "h1.WW2rTw82fLddutyGozjmyeZlYacyTJtGPYz_8oJUzW8");
  assert.equal(ownerRef({ ws: "ws_demo", subjectType: "platform", id: "platform" }), "h1.ODTAJ9cgdKftlrTuo0saBlWqWeilyQWbU3yWmN1zqMs");
  for (const bad of [{ ws: "", subjectType: "user", id: "x" }, { ws: "w", subjectType: "", id: "x" }, { ws: "w", subjectType: "user", id: "" }, { ws: "a\u0000b", subjectType: "c", id: "d" }, { ws: "a", subjectType: "b\u0000c", id: "d" }, { ws: "a", subjectType: "b", id: undefined }]) {
    assert.throws(() => ownerRef(bad), /owner_ref parts/);
  }
});

test("output v1.0.1: unknown enum members, count facts and resolution_status", async () => {
  const s = await ready();
  try {
    const owner = (c) => s.fake.ownerFor(c);
    const facts = { status: "unknown", source: "unknown", resolution_status: "queued", delivered_count: 2, failed_count: 1, accepted_count: 0, queued_count: 0, expired_count: 0, recipient_count: 3 };
    s.fake.state.handler = (c) => ({ ok: true, status: "found", evidence: [row("m1", owner(c), facts)], coverage: coverage(1) });
    const [ok] = await s.run([{ tool: "texify.get_recent_sends", args: { window_hours: 24 } }], { identity: identityFor(s.clock) });
    assert.equal(ok.status, "found");
    assert.equal(ok.evidence[0].facts.status, "unknown");
    assert.equal(ok.evidence[0].facts.resolution_status, "queued");
    for (const [k, v] of [["resolution_status", "refunded"], ["resolution_status", "free text"], ["delivered_count", -1], ["failed_count", "3"], ["source", "web"]]) {
      s.clock.advance(61_000);
      s.fake.state.handler = (c) => ({ ok: true, status: "found", evidence: [row("m1", owner(c), { [k]: v })], coverage: coverage(1) });
      const [bad] = await s.run([{ tool: "texify.get_recent_sends", args: { window_hours: 24 } }], { identity: identityFor(s.clock), conv: `c_${k}_${String(v).length}` });
      assert.equal(bad.status, "error", `${k}=${v} must be refused`);
      assert.equal(bad.refusal, "schema_mismatch");
    }
  } finally { await s.close(); }
});

test("JCS: RFC 8785 ordering and a known args hash", () => {
  assert.equal(canonicalize({ b: [1, { z: 1, a: null }], a: "xé", c: true }), '{"a":"xé","b":[1,{"a":null,"z":1}],"c":true}');
  assert.equal(argsSha256({}), "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a");
  assert.throws(() => canonicalize({ n: Infinity }));
});

test("keys: rotation activates a pending key, the old one retires within 24 h then is pruned, revoke fails closed", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s);
    const id = identityFor(s.clock);
    const next = await s.tools.keyring.rotate(WS);
    assert.equal(next.kid, "k2");
    s.fake.keys.set("k2", next.publicKeyPem);
    await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_r1" });
    assert.equal(s.fake.calls.at(-1).kid, "k1", "a pending key is not used for signing yet");
    assert.equal(await s.tools.keyring.activate(WS, "k2"), true);
    await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_r2" });
    assert.equal(s.fake.calls.at(-1).kid, "k2");
    const keys = await s.tools.keyring.list(WS);
    const old = keys.find((k) => k.kid === "k1");
    assert.equal(old.status, "retiring");
    assert.equal(Date.parse(old.retire_at) - s.clock.t, 24 * 3600_000);
    assert.equal(await s.tools.keyring.prune(WS), 0);
    s.clock.advance(24 * 3600_000 + 1);
    assert.equal(await s.tools.keyring.prune(WS), 1);
    assert.deepEqual((await s.tools.keyring.list(WS)).map((k) => k.kid), ["k2"]);
    assert.equal(await s.tools.keyring.activate(WS, "k2"), false, "only a pending key can be activated");
    // suspected compromise: remove at once, calls fail closed until a new key is registered
    await s.tools.keyring.revoke(WS, "k2");
    const before = s.fake.calls.length;
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_r3" });
    assert.equal(r.refusal, "no_signing_key");
    assert.equal(s.fake.calls.length, before);
    const priv = await s.store.driver.get("SELECT private_key_enc FROM tool_keys LIMIT 1", []);
    assert.equal(priv, undefined);
  } finally { await s.close(); }
});

test("keys: the private key and the service credential are encrypted at rest", async () => {
  const s = await ready();
  try {
    const k = await s.store.driver.get("SELECT private_key_enc FROM tool_keys WHERE workspace_id = ?", [WS]);
    assert.match(k.private_key_enc, /^v1\./);
    assert.ok(!k.private_key_enc.includes("PRIVATE KEY"));
    const p = await s.store.driver.get("SELECT credential_enc FROM tool_products WHERE workspace_id = ?", [WS]);
    assert.ok(!p.credential_enc.includes(s.fake.credential));
  } finally { await s.close(); }
});

// ── Owner re-check (scope enforced twice) and KL-63 ─────────────────────

test("scope: S1 rows whose owner_ref is foreign or missing are dropped and audited, the customer's own rows survive", async () => {
  const s = await ready();
  try {
    const stranger = ownerRef({ ws: WS, subjectType: "user", id: "cust_999" });
    s.fake.state.handler = (c) => found([row("mine", s.fake.ownerFor(c)), row("theirs", stranger), { ...row("noref", "x"), owner_ref: undefined }, row("badref", "not-an-owner-ref")]);
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock) });
    assert.equal(r.status, "found");
    assert.equal(r.evidence.length, 1);
    assert.equal(r.coverage.rows_seen, 1, "coverage does not reveal the foreign rows");
    const a = (await s.audit()).at(-1);
    assert.equal(a.rows_returned, 1);
    assert.equal(a.rows_dropped, 3);
  } finally { await s.close(); }
});

test("scope: a foreign row on S2 fails the whole call and returns no data", async () => {
  const s = await ready();
  try {
    const stranger = ownerRef({ ws: WS, subjectType: "user", id: "cust_999" });
    s.fake.state.handler = (c) => found([row("mine", s.fake.ownerFor(c), { account_state: "active" }), row("theirs", stranger, { account_state: "restricted" })]);
    const fresh = identityFor(s.clock);
    const [r] = await s.run([{ tool: "texify.get_account_standing", args: {} }], { identity: fresh });
    assert.equal(r.status, "error");
    assert.equal(r.refusal, "owner_mismatch");
    assert.deepEqual(r.evidence, []);
    assert.equal(r.coverage, undefined);
    const a = (await s.audit()).at(-1);
    assert.equal(a.status, "error");
    assert.equal(a.rows_dropped, 1);
    assert.equal(a.rows_returned, 0);
  } finally { await s.close(); }
});

test("KL-63: an org-scoped adapter that returns ANOTHER owner's row is caught by Helply's own re-check", async () => {
  // Texify rows hang off the organisation. The adapter attests membership with owner_ref; if its org lookup is wrong it stamps the foreign
  // owner's ref (or a ref for a different workspace or subject type). Helply recomputes the expected ref from what it signed.
  const s = await ready();
  try {
    const foreign = {
      otherCustomer: ownerRef({ ws: WS, subjectType: "user", id: "cust_other_org" }),
      otherWorkspace: ownerRef({ ws: "ws_elsewhere", subjectType: "user", id: "cust_1" }),
      otherSubjectType: ownerRef({ ws: WS, subjectType: "student", id: "cust_1" }),
      otherOrgId: ownerRef({ ws: WS, subjectType: "user", id: "org_7" }),
    };
    for (const [label, ref] of Object.entries(foreign)) {
      s.fake.state.handler = () => found([row("leak1", ref, { status: "failed", failure_class: "provider_refused" })]);
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock), conv: `c_${label}` });
      assert.equal(r.evidence.length, 0, label);
      assert.equal(r.status, "none_found", label);
      s.fake.state.handler = () => found([row("leak2", ref, { account_state: "restricted" })]);
      const [t] = await s.run([{ tool: "texify.get_account_standing", args: {} }], { identity: identityFor(s.clock), conv: `c_${label}_s2` });
      assert.equal(t.status, "error", `${label} on S2`);
      assert.deepEqual(t.evidence, []);
    }
  } finally { await s.close(); }
});

test("scope: every row foreign gives the same answer as nothing found (no existence oracle)", async () => {
  const s = await ready();
  try {
    const stranger = ownerRef({ ws: WS, subjectType: "user", id: "cust_999" });
    s.fake.state.handler = () => found([row("theirs", stranger)]);
    const [foreign] = await s.run([{ tool: "texify.get_recent_sends", args: { recipient_last4: "1111" } }], { identity: identityFor(s.clock), conv: "c_a" });
    s.fake.state.handler = () => ({ ok: true, status: "none_found", evidence: [], coverage: coverage(0) });
    const [missing] = await s.run([{ tool: "texify.get_recent_sends", args: { recipient_last4: "1111" } }], { identity: identityFor(s.clock), conv: "c_b" });
    assert.deepEqual(foreign, missing);
    assert.equal(foreign.status, "none_found");
  } finally { await s.close(); }
});

// ── Output: allow-list, enums, floats, redaction, evidence ids ──────────

test("output: unknown fields and free-text provider messages are dropped, internal_facts never reach the customer path", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = (c) => ({
      ok: true, status: "found", extra_top: "x", coverage: { ...coverage(1), secret_cursor: "z" },
      evidence: [{ ...row("m1", s.fake.ownerFor(c), { status: "failed", failure_class: "provider_balance", errorMessage: "Arkesel balance 12.50 low", providerResponse: "raw", recipient_count: 3 }), debug: "x", internal_facts: { provider_balance_minor: 1250 } }],
    });
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock) });
    assert.equal(r.status, "found");
    assert.deepEqual(r.evidence[0].facts, { status: "failed", failure_class: "provider_balance", recipient_count: 3 });
    assert.equal(r.evidence[0].debug, undefined);
    assert.equal(r.evidence[0].owner_ref, undefined, "owner_ref is not passed on");
    assert.equal(r.evidence[0].internal_facts, undefined);
    assert.deepEqual(r.internal, [{ evidenceId: r.evidence[0].id, facts: { provider_balance_minor: 1250 } }]);
    assert.equal(r.extra_top, undefined);
    assert.equal(r.coverage.secret_cursor, undefined);
  } finally { await s.close(); }
});

test("output: floats (including 1.0), values outside the closed enums, oversize results and bad shapes fail the call with no data", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    const attempt = async (doc, label, raw) => {
      if (raw !== undefined) s.fake.state.raw = raw; else { s.fake.state.raw = null; s.fake.state.handler = doc; }
      s.clock.advance(61_000); // keep these deliberate failures from tripping the circuit breaker
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: `c_${label}` });
      assert.equal(r.status, "error", label);
      assert.deepEqual(r.evidence, [], label);
      return r;
    };
    const mk = (c, facts) => found([row("m1", s.fake.ownerFor(c), facts)]);
    assert.equal((await attempt(null, "float", JSON.stringify(found([])).replace('"rows_seen":0', '"rows_seen":0.5'))).refusal, "floats_in_output");
    assert.equal((await attempt(null, "float_one", '{"ok":true,"status":"none_found","evidence":[],"coverage":{"checked":["a_b"],"rows_seen":0,"truncated":false,"x":1.0}}')).refusal, "floats_in_output");
    assert.equal((await attempt(null, "exp", '{"ok":true,"status":"none_found","evidence":[],"coverage":{"checked":["a_b"],"rows_seen":1e0,"truncated":false}}')).refusal, "floats_in_output");
    assert.equal((await attempt((c) => mk(c, { status: "sent" }), "enum")).refusal, "schema_mismatch", "Texify's own `sent` is not in the closed enum");
    assert.equal((await attempt((c) => mk(c, { failure_class: "Arkesel said no" }), "enum2")).refusal, "schema_mismatch");
    assert.equal((await attempt((c) => mk(c, { nested: { a: 1 } }), "nested")).refusal, "schema_mismatch");
    assert.equal((await attempt((c) => mk(c, { sms_balance: { amount_minor: 12, currency: "ghs" } }), "money")).refusal, "schema_mismatch");
    assert.equal((await attempt((c) => found(Array.from({ length: 11 }, (_, i) => row(`m${i}`, s.fake.ownerFor(c)))), "rows")).refusal, "too_many_rows");
    assert.equal((await attempt(() => ({ ok: true, status: "found", evidence: [] }), "nocov")).refusal, "schema_mismatch");
    assert.equal((await attempt(() => ({ ok: true, status: "none_found", evidence: [row("x", "h1." + "A".repeat(43))], coverage: coverage(0) }), "nonefound_rows")).refusal, "schema_mismatch");
    assert.equal((await attempt(null, "notjson", "<html>")).refusal, "schema_mismatch");
    s.fake.state.raw = null;
    // integers and well-formed money are fine
    s.fake.state.handler = (c) => mk(c, { sms_balance: { amount_minor: 1250, currency: "GHS" }, recipient_count: 3, ok_flag: true });
    const [good] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_good" });
    assert.equal(good.status, "found");
  } finally { await s.close(); }
});

test("output: redact.js runs over tool facts before anything else sees them", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = (c) => found([row("m1", s.fake.ownerFor(c), { status: "failed", since: "Ama ama@example.com 0244123456", api_token: "abc123def456" })]);
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock) });
    const facts = JSON.stringify(r.evidence[0].facts);
    assert.ok(!facts.includes("ama@example.com") && !facts.includes("0244123456") && !facts.includes("abc123def456"), facts);
    assert.ok(facts.includes("[email]") && facts.includes("[phone]") && facts.includes("[REDACTED]"));
  } finally { await s.close(); }
});

test("evidence ids are minted by Helply, stable within a conversation and different across conversations", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s, ["prod_msg_1", "prod_msg_2"]);
    const id = identityFor(s.clock);
    const [a] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "conv_A" });
    const [a2] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "conv_A" });
    const [b] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "conv_B" });
    assert.deepEqual(a.evidence.map((e) => e.id), a2.evidence.map((e) => e.id));
    assert.notDeepEqual(a.evidence.map((e) => e.id), b.evidence.map((e) => e.id));
    for (const e of a.evidence) assert.match(e.id, /^ev_[0-9a-f]{12}$/);
    assert.equal(new Set(a.evidence.map((e) => e.id)).size, 2);
    assert.ok(!JSON.stringify(a).includes("prod_msg_1"), "the product's own ids are not what the model cites");
  } finally { await s.close(); }
});

// ── Failure behaviour, breaker, budgets, audit ─────────────────────────

test("failures fail closed: non-2xx, timeout (one retry), unreachable, and the credential never leaves Helply's request", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    s.fake.state.handler = ownRows(s);
    s.fake.state.failNext = 1;
    const [r500] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_500" });
    assert.equal(r500.status, "error");
    assert.equal(r500.refusal, "product_http_error");
    assert.deepEqual(r500.evidence, []);
    s.fake.state.hang = 1; // first attempt times out, the retry succeeds
    const [retried] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_retry" });
    assert.equal(retried.status, "found");
    s.fake.state.hang = 2; // both attempts time out
    const [gone] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_gone" });
    assert.equal(gone.refusal, "product_unreachable");
    const jtis = (await s.audit()).map((a) => a.jti);
    assert.ok(jtis.filter(Boolean).every((j) => !j.includes(s.fake.credential)));
  } finally { await s.close(); }
});

test("circuit breaker: 5 errors in 60 s switch a product off for 5 minutes (nothing fetched) and raise an alert", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    s.fake.state.failNext = 99;
    for (let i = 0; i < 5; i += 1) {
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: `c_br${i}` });
      assert.equal(r.status, "error");
      s.clock.advance(1000);
    }
    assert.deepEqual(s.alerts, [{ ws: WS, kind: "tools_circuit_open", product: "texify" }]);
    const before = s.fake.calls.length;
    const [open] = await s.run([{ tool: "texify.get_platform_status", args: {} }], { identity: id, conv: "c_open" });
    assert.equal(open.refusal, "circuit_open", "the breaker is per product, S0 tools included");
    assert.equal(s.fake.calls.length, before);
    s.clock.advance(5 * 60_000 + 1);
    s.fake.state.failNext = 0;
    s.fake.state.handler = ownRows(s);
    const [back] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_back" });
    assert.equal(back.status, "found");
  } finally { await s.close(); }
});

test("circuit breaker: errors spread over more than 60 s do not trip it, and bad model arguments never count", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    s.fake.state.failNext = 99;
    for (let i = 0; i < 8; i += 1) { await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: `c_s${i}` }); s.clock.advance(20_000); }
    assert.equal(s.alerts.length, 0);
    for (let i = 0; i < 8; i += 1) await s.run([{ tool: "texify.get_recent_sends", args: { nope: 1 } }], { identity: id, conv: `c_bad${i}` });
    assert.equal(s.alerts.length, 0);
  } finally { await s.close(); }
});

test("budgets: 3 calls per round, 3 rounds, 8 per conversation, 30 per customer per hour", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s);
    const id = identityFor(s.clock);
    const call = { tool: "texify.get_recent_sends", args: {} };
    const r1 = await s.run([call, call, call, call], { identity: id, conv: "c_b" });
    assert.deepEqual(r1.map((r) => r.status), ["found", "found", "found", "refused"]);
    assert.equal(r1[3].refusal, "budget_exceeded");
    const r2 = await s.run([call, call, call], { identity: id, conv: "c_b" });
    assert.equal(r2.filter((r) => r.status === "found").length, 3);
    const r3 = await s.run([call, call, call], { identity: id, conv: "c_b" });
    assert.deepEqual(r3.map((r) => r.status), ["found", "found", "refused"], "8 in total");
    const r4 = await s.run([call], { identity: id, conv: "c_b" });
    assert.equal(r4[0].refusal, "budget_exceeded", "no fourth round");
    assert.equal(s.fake.calls.length, 8);

    // 30 per customer per hour across conversations
    const lim = await ready();
    try {
      lim.fake.state.handler = ownRows(lim);
      const lid = identityFor(lim.clock);
      let ok = 0;
      for (let i = 0; i < 12; i += 1) for (const r of await lim.run([call, call, call], { identity: lid, conv: `c_h${i}` })) if (r.status === "found") ok += 1;
      assert.equal(ok, 30);
      lim.clock.advance(3600_000 + 1);
      const [again] = await lim.run([call], { identity: lid, conv: "c_h_later" });
      assert.equal(again.status, "found", "the hour rolls over");
      // another customer is unaffected
      const [other] = await lim.run([call], { identity: identityFor(lim.clock, { sub: "cust_2" }), conv: "c_h_other" });
      assert.equal(other.status, "found");
    } finally { await lim.close(); }
  } finally { await s.close(); }
});

test("audit: one row per call including refusals, with hashes and counts and NO result bodies or raw ids", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = (c) => found([row("m1", s.fake.ownerFor(c), { status: "failed", failure_class: "provider_balance", sender_name: "UNIQFACT77" })]);
    const id = identityFor(s.clock, { sub: "cust_audit_id" });
    await s.run([{ tool: "texify.get_recent_sends", args: { recipient_last4: "7777" } }, { tool: "texify.get_recent_sends", args: { bad: 1 } }, { tool: "texify.nope", args: {} }], { identity: id, conv: "c_aud" });
    const rows = await s.audit();
    assert.equal(rows.length, 3);
    const [ok, bad, unknown] = rows;
    assert.equal(ok.status, "found");
    assert.equal(ok.tier, "S1");
    assert.equal(ok.args_sha256, argsSha256({ recipient_last4: "7777" }));
    assert.equal(ok.rows_returned, 1);
    assert.equal(ok.kid, s.firstKid);
    assert.ok(ok.jti && ok.latency_ms !== null && ok.round === 1 && ok.conversation_id === "c_aud");
    assert.equal(bad.refusal, "invalid_arguments");
    assert.equal(unknown.refusal, "tool_not_available");
    const dump = JSON.stringify(rows);
    assert.ok(!dump.includes("UNIQFACT77") && !dump.includes("provider_balance") && !dump.includes("7777") && !dump.includes("cust_audit_id"), "no bodies, no args, no raw customer id");
    assert.deepEqual(Object.keys(ok).sort(), ["args_sha256", "conversation_id", "created_at", "customer_ref", "failure_cause", "id", "jti", "kid", "latency_ms", "refusal", "request_id", "round", "rows_dropped", "rows_returned", "seq", "status", "tier", "tool", "workspace_id"]);
  } finally { await s.close(); }
});

test("a product that rejects the assertion (bad kid, unregistered key) is an error with no data", async () => {
  const s = await ready();
  try {
    s.fake.keys.clear();
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock) });
    assert.equal(r.status, "error");
    assert.equal(r.refusal, "product_http_error");
  } finally { await s.close(); }
});

test("connecting a product whose manifest is unreachable or invalid stores nothing", async () => {
  const s = await setup();
  try {
    s.fake.state.manifest = manifest([tool("texify.x_tool", "S3")]);
    await assert.rejects(() => s.connect(), (e) => e.code === "manifest_rejected");
    assert.deepEqual(await s.tools.registry.listProducts(WS), []);
    await assert.rejects(() => s.tools.registry.connectProduct(WS, { product: "texify", baseUrl: "https://texify.test", credential: "wrong" }), (e) => e.code === "product_error");
    assert.deepEqual(await s.tools.registry.listProducts(WS), []);
  } finally { await s.close(); }
});

test("KL-81: a manifest whose outputSchema lists no properties is refused, and undeclared facts never pass", async () => {
  // registration lint
  for (const outputSchema of [{ type: "object" }, { type: "object", properties: {} }, { type: "object", properties: { a: "x" } }, { type: "object", properties: { status: {} }, required: ["nope"] }]) {
    const t = { ...tool("texify.get_recent_sends", "S1", {}), outputSchema };
    const r = lintManifest(manifest([t]));
    assert.equal(r.ok, false, JSON.stringify(outputSchema));
  }
  // a product that adds message_text to a declared tool: the field is dropped, the declared ones pass
  const s = await ready();
  try {
    s.fake.state.handler = (c) => found([row("m1", s.fake.ownerFor(c), { status: "failed", message_text: "Your OTP is 482913", error_message: "gateway said no", recipient_count: 1 })]);
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock) });
    assert.equal(r.status, "found");
    assert.deepEqual(Object.keys(r.evidence[0].facts).sort(), ["recipient_count", "status"]);
    assert.ok(!JSON.stringify(r).includes("482913"));
  } finally { await s.close(); }
  // second lock: even if an open schema got past lint (stored before this rule), the filter passes no facts
  const { cleanFacts } = require("../src/tools/output");
  assert.deepEqual(cleanFacts({ message_text: "hi", status: "failed" }, { type: "object" }), [{}]);
  assert.deepEqual(cleanFacts({ message_text: "hi" }, { type: "object", properties: {} }), [{}]);
});

test("KL-83: negative or non-integer counts and floats for money fail the call; a required fact that is absent or null fails it", async () => {
  const s = await ready();
  try {
    const attempt = async (facts, label) => {
      s.fake.state.handler = (c) => found([row("m1", s.fake.ownerFor(c), facts)]);
      s.clock.advance(61_000);
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock), conv: `c_${label}` });
      assert.equal(r.status, "error", label);
      assert.deepEqual(r.evidence, [], label);
      return r;
    };
    assert.equal((await attempt({ status: "failed", delivered_count: -1 }, "neg")).refusal, "schema_mismatch");
    assert.equal((await attempt({ status: "failed", expired_count: "2" }, "str")).refusal, "schema_mismatch");
    s.fake.state.raw = null;
    s.clock.advance(61_000);
    s.fake.state.raw = '{"ok":true,"status":"found","evidence":[{"id":"m1","kind":"sms_message","observed_at":"2026-12-13T06:40:11Z","owner_ref":"h1.' + "A".repeat(43) + '","facts":{"sms_balance":{"amount_minor":12.5,"currency":"GHS"}}}],"coverage":{"checked":["a_b"],"rows_seen":1,"truncated":false}}';
    const [f] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: identityFor(s.clock), conv: "c_money" });
    assert.equal(f.refusal, "floats_in_output");
    s.fake.state.raw = null;
  } finally { await s.close(); }
  // required: absent or null fails, present passes
  const { cleanFacts } = require("../src/tools/output");
  const schema = { type: "object", properties: { status: {}, failure_class: {} }, required: ["status"] };
  assert.equal(typeof cleanFacts({ failure_class: "unknown" }, schema), "string");
  assert.equal(typeof cleanFacts({ status: null }, schema), "string");
  assert.deepEqual(cleanFacts({ status: "unknown" }, schema), [{ status: "unknown" }]);
});

// ── Contract v1.0.2 ────────────────────────────────────────────────────

test("v1.0.2 check order: tier gate and argument validation run before budgets, and a refused call still counts", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = ownRows(s);
    const id = identityFor(s.clock);
    const good = { tool: "texify.get_recent_sends", args: {} };
    const bad = { tool: "texify.get_recent_sends", args: { email: "a@b.c" } };
    // fill the per-round budget (3), then a malformed 4th call reports its own fault, not the budget
    const r = await s.run([good, good, good, bad, good], { identity: id, conv: "c_order" });
    assert.deepEqual(r.map((x) => x.refusal || x.status), ["found", "found", "found", "invalid_arguments", "budget_exceeded"]);
    // an unverified visitor on S1 over budget is told to sign in, not that the budget is spent
    const [anon] = await s.run([good, good, good, good], { identity: null, conv: "c_order2" }).then((x) => x.slice(3));
    assert.equal(anon.refusal, "step_up_required");
    assert.equal(s.fake.calls.length, 3, "nothing malformed or unverified was fetched");
  } finally { await s.close(); }
});

test("v1.0.2 product order: bad arguments are a 400 that leaves the jti unconsumed", async () => {
  const s = await ready();
  try {
    const key = await s.tools.keyring.signingKey(WS);
    const send = async (args, jwt) => s.fake.fetchImpl("https://texify.test/helply/v1/tools/texify.get_recent_sends", { method: "POST", headers: { Authorization: `Bearer ${s.fake.credential}`, "X-Helply-Assertion": jwt }, body: JSON.stringify({ args }) });
    const claims = { product: "texify", sub: "cust_1", subjectType: "user", role: "owner", sessionIat: Math.floor(s.clock.t / 1000), ws: WS, conv: "c", tool: "texify.get_recent_sends", tierOk: "S1" };
    const a = s.tools.keyring.signAssertion(key, { ...claims, args: { window_hours: 9999 } });
    assert.equal((await send({ window_hours: 9999 }, a.jwt)).status, 400);
    assert.equal(s.fake.seenJti.has(a.jti), false, "a malformed request does not burn the assertion");
    const b = s.tools.keyring.signAssertion(key, { ...claims, args: {} });
    s.fake.state.handler = () => found([]);
    assert.equal((await send({}, b.jwt)).status, 200);
    assert.equal((await send({}, b.jwt)).status, 401, "a valid one is consumed once");
  } finally { await s.close(); }
});

test("v1.0.2 reserved word: anonymous in any form, trimmed and case-insensitive, never reaches a customer-scope tool", async () => {
  const s = await ready();
  try {
    for (const bad of [{ sub: " ANONYMOUS " }, { subject_type: "anonymous" }, { role: "anonymous" }]) assert.equal(identityFor(s.clock, bad).reason, "anonymous_principal", JSON.stringify(bad));
    for (const bad of [{ userId: " Anonymous" }, { subjectType: "ANONYMOUS" }, { role: "Anonymous " }, { userId: "anonymous", subjectType: "user" }]) {
      const id = { ok: true, claims: { userId: "cust_1", subjectType: "user", role: "owner", iat: Math.floor(s.clock.t / 1000), ...bad } };
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id });
      assert.equal(r.refusal, "step_up_required", JSON.stringify(bad));
    }
    assert.equal(s.fake.calls.length, 0);
    // S0 never carries a customer assertion, even for a verified customer
    s.fake.state.handler = () => found([row("p1", ownerRef({ ws: WS, subjectType: "platform", id: "platform" }), { sms_sending: "normal" })]);
    await s.run([{ tool: "texify.get_platform_status", args: {} }], { identity: identityFor(s.clock), conv: "c_s0" });
    assert.equal(s.fake.calls[0].claims.sub, "anonymous");
  } finally { await s.close(); }
});

test("v1.0.2 audit: failure_cause is a closed enum and carries no message text", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    const run = async (label, setup) => { s.fake.state.raw = null; s.fake.state.status = 200; s.fake.state.netdown = false; s.fake.state.hang = 0; setup(); s.clock.advance(61_000); return s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: `c_${label}` }); };
    await run("timeout", () => { s.fake.state.hang = 2; });
    await run("threw", () => { s.fake.state.raw = "boom: stack at /srv/app.js:12"; s.fake.state.status = 500; });
    await run("bad", () => { s.fake.state.raw = "{}"; });
    await run("http", () => { s.fake.state.raw = "{}"; s.fake.state.status = 503; });
    await run("down", () => { s.fake.state.netdown = true; });
    await run("bad502", () => { s.fake.state.raw = "{}"; s.fake.state.status = 502; });
    const rows = await s.audit();
    assert.deepEqual(rows.map((r) => r.failure_cause), ["adapter_timeout", "adapter_threw", "adapter_bad_result", "adapter_http_error", "adapter_unreachable", "adapter_bad_result"]);
    assert.ok(!JSON.stringify(rows).match(/ECONNREFUSED|10\.0\.0\.5|stack at|boom/), "no exception or message text in the audit");
    s.fake.state.netdown = false; s.fake.state.raw = null; s.fake.state.status = 200; s.clock.advance(61_000);
    s.fake.state.handler = ownRows(s);
    await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_fine" });
    assert.equal((await s.audit()).pop().failure_cause, null, "a good call has no cause");
  } finally { await s.close(); }
});

test("v1.0.2 sender_name: a row whose name is not a sender id is dropped, the call is partial with a count", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    const mk = (c, names) => found(names.map((n, i) => row(`m${i}`, s.fake.ownerFor(c), { status: "failed", sender_name: n })));
    s.fake.state.handler = (c) => mk(c, ["ACME", "Bad<script>", "WAYTOOLONGSENDER", "Ama Shop"]);
    const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id });
    assert.equal(r.status, "partial");
    assert.deepEqual(r.evidence.map((e) => e.facts.sender_name), ["ACME", "Ama Shop"]);
    assert.equal(r.coverage.rows_dropped, 2);
    assert.ok(!JSON.stringify(r).includes("script"));
    s.clock.advance(61_000);
    s.fake.state.handler = (c) => mk(c, ["<b>", "😀"]);
    const [all] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_all" });
    assert.equal(all.status, "partial", "every row dropped is still partial, not none_found");
    assert.deepEqual(all.evidence, []);
    assert.equal(all.coverage.rows_dropped, 2);
    s.fake.state.handler = (c) => mk(c, ["ACME"]);
    const [ok] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_ok" });
    assert.equal(ok.status, "found");
    assert.equal(ok.coverage.rows_dropped, undefined);
  } finally { await s.close(); }
});

test("v1.0.2 enums: scheduled state accepts cancelled, and still refuses a made-up value", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    s.fake.state.handler = (c) => found([row("s1", s.fake.ownerFor(c), { state: "cancelled" })]);
    const [ok] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id });
    assert.equal(ok.evidence[0].facts.state, "cancelled");
    s.clock.advance(61_000);
    s.fake.state.handler = (c) => found([row("s1", s.fake.ownerFor(c), { state: "paused" })]);
    const [bad] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_state" });
    assert.equal(bad.refusal, "schema_mismatch");
  } finally { await s.close(); }
});

test("KL-85: the product's coverage.rows_dropped is kept and added to the executor's own count; an all-dropped partial stays partial", async () => {
  const s = await ready();
  try {
    const id = identityFor(s.clock);
    const cov = (extra) => ({ checked: ["sms_messages"], window_hours: 24, rows_seen: 0, truncated: false, ...extra });
    // the product dropped 2 rows itself and returned one
    s.fake.state.handler = (c) => ({ ok: true, status: "partial", evidence: [row("m1", s.fake.ownerFor(c), { status: "failed", sender_name: "ACME" }), row("m2", s.fake.ownerFor(c), { status: "failed", sender_name: "<bad>" })], coverage: cov({ rows_seen: 3, rows_dropped: 2 }) });
    const [a] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id });
    assert.equal(a.status, "partial");
    assert.equal(a.coverage.rows_dropped, 3, "2 from the product plus 1 the executor dropped for a bad sender_name");
    // the product dropped every row: stays partial, not none_found
    s.clock.advance(61_000);
    s.fake.state.handler = () => ({ ok: true, status: "partial", evidence: [], coverage: cov({ rows_dropped: 4 }) });
    const [b] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_all" });
    assert.equal(b.status, "partial");
    assert.deepEqual(b.evidence, []);
    assert.equal(b.coverage.rows_dropped, 4);
    // no drops at all: an empty partial still reads as none_found (unchanged)
    s.clock.advance(61_000);
    s.fake.state.handler = () => ({ ok: true, status: "partial", evidence: [], coverage: cov() });
    const [c] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: "c_none" });
    assert.equal(c.status, "none_found");
    assert.equal(c.coverage.rows_dropped, undefined);
    // a rows_dropped that is not a non-negative integer fails the call with no data
    for (const bad of [-1, 1.5, "2", null, 1e9]) {
      s.clock.advance(61_000);
      s.fake.state.raw = null;
      s.fake.state.handler = () => ({ ok: true, status: "partial", evidence: [], coverage: cov({ rows_dropped: bad }) });
      const [r] = await s.run([{ tool: "texify.get_recent_sends", args: {} }], { identity: id, conv: `c_bad_${String(bad)}` });
      assert.equal(r.status, "error", String(bad));
      assert.deepEqual(r.evidence, []);
    }
  } finally { await s.close(); }
});
