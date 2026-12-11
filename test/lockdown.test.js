"use strict";
/** Public demo lockdown (read-only demo workspace) and the daily AI limit. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./_helpers");
const { load } = require("../src/config");

const login = async (s) => (await s.call("/v1/auth/login", { method: "POST", body: { email: "owner@kwikpay.demo", password: s.config.demoPassword } })).data.session;
const refused = (r, label) => { assert.equal(r.status, 403, label); assert.equal(r.data.error.code, "demo_read_only", label); };

test("public demo: the published owner login and anonymous console access cannot change the demo workspace", async () => {
  const s = await boot({ env: { DEMO_MODE: "true" } });
  try {
    const token = await login(s);
    const before = (await s.call("/v1/knowledge", { token })).data;
    for (const [method, path, body] of [
      ["PATCH", "/v1/workspace", { name: "Defaced" }], ["POST", "/v1/team/invitations", { email: "x@evil.test", role: "admin" }],
      ["POST", "/v1/api-keys", { name: "k", scopes: ["tickets:read"] }], ["PUT", "/v1/log-source", {}], ["POST", "/v1/webhooks", {}],
      ["POST", "/v1/identity/rotate-secret", {}], ["POST", "/v1/channels", {}], ["POST", "/v1/faqs", {}], ["POST", "/v1/knowledge", { title: "t", text: "u" }],
      ["POST", "/v1/onboarding/pause", {}], ["DELETE", "/v1/customers/usr_demo_ama/data"],
    ]) refused(await s.call(path, { method, body, token }), `${method} ${path}`);
    refused(await s.call("/v1/knowledge", { method: "POST", body: { title: "t", text: "u" } }), "anonymous POST");
    refused(await s.call("/v1/tickets/T-0001", { method: "PATCH", body: { status: "resolved" } }), "anonymous PATCH");
    assert.deepEqual((await s.call("/v1/knowledge", { token })).data, before, "nothing changed");
    assert.equal((await s.call("/v1/workspace", { token })).status, 200, "reading works");
  } finally { await s.close(); }
});

test("public demo: inbox actions work, and other workspaces are not restricted", async () => {
  const s = await boot({ env: { DEMO_MODE: "true" } });
  try {
    const token = await login(s);
    const chat = await s.call("/v1/support/message", { method: "POST", body: { message: "hello there" } });
    const id = chat.data.conversationId;
    assert.equal((await s.call(`/v1/conversations/${id}/takeover`, { method: "POST", token })).status, 200);
    assert.equal((await s.call(`/v1/conversations/${id}/messages`, { method: "POST", token, body: { text: "A person here." } })).status, 201);
    assert.equal((await s.call(`/v1/conversations/${id}/resolve`, { method: "POST", token })).status, 200);
    assert.equal((await s.call("/v1/auth/logout", { method: "POST", token })).status, 204);
    const own = await s.register("Mine");
    assert.equal((await s.call("/v1/workspace", { method: "PATCH", token: own.token, body: { name: "Renamed" } })).status, 200);
  } finally { await s.close(); }
});

test("demo lockdown settings: editable only when asked, private log sources follow, sign-up can be closed", () => {
  assert.equal(load({ DEMO_MODE: "true" }).demoReadOnly, true);
  assert.equal(load({ DEMO_MODE: "true" }).allowPrivateLogSources, false);
  assert.equal(load({ DEMO_MODE: "true", DEMO_READ_ONLY: "false" }).demoReadOnly, false);
  assert.equal(load({ DEMO_MODE: "true", DEMO_READ_ONLY: "false" }).allowPrivateLogSources, true);
  assert.equal(load({}).demoReadOnly, false);
  assert.equal(load({ DEMO_MODE: "true", DISABLE_SIGNUP: "true" }).allowSignup, false);
  assert.deepEqual(load({}).aiDaily, { perWorkspace: 200, total: 1000 });
  assert.deepEqual(load({ AI_DAILY_LIMIT_WORKSPACE: "0", AI_DAILY_LIMIT_TOTAL: "lots" }).aiDaily, { perWorkspace: 0, total: 1000 });
});

const counting = () => {
  const { makeLlm } = require("./_helpers");
  const llm = makeLlm();
  const calls = { n: 0 };
  return { calls, llm: { ...llm, generate: (a) => { calls.n += 1; return llm.generate(a); } } };
};

test("daily limit per workspace: past it the message is kept and handed to a person with no model call", async () => {
  const { llm, calls } = counting();
  const s = await boot({ env: { AI_DAILY_LIMIT_WORKSPACE: "2" }, overrides: { llm } });
  try {
    const a = await s.register("Acme");
    const b = await s.register("Beta");
    const send = (o, message) => s.call("/v1/support/message", { method: "POST", body: { message, publicKey: o.workspace.publicKey } });
    await send(a, "one"); await send(a, "two");
    const used = calls.n;
    const third = await send(a, "three");
    assert.equal(third.status, 200);
    assert.equal(third.data.needsHuman, true);
    assert.ok(third.data.ticketId);
    assert.equal(calls.n, used, "no model call past the limit");
    const kept = await s.repo.listMessages(a.ws, third.data.conversationId);
    assert.equal(kept[0].text, "three");
    await send(b, "hello");
    assert.ok(calls.n > used, "another workspace still has its own allowance");

    const conv = await s.repo.createConversation(a.ws, { language: "tw" });
    const preview = await s.call(`/v1/conversations/${conv.id}/translate-preview`, { method: "POST", token: a.token, body: { text: "Hi" } });
    assert.equal(preview.status, 429);
    assert.equal(preview.data.error.code, "ai_limit_reached");
    assert.equal((await s.call(`/v1/conversations/${conv.id}/messages`, { method: "POST", token: a.token, body: { text: "Hi" } })).status, 429);
    assert.equal((await s.call(`/v1/conversations/${conv.id}/messages`, { method: "POST", token: a.token, body: { text: "Maakye", language: "customer" } })).status, 201);
    const run = await s.call("/v1/onboarding/test", { method: "POST", token: a.token, body: { userId: "usr_1", message: "hi" } });
    assert.equal(run.status, 429);
  } finally { await s.close(); }
});

test("daily limit for the whole server: new workspaces cannot get around it", async () => {
  const { llm, calls } = counting();
  const s = await boot({ env: { AI_DAILY_LIMIT_TOTAL: "1" }, overrides: { llm } });
  try {
    const a = await s.register("Acme");
    const b = await s.register("Beta");
    const send = (o) => s.call("/v1/support/message", { method: "POST", body: { message: "hello", publicKey: o.workspace.publicKey } });
    await send(a);
    const used = calls.n;
    assert.equal((await send(b)).data.needsHuman, true);
    assert.equal(calls.n, used);
  } finally { await s.close(); }
});

test("daily limit: voice is refused before any speech call, and the count resets the next day", async () => {
  let heard = 0;
  const khaya = { isConfigured: () => true, transcribe: async () => { heard += 1; return "hello"; }, synthesize: async () => Buffer.from("x"), translate: async (t) => t };
  const s = await boot({ env: { AI_DAILY_LIMIT_WORKSPACE: "1" }, overrides: { khaya } });
  try {
    const a = await s.register("Acme");
    const body = { audioBase64: Buffer.from("audio").toString("base64"), publicKey: a.workspace.publicKey };
    await s.call("/v1/support/message", { method: "POST", body: { message: "one", publicKey: a.workspace.publicKey } });
    const v = await s.call("/v1/support/voice", { method: "POST", body });
    assert.equal(v.status, 429);
    assert.equal(heard, 0);
    assert.equal(await s.repo.addAiUse(a.ws, "2099-01-01", 1), true, "a new day starts from zero");
    assert.equal(await s.repo.addAiUse(a.ws, "2099-01-01", 1), false);
  } finally { await s.close(); }
});
