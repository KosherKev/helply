"use strict";
/** The dashboard's Tools screen (web/src/app/Tools.tsx): its decisions, and the API promises it relies on. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./_helpers");
const { createFakeProduct, manifest, defaultTools, tool } = require("./_fake-product");

const logic = () => import("../web/src/app/toolsLogic.js");
const CRED = "svc-secret-do-not-echo";
const connectBody = { product: "texify", baseUrl: "https://texify.test", credential: CRED };

test("tools screen: the connect form refuses an incomplete or malformed product before anything is sent", async () => {
  const { connectProblem, replacesProduct } = await logic();
  assert.equal(connectProblem(connectBody), null);
  for (const bad of [{ product: "" }, { product: "Texify" }, { product: "1x" }, { baseUrl: "texify.test" }, { baseUrl: "javascript:alert(1)" }, { credential: "   " }]) {
    const msg = connectProblem({ ...connectBody, ...bad });
    assert.ok(msg, JSON.stringify(bad));
    assert.ok(!msg.includes(CRED), "a form message never repeats the credential");
  }
  assert.equal(replacesProduct([{ product: "texify" }], " texify "), true);
  assert.equal(replacesProduct([{ product: "texify" }], "other"), false);
});

test("tools screen: errors are explained, and readiness lists what is still missing", async () => {
  const { toolError, missingSteps, toolStatus } = await logic();
  assert.match(toolError({ code: "approval_mismatch", message: "approveHash must be ..." }), /nothing was approved/);
  assert.equal(toolError({ code: "demo_read_only", message: "This is a shared demo." }), "This is a shared demo.");
  assert.match(toolError({ code: "manifest_rejected", message: "The manifest was rejected: userId" }), /userId\. No tools were stored/);
  assert.equal(toolError(undefined), "Something went wrong.");
  const on = { tools: [{ state: "enabled" }], keys: [{ status: "active" }], enabled: true };
  assert.deepEqual(missingSteps(on), []);
  assert.equal(missingSteps({ ...on, tools: [{ state: "needs_reapproval" }, { state: "disabled" }] }).length, 1);
  assert.equal(missingSteps({ ...on, keys: [{ status: "pending" }, { status: "retiring" }] }).length, 1);
  assert.equal(missingSteps({ tools: [], keys: [], enabled: false }).length, 3);
  assert.equal(toolStatus("needs_reapproval").tone, "warn");
});

test("tools screen: approving a stale hash is refused; approving what is now shown works", async () => {
  const { approveBody, toolError } = await logic();
  const fake = createFakeProduct({ credential: CRED });
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    await s.call("/v1/tools/products", { method: "POST", token: o.token, body: connectBody });
    const shown = (await s.call("/v1/tools", { token: o.token })).data.tools[0];
    // The product changes the tool while the admin is still reading the old one.
    fake.state.manifest = manifest(defaultTools().map((x) => (x.name === shown.name ? { ...x, description: `${x.description} Changed.` } : x)));
    await s.call("/v1/tools/products/texify/refresh", { method: "POST", token: o.token });
    const r = await s.call(`/v1/tools/${shown.name}`, { method: "PUT", token: o.token, body: approveBody(shown) });
    assert.equal(r.status, 409);
    assert.match(toolError(r.data.error), /read the tool again/);
    const now = (await s.call("/v1/tools", { token: o.token })).data.tools.find((x) => x.name === shown.name);
    assert.equal(now.state, "disabled", "nothing was approved");
    assert.equal((await s.call(`/v1/tools/${now.name}`, { method: "PUT", token: o.token, body: approveBody(now) })).data.state, "enabled");
  } finally { await s.close(); }
});

test("tools screen: the credential is never shown back, audited or logged, even when connecting fails", async () => {
  const fake = createFakeProduct({ credential: CRED });
  const printed = [];
  const originals = ["log", "warn", "error", "info"].map((k) => [k, console[k]]);
  for (const [k] of originals) console[k] = (...a) => printed.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x) ?? String(x))).join(" "));
  const s = await boot({ overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const o = await s.register("Alpha");
    const seen = [];
    const call = async (path, opts) => { const r = await s.call(path, { token: o.token, ...opts }); seen.push(JSON.stringify(r.data)); return r; };
    assert.equal((await call("/v1/tools/products", { method: "POST", body: connectBody })).status, 201);
    fake.state.manifest = manifest([tool("texify.get_by_user", "S1", { userId: { type: "string", maxLength: 20, pattern: "^[a-z]+$" } })]);
    assert.equal((await call("/v1/tools/products", { method: "POST", body: connectBody })).status, 422);
    assert.equal((await call("/v1/tools/products", { method: "POST", body: { ...connectBody, product: "BAD" } })).status, 400);
    await call("/v1/tools");
    await call("/v1/tools/keys");
    seen.push(JSON.stringify((await s.repo.listAudit(o.ws, {})).data));
    assert.ok(![...seen, ...printed].join("\n").includes(CRED));
    assert.ok(!seen.join("").includes("PRIVATE KEY"));
  } finally {
    for (const [k, fn] of originals) console[k] = fn;
    await s.close();
  }
});

test("tools screen: the setting is switched by an admin with a boolean only, and leaves other settings alone", async () => {
  const s = await boot();
  try {
    const o = await s.register("Alpha");
    const agent = await s.addMember(o, "agent");
    const before = (await s.call("/v1/workspace", { token: o.token })).data.settings;
    assert.equal(before.diagnosticTools, false);
    const patch = (token, v) => s.call("/v1/workspace", { method: "PATCH", token, body: { settings: { diagnosticTools: v } } });
    assert.equal((await patch(agent.token, true)).status, 403);
    assert.equal((await patch(o.token, "yes")).status, 400);
    const on = await patch(o.token, true);
    assert.equal(on.status, 200);
    assert.deepEqual(on.data.settings, { ...before, diagnosticTools: true });
  } finally { await s.close(); }
});

test("tools screen: in the read-only demo the reads work and every write is refused with demo_read_only", async () => {
  const fake = createFakeProduct({ credential: CRED });
  const s = await boot({ env: { DEMO_MODE: "true" }, overrides: { fetchImpl: fake.fetchImpl } });
  try {
    const token = (await s.call("/v1/auth/login", { method: "POST", body: { email: "owner@kwikpay.demo", password: s.config.demoPassword } })).data.session;
    assert.deepEqual((await s.call("/v1/tools", { token })).data, { products: [], tools: [] });
    assert.deepEqual((await s.call("/v1/tools/keys", { token })).data, { data: [] });
    for (const [method, path, body] of [
      ["POST", "/v1/tools/products", connectBody], ["POST", "/v1/tools/products/texify/refresh"], ["PUT", "/v1/tools/texify.get_recent_sends", { enabled: true, approveHash: "x" }],
      ["POST", "/v1/tools/keys"], ["POST", "/v1/tools/keys/k1/activate"], ["DELETE", "/v1/tools/keys/k1"], ["PATCH", "/v1/workspace", { settings: { diagnosticTools: true } }],
    ]) {
      const r = await s.call(path, { method, body, token });
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.equal(r.data.error.code, "demo_read_only", `${method} ${path}`);
    }
    assert.equal(fake.calls.length, 0);
    assert.equal((await s.call("/v1/workspace", { token })).data.settings.diagnosticTools, false);
  } finally { await s.close(); }
});
