"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./_helpers");
const { createFakeProduct, tool, manifest, defaultTools, row, found } = require("./_fake-product");
const { sign, verify } = require("../src/identity/token");
const { SECRET } = require("./_helpers");

const connectBody = { product: "texify", baseUrl: "https://texify.test", credential: "svc-secret" };

test("tool registry API: connect stores tools OFF, enabling needs the current hash, and the key is registered once", async () => {
  const fake = createFakeProduct();
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    const c = await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    assert.equal(c.status, 201, JSON.stringify(c.data));
    assert.equal(c.data.tools.length, 3);
    assert.ok(c.data.tools.every((t) => t.state === "disabled"));
    assert.equal(c.data.key.kid, "k1");
    assert.match(c.data.key.publicKeyPem, /BEGIN PUBLIC KEY/);
    assert.ok(!JSON.stringify(c.data).includes("svc-secret"), "the credential is never returned");
    const again = await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    assert.equal(again.status, 201);
    assert.equal(again.data.key, undefined, "the key is created once");

    const list = await s.call("/v1/tools", { token: o.token });
    assert.equal(list.status, 200);
    assert.equal(list.data.products[0].product, "texify");
    const t = list.data.tools.find((x) => x.name === "texify.get_recent_sends");
    assert.equal((await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { enabled: true } })).status, 409);
    assert.equal((await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { enabled: true, approveHash: "f".repeat(64) } })).status, 409);
    const on = await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { enabled: true, approveHash: t.manifestHash } });
    assert.equal(on.status, 200);
    assert.equal(on.data.state, "enabled");
    assert.equal((await s.call("/v1/tools/texify.nope", { method: "PUT", token: o.token, body: { enabled: false } })).status, 404);
    assert.equal((await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { tierFloor: "S3" } })).status, 400);
    const audit = (await s.repo.listAudit(o.ws, { action: "tool_changed" })).data;
    assert.equal(audit.length, 1);
  } finally { await s.close(); }
});

test("tool registry API: a manifest with an identity-shaped input or an S3 tool is rejected and nothing is stored", async () => {
  const fake = createFakeProduct({ tools: [...defaultTools(), tool("texify.get_by_user", "S1", { userId: { type: "string", maxLength: 20, pattern: "^[a-z0-9]+$" } })] });
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    const r = await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    assert.equal(r.status, 422);
    assert.equal(r.data.error.code, "manifest_rejected");
    assert.deepEqual((await s.call("/v1/tools", { token: o.token })).data, { products: [], tools: [] });
    fake.state.manifest = manifest([tool("texify.account_everything", "S3")]);
    assert.equal((await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody })).status, 422);
    assert.equal((await s.call("/v1/tools/products", { method: "POST", token: o.token, body: { ...connectBody, credential: "" } })).status, 400);
  } finally { await s.close(); }
});

test("tool registry API: refresh parks a changed tool, and key rotation is pending then active; revoke fails closed", async () => {
  const fake = createFakeProduct();
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    const t = (await s.call("/v1/tools", { token: o.token })).data.tools[0];
    await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { enabled: true, approveHash: t.manifestHash } });
    fake.state.manifest = manifest(defaultTools().map((x) => (x.name === t.name ? { ...x, description: `${x.description} Now also much more.` } : x)));
    const ref = await s.call("/v1/tools/products/texify/refresh", { method: "POST", token: o.token });
    assert.equal(ref.status, 200);
    assert.equal(ref.data.tools.find((x) => x.name === t.name).state, "needs_reapproval");
    assert.equal((await s.call("/v1/tools/products/nope/refresh", { method: "POST", token: o.token })).status, 404);

    const k2 = await s.call("/v1/tools/keys", { method: "POST", token: o.token });
    assert.equal(k2.status, 201);
    assert.equal(k2.data.kid, "k2");
    assert.equal(k2.data.status, "pending");
    assert.equal((await s.call("/v1/tools/keys/k9/activate", { method: "POST", token: o.token })).status, 404);
    const act = await s.call("/v1/tools/keys/k2/activate", { method: "POST", token: o.token });
    assert.equal(act.data.status, "active");
    const keys = (await s.call("/v1/tools/keys", { token: o.token })).data.data;
    assert.deepEqual(keys.map((k) => [k.kid, k.status]), [["k1", "retiring"], ["k2", "active"]]);
    assert.ok(keys.every((k) => !("privateKey" in k) && !JSON.stringify(k).includes("PRIVATE")));
    assert.equal((await s.call("/v1/tools/keys/k2", { method: "DELETE", token: o.token })).status, 204);
    assert.equal((await s.call("/v1/tools/keys/k2", { method: "DELETE", token: o.token })).status, 404);
  } finally { await s.close(); }
});

test("tool registry API: agents, API keys and anonymous callers are refused, and workspaces do not see each other's tools", async () => {
  const fake = createFakeProduct();
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const a = await s.register("Alpha");
    const b = await s.register("Beta");
    const agent = await s.addMember(a, "agent");
    await s.call("/v1/tools/products", { method: "POST", token: a.token, body: connectBody });
    const probes = [["GET", "/v1/tools"], ["POST", "/v1/tools/products"], ["POST", "/v1/tools/keys"], ["GET", "/v1/tools/keys"], ["PUT", "/v1/tools/texify.get_recent_sends"]];
    for (const [method, path] of probes) {
      assert.equal((await s.call(path, { method, ...(method === "GET" ? {} : { body: connectBody }) })).status, 401, `${method} ${path} anonymous`);
      assert.equal((await s.call(path, { method, token: agent.token, ...(method === "GET" ? {} : { body: connectBody }) })).status, 403, `${method} ${path} agent`);
    }
    const key = (await s.call("/v1/api-keys", { method: "POST", token: a.token, body: { name: "k", scopes: ["tickets:read"] } })).data;
    assert.equal((await s.call("/v1/tools", { token: key.key })).status, 403, "an API key cannot reach the registry");
    assert.deepEqual((await s.call("/v1/tools", { token: b.token })).data, { products: [], tools: [] });
    const hash = (await s.call("/v1/tools", { token: a.token })).data.tools[0].manifestHash;
    assert.equal((await s.call("/v1/tools/texify.get_recent_sends", { method: "PUT", token: b.token, body: { enabled: true, approveHash: hash } })).status, 404);
  } finally { await s.close(); }
});

test("tools through the real app wiring: a verified token with subject_type and role gets evidence, one without gets none", async () => {
  const fake = createFakeProduct();
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    const c = await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    fake.keys.set(c.data.key.kid, c.data.key.publicKeyPem);
    for (const t of c.data.tools) await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { enabled: true, approveHash: t.manifestHash } });
    fake.state.handler = (cl) => found([row("m1", fake.ownerFor(cl))]);
    const { tools } = s.ctx;
    const good = verify(sign({ sub: "cust_1", subject_type: "user", role: "owner" }, SECRET), SECRET);
    const old = verify(sign({ sub: "cust_1" }, SECRET), SECRET);
    const run = (identity) => tools.executor.runRound({ workspaceId: o.ws, conversationId: `conv_${Math.random()}`, identity, calls: [{ tool: "texify.get_recent_sends", args: {} }] });
    assert.equal((await run(good))[0].status, "found");
    assert.equal((await run(old))[0].refusal, "step_up_required");
    assert.equal((await run(null))[0].refusal, "step_up_required");
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0].claims.ws, o.ws);
  } finally { await s.close(); }
});

test("KL-92: POST /v1/identity/tokens mints subject_type and role, and the executor accepts that token", async () => {
  const fake = createFakeProduct();
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    const c = await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    fake.keys.set(c.data.key.kid, c.data.key.publicKeyPem);
    for (const t of c.data.tools) await s.call(`/v1/tools/${t.name}`, { method: "PUT", token: o.token, body: { enabled: true, approveHash: t.manifestHash } });
    fake.state.handler = (cl) => found([row("m1", fake.ownerFor(cl))]);
    const secret = s.ctx.identitySecret(await s.repo.getWorkspace(o.ws));
    const mint = (body) => s.call("/v1/identity/tokens", { method: "POST", token: o.token, body });
    const run = (identity) => s.ctx.tools.executor.runRound({ workspaceId: o.ws, conversationId: `conv_${Math.random()}`, identity, calls: [{ tool: "texify.get_recent_sends", args: {} }] });

    // both claims: the token verifies, carries them, and tool access works
    const ok = await mint({ userId: "cust_1", name: "Ama", subjectType: "user", role: "owner" });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const v = verify(ok.data.token, secret);
    assert.equal(v.ok, true);
    assert.deepEqual([v.claims.subjectType, v.claims.role, v.claims.tenant], ["user", "owner", o.ws]);
    assert.equal((await run(v))[0].status, "found");
    assert.equal(fake.calls[0].claims.subject_type, "user");

    // neither: unchanged behaviour, no tool access above S0
    const plain = await mint({ userId: "cust_1", name: "Ama" });
    assert.equal(plain.status, 200);
    const pv = verify(plain.data.token, secret);
    assert.equal(pv.ok, true);
    assert.equal(pv.claims.subjectType, null);
    assert.equal((await run(pv))[0].refusal, "step_up_required");

    // negative cases: nothing is minted
    const bad = [
      [{ userId: "u", subjectType: "user" }, "subject_role_pair"],
      [{ userId: "u", role: "owner" }, "subject_role_pair"],
      [{ userId: "u", subjectType: "User", role: "owner" }, "invalid_subject_type"],
      [{ userId: "u", subjectType: "user", role: "own er" }, "invalid_role"],
      [{ userId: "u", subjectType: "u", role: "owner" }, "invalid_subject_type"],
      [{ userId: "u", subjectType: 5, role: "owner" }, "invalid_subject_type"],
      [{ userId: "u", subjectType: "anonymous", role: "owner" }, "reserved_principal"],
      [{ userId: "u", subjectType: "user", role: "anonymous" }, "reserved_principal"],
      [{ userId: "u", subjectType: "user", role: "owner", extra: 1 }, "unknown_field"],
      [{ userId: "u", tenant: "ws_other" }, "unknown_field"],
    ];
    for (const [body, code] of bad) {
      const r = await mint(body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.data.error.code, code, JSON.stringify(body));
      assert.equal(r.data.token, undefined);
    }
  } finally { await s.close(); }
});
