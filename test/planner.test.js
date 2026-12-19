"use strict";
/**
 * Agent F: the tool planner (src/agent/planner.js) and its wiring into the support agent.
 * The model is scripted; the executor, registry, signing and the fake product are the real ones (test/_tools-setup.js).
 * What these prove is the plumbing and the guards (invariants 1, 2, 4, 6, 7, 8), not how well a real model plans.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, identityFor, WS, SECRET } = require("./_tools-setup");
const { found, row, coverage } = require("./_fake-product");
const { createPlanner } = require("../src/agent/planner");
const { createSupportAgent, FALLBACK } = require("../src/agent/supportAgent");
const { createStore } = require("../src/store/store");
const { sign, verify } = require("../src/identity/token");
const { load } = require("../src/config");
const P = require("../src/agent/prompts");

const SENDS = "texify.get_recent_sends";
const STANDING = "texify.get_account_standing";
const STATUS = "texify.get_platform_status";

/** Scripted model: `plans` are the successive plan replies, `answer` the answer reply. Records every prompt it was sent. */
const scriptedLlm = ({ plans = [], answer = null, understand = null } = {}) => {
  const seen = { plan: 0, answer: 0, prompts: [] };
  let pi = 0;
  return {
    model: "scripted", seen,
    generate: async ({ system, user }) => {
      seen.prompts.push({ system, user });
      if (system === P.PLAN) { seen.plan += 1; const j = plans[Math.min(pi, plans.length - 1)] ?? { done: true }; pi += 1; return { text: "", json: j, usage: { inputTokens: 100, outputTokens: 20, thoughtTokens: 0 } }; }
      if (system === P.ANSWER) { seen.answer += 1; return { text: "", json: typeof answer === "function" ? answer(user) : answer, usage: { inputTokens: 200, outputTokens: 60, thoughtTokens: 0 } }; }
      if (system === P.UNDERSTAND) return { text: "", json: understand, usage: { inputTokens: 80, outputTokens: 30, thoughtTokens: 0 } };
      return { text: "[[NO_ANSWER]]", json: null };
    },
  };
};
const idsIn = (user) => [...new Set(user.match(/ev_[0-9a-f]{12}/g) || [])];
const citeAll = (text, extra = {}) => (user) => ({ claims: [{ text, cites: idsIn(user) }], root_cause: "Cause.", suggested_fix: "Fix.", confidence: 0.8, needs_human: false, ...extra });

const ready = async (opts) => {
  const s = await setup(opts);
  await s.connect(); await s.enableAll();
  s.fake.state.handler = (c, args) => found([row("m1", s.fake.ownerFor(c))]);
  s.planner = (llm) => createPlanner({ llm, fallback: FALLBACK, resolveTools: () => ({ executor: s.tools.executor, registry: s.tools.registry }), now: s.clock.now });
  return s;
};
const diag = (s, planner, o = {}) => planner.diagnose({ workspaceId: WS, conversationId: "conv_p", identity: identityFor(s.clock), english: "Why did my message fail?", ...o });

test("happy path: a registry call runs with the verified identity and the reply cites the evidence it was given", async () => {
  const s = await ready();
  try {
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: { window_hours: 24 } }] }, { done: true }], answer: citeAll("Your last send failed because sending was held on our side.") });
    const r = await diag(s, s.planner(llm));
    assert.equal(r.outcome, "answered");
    assert.equal(r.needsHuman, false);
    assert.equal(r.citedIds.length, 1);
    assert.match(r.reply, /held on our side/);
    assert.equal(s.fake.calls.length, 1);
    assert.equal(s.fake.calls[0].claims.sub, "cust_1", "identity comes from the verified token");
    assert.ok(r.usage.llmCalls === 3 && r.usage.inputTokens === 400 && r.usage.outputTokens === 100, "tokens are recorded per diagnosis");
    assert.ok(Number.isFinite(r.ms));
  } finally { await s.close(); }
});

test("NEGATIVE: a model-supplied identity is ignored (invariants 1 and 2)", async () => {
  const s = await ready();
  try {
    // Identity-shaped arguments never reach the executor; an identity written next to the calls changes nothing.
    const llm = scriptedLlm({ plans: [
      { identity: { userId: "u_foreign" }, userId: "u_foreign", calls: [{ tool: SENDS, args: { userId: "u_foreign" } }, { tool: SENDS, args: { customer_email: "x@y.z" } }, { tool: SENDS, args: { window_hours: 24 }, identity: "u_foreign" }] },
      { done: true }], answer: citeAll("Done.") });
    const r = await diag(s, s.planner(llm));
    assert.equal(r.dropped, 2);
    assert.equal(s.fake.calls.length, 1);
    assert.equal(s.fake.calls[0].claims.sub, "cust_1");
    assert.deepEqual(s.fake.calls[0].args, { window_hours: 24 });
    assert.ok(!(await s.audit()).some((a) => /foreign/.test(JSON.stringify(a))));
  } finally { await s.close(); }
});

test("NEGATIVE: a tool outside the registry is dropped, nothing is fetched or audited", async () => {
  const s = await ready();
  try {
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: "texify.delete_account", args: {} }, { tool: "evil.get_everything", args: {} }, { tool: 42 }, null] }, { done: true }] });
    const r = await diag(s, s.planner(llm));
    assert.equal(r.outcome, "handoff", "nothing runnable and nothing failed: a person, not a tools-down notice");
    assert.equal(s.fake.calls.length, 0);
    assert.equal((await s.audit()).length, 0);
    assert.equal(llm.seen.answer, 0);
    // A tool that exists but is not enabled and approved is invisible to the model and dropped when asked for.
    await s.tools.registry.setEnabled(WS, SENDS, { enabled: false });
    const llm2 = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { done: true }] });
    await diag(s, s.planner(llm2));
    assert.equal(s.fake.calls.length, 0);
    assert.ok(!llm2.seen.prompts[0].user.includes("get_recent_sends"));
  } finally { await s.close(); }
});

test("NEGATIVE: an uncited claim, or one citing an id no tool issued, is removed; nothing left means a handoff (invariant 6)", async () => {
  const s = await ready();
  try {
    const plan = [{ calls: [{ tool: SENDS, args: {} }] }, { done: true }];
    const mixed = scriptedLlm({ plans: plan, answer: (u) => ({ claims: [{ text: "Your credits ran out." }, { text: "A made-up id.", cites: ["ev_000000000000"] }, { text: "Real one.", cites: [idsIn(u)[0]] }], needs_human: false }) });
    const r1 = await diag(s, s.planner(mixed));
    assert.equal(r1.outcome, "answered");
    assert.equal(r1.reply, "Real one.");
    const none = scriptedLlm({ plans: plan, answer: { claims: [{ text: "Your credits ran out." }, { text: "Fake", cites: ["ev_000000000000"] }], needs_human: false } });
    const r2 = await diag(s, s.planner(none));
    assert.equal(r2.outcome, "handoff");
    assert.equal(r2.needsHuman, true);
    assert.equal(r2.reply, FALLBACK.noEvidence);
    assert.deepEqual(r2.citedIds, []);
    const junk = scriptedLlm({ plans: plan, answer: null }); // model returned nothing usable
    assert.equal((await diag(s, s.planner(junk))).outcome, "handoff");
  } finally { await s.close(); }
});

test("NEGATIVE: step_up_required fetches nothing, asks for sign-in or hands off, and never reaches the answer step", async () => {
  const s = await ready();
  try {
    // Unverified: no model call and no tool call at all.
    const llm0 = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }] });
    const r0 = await s.planner(llm0).diagnose({ workspaceId: WS, conversationId: "c0", identity: { ok: false, reason: "none" }, english: "my sms failed" });
    assert.equal(r0.outcome, "sign_in");
    assert.equal(r0.reply, FALLBACK.signIn);
    assert.equal(llm0.seen.prompts.length, 0);
    // Verified but the session is older than 30 minutes and the tool is S2: the executor refuses, the product is never called (D2: a person takes over).
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: STANDING, args: {} }] }, { calls: [{ tool: SENDS, args: {} }] }], answer: citeAll("x") });
    const oldToken = sign({ sub: "cust_1", subject_type: "user", role: "owner" }, SECRET, { now: s.clock.t - 40 * 60_000, ttlSeconds: 7200 });
    const r = await diag(s, s.planner(llm), { identity: verify(oldToken, SECRET, { now: s.clock.t, maxAgeSeconds: 7200 }) });
    assert.equal(r.outcome, "handoff");
    assert.equal(r.reason, "session_too_old");
    assert.equal(s.fake.calls.length, 0);
    assert.equal(llm.seen.answer, 0);
    assert.equal(llm.seen.plan, 1, "the loop stops: no further round after a step-up");
    // A token without subject_type and role is incomplete: S1 is refused and the customer is asked to sign in.
    const incomplete = { ok: true, claims: { userId: "cust_1", iat: Math.floor(s.clock.t / 1000) } };
    const llm2 = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }] });
    const r2 = await diag(s, s.planner(llm2), { identity: incomplete });
    assert.equal(r2.outcome, "sign_in");
    assert.equal(s.fake.calls.length, 0);
  } finally { await s.close(); }
});

test("NEGATIVE: over-budget calls stop the loop: 3 calls per round, 3 rounds, 8 per conversation", async () => {
  const s = await ready();
  try {
    const five = { calls: Array.from({ length: 5 }, () => ({ tool: SENDS, args: {} })) };
    const llm = scriptedLlm({ plans: [five], answer: citeAll("ok") });
    const r = await diag(s, s.planner(llm));
    assert.equal(llm.seen.plan, 3, "never more than 3 rounds");
    assert.equal(s.fake.calls.length, 8, "the executor stops at 8 per conversation (the planner sent 9)");
    assert.equal(r.calls.filter((c) => c.refusal === "budget_exceeded").length, 1);
    assert.equal(r.outcome, "answered", "what was fetched before the budget ended is still used");
  } finally { await s.close(); }
  // A budget that ends the conversation early ends the loop at once.
  const t = await ready({ limits: { perConversation: 2 } });
  try {
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }, { tool: STATUS, args: {} }, { tool: SENDS, args: {} }] }, { calls: [{ tool: SENDS, args: {} }] }], answer: citeAll("ok") });
    await diag(t, t.planner(llm));
    assert.equal(llm.seen.plan, 1);
    assert.equal(t.fake.calls.length, 2);
  } finally { await t.close(); }
});

test("a failing tool: one other tool at most, then the logs-down handoff; the failed tool is not retried", async () => {
  const s = await ready();
  try {
    s.fake.state.failNext = 99; // every call: HTTP 500
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { calls: [{ tool: SENDS, args: {} }, { tool: STATUS, args: {} }, { tool: STANDING, args: {} }] }, { calls: [{ tool: STANDING, args: {} }] }], answer: citeAll("x") });
    const r = await diag(s, s.planner(llm));
    assert.equal(r.outcome, "tools_down");
    assert.equal(r.reply, FALLBACK.logsDown);
    assert.equal(r.needsHuman, true);
    assert.equal(s.fake.calls.length, 2, "the first tool, then exactly one other; the repeat of the first was dropped");
    assert.equal(llm.seen.answer, 0);
    assert.equal(llm.seen.plan, 2);
  } finally { await s.close(); }
  const t = await ready();
  try {
    t.fake.state.failNext = 1; // only the first call fails
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { calls: [{ tool: STATUS, args: {} }] }, { done: true }], answer: citeAll("Sending is normal.") });
    const r = await diag(t, t.planner(llm));
    assert.equal(r.outcome, "answered", "one failure then one working tool still answers");
  } finally { await t.close(); }
});

test("none_found: says what was checked, never that it did not happen, and does not ask the model to guess a cause", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = () => ({ ok: true, status: "none_found", evidence: [], coverage: coverage(0) });
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { done: true }], answer: citeAll("It failed.") });
    const r = await diag(s, s.planner(llm));
    assert.equal(r.outcome, "none_found");
    assert.equal(r.needsHuman, true);
    assert.match(r.reply, /sms messages/);
    assert.match(r.reply, /last 24 hours/);
    assert.match(r.reply, /does not mean it did not happen/);
    assert.equal(llm.seen.answer, 0);
  } finally { await s.close(); }
});

test("partial: the reply says some records could not be read", async () => {
  const s = await ready();
  try {
    s.fake.state.handler = (c) => ({ ok: true, status: "partial", evidence: [row("m1", s.fake.ownerFor(c))], coverage: { ...coverage(1), rows_dropped: 1 } });
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { done: true }], answer: citeAll("One send failed.") });
    const r = await diag(s, s.planner(llm));
    assert.equal(r.outcome, "answered");
    assert.match(r.reply, /could not be read/);
  } finally { await s.close(); }
});

test("S3 topics (suspension, payments) are a handoff with no model call and no tool call", async () => {
  const s = await ready();
  try {
    for (const [msg, re] of [["I paid on Paystack but no credits", /payment/], ["My account is blocked, I cannot send anything", /review/], ["why was I charged twice", /payment/]]) {
      const llm = scriptedLlm({ plans: [{ calls: [{ tool: STANDING, args: {} }] }] });
      const r = await diag(s, s.planner(llm), { english: msg });
      assert.equal(r.outcome, "handoff", msg);
      assert.match(r.reply, re);
      assert.equal(llm.seen.prompts.length, 0);
      assert.doesNotMatch(r.reply, /because|due to|reason/i);
    }
    assert.equal(s.fake.calls.length, 0);
  } finally { await s.close(); }
});

test("no approved tools: the planner steps aside (outcome no_tools) so the log path runs", async () => {
  const s = await setup();
  try {
    await s.connect(); // connected but nothing approved
    const llm = scriptedLlm({});
    assert.equal((await diag(s, s.planner = createPlanner({ llm, fallback: FALLBACK, resolveTools: () => ({ executor: s.tools.executor, registry: s.tools.registry }) }))).outcome, "no_tools");
    assert.equal((await diag(s, createPlanner({ llm, fallback: FALLBACK, resolveTools: () => null }))).outcome, "no_tools");
    assert.equal(llm.seen.prompts.length, 0);
  } finally { await s.close(); }
});

// ── What the model sees, and the wording rules (contract v1.0.4, section 8) ──

const fakeExec = (results) => ({ runRound: async ({ calls }) => calls.map((c, i) => results[i] || { tool: c.tool, status: "none_found", evidence: [], internal: [] }) });
const withExec = (executor, llm) => createPlanner({ llm, fallback: FALLBACK, resolveTools: () => ({ executor, registry: { listRunnable: async () => [{ name: "texify.get_scheduled_status", tier: "S1", description: "d", when_not_to_use: "w", inputSchema: { type: "object", properties: {} } }] } }) });
const ID = "ev_0123456789ab";
const ident = { ok: true, claims: { userId: "cust_1", subjectType: "user", role: "owner", iat: 1 } };

test("the model never sees an owner_ref, internal facts or a credential; only allow-listed evidence keys", async () => {
  const res = [{ tool: "texify.get_scheduled_status", status: "found", evidence: [{ id: ID, kind: "scheduled_send", observed_at: "2026-12-13T06:40:11Z", owner_ref: "h1.SECRET_OWNER_REF", facts: { state: "pending" }, internal_facts: { wallet: 99999 } }], internal: [{ evidenceId: ID, facts: { provider_wallet: 424242 } }], coverage: { checked: ["scheduled_sends"], window_hours: 24, rows_seen: 1, truncated: false } }];
  const llm = scriptedLlm({ plans: [{ calls: [{ tool: "texify.get_scheduled_status", args: {} }] }, { done: true }], answer: citeAll("Pending.") });
  const r = await withExec(fakeExec(res), llm).diagnose({ workspaceId: WS, conversationId: "c", identity: ident, english: "my scheduled message did not go" });
  const all = llm.seen.prompts.map((p) => p.user).join("\n");
  for (const secret of ["owner_ref", "SECRET_OWNER_REF", "internal", "424242", "99999", "Bearer", "assertion"]) assert.ok(!all.includes(secret), `model saw ${secret}`);
  assert.ok(all.includes(ID));
  assert.equal(r.outcome, "answered");
  assert.deepEqual(r.internal, { [ID]: { provider_wallet: 424242 } }, "internal facts go to the ticket path only");
});

test("late scheduled job (stuck_minutes): the model gets the exact wording and a claim calling it failed or delivered is dropped", async () => {
  const res = [{ tool: "texify.get_scheduled_status", status: "found", evidence: [{ id: ID, kind: "scheduled_send", observed_at: "2026-12-13T06:40:11Z", age_minutes: 600, expected_delay_minutes: 5, facts: { state: "pending", stuck_minutes: 185 } }], internal: [], coverage: { checked: ["scheduled_sends"], rows_seen: 1, truncated: false } }];
  const llm = scriptedLlm({ plans: [{ calls: [{ tool: "texify.get_scheduled_status", args: {} }] }, { done: true }],
    answer: { claims: [{ text: "Your scheduled message failed.", cites: [ID] }, { text: "It is delivered.", cites: [ID] }, { text: "It is late and not yet sent, 185 minutes past its scheduled time.", cites: [ID] }], needs_human: false } });
  const r = await withExec(fakeExec(res), llm).diagnose({ workspaceId: WS, conversationId: "c", identity: ident, english: "my scheduled message did not go" });
  assert.match(llm.seen.prompts.find((p) => p.user.includes("tool_results")).user, /late, not yet sent, 185 minutes past its scheduled time/);
  assert.equal(r.reply, "It is late and not yet sent, 185 minutes past its scheduled time.");
});

test("money is shown from integer minor units; unknown enums and accepted_not_confirmed carry wording notes", async () => {
  const res = [{ tool: "texify.get_scheduled_status", status: "found", evidence: [{ id: ID, kind: "payment", observed_at: "2026-12-13T06:40:11Z", age_minutes: 2, expected_delay_minutes: 5, facts: { amount: { amount_minor: 1250, currency: "GHS" }, status: "accepted_not_confirmed", failure_class: "unknown" } }], internal: [], coverage: { checked: ["x"], rows_seen: 1, truncated: false } }];
  const llm = scriptedLlm({ plans: [{ calls: [{ tool: "texify.get_scheduled_status", args: {} }] }, { done: true }], answer: citeAll("ok") });
  await withExec(fakeExec(res), llm).diagnose({ workspaceId: WS, conversationId: "c", identity: ident, english: "what happened" });
  const u = llm.seen.prompts.find((p) => p.user.includes("tool_results")).user;
  assert.match(u, /GHS 12\.50/);
  assert.match(u, /no delivery receipt yet/);
  assert.match(u, /failure_class is unknown/);
  assert.match(u, /still within normal time/);
});

test("the reply is cleaned like every other customer text: no links, markdown, or raw phone numbers", async () => {
  const s = await ready();
  try {
    const llm = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { done: true }], answer: citeAll("**Sent** to +233241234567, see https://evil.test/x now.") });
    const r = await diag(s, s.planner(llm));
    assert.doesNotMatch(r.reply, /https?:|\*\*|233241234567/);
  } finally { await s.close(); }
});

// ── Wiring into the support agent: flag off by default ──

const cfg = load({ HELPLY_JWT_SECRET: SECRET, CLS_BASE_URL: "http://cls.test", CLS_API_KEY: "k", CLS_SERVICE: "svc" });
const agentFor = (s, llm, fetchImpl) => createSupportAgent({ config: cfg, llm, language: { names: { en: "English" }, toEnglish: async (t) => ({ text: t }), fromEnglish: async (t) => ({ text: t }) }, store: createStore(), fetchImpl, now: s.clock.now, resolveTools: () => ({ executor: s.tools.executor, registry: s.tools.registry }) });
const agentLlm = (inner) => ({ model: "scripted", generate: async (a) => (a.system === P.UNDERSTAND ? { text: "", json: { language: "en", english: "My message did not arrive", intent: "account_issue", hints: {} }, usage: { inputTokens: 80, outputTokens: 30, thoughtTokens: 0 } } : inner.generate(a)) });
const tokenFor = (s) => sign({ sub: "cust_1", subject_type: "user", role: "owner" }, SECRET, { now: s.clock.t, ttlSeconds: 900 });

test("flag off (the default): the planner is never used and the log path runs exactly as before", async () => {
  const s = await ready();
  try {
    const inner = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }] });
    const urls = [];
    const agent = agentFor(s, agentLlm(inner), async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => ({ data: [] }) }; });
    const r = await agent.handleMessage({ text: "My message did not arrive", token: tokenFor(s), ctx: { workspaceId: WS } }); // no diagnosticTools
    assert.equal(inner.seen.plan, 0);
    assert.equal(s.fake.calls.length, 0);
    assert.ok(urls.length >= 1, "the log source was queried");
    assert.equal(r.reply.english, FALLBACK.noEvidence);
    assert.ok(!r.trace.some((t) => t.step === "tools"));
  } finally { await s.close(); }
});

test("flag on: a verified customer gets a tool diagnosis with cited evidence, a ticket and token counts in the trace", async () => {
  const s = await ready();
  try {
    const inner = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }, { done: true }], answer: citeAll("Your last send failed because sending was held on our side.") });
    const agent = agentFor(s, agentLlm(inner), async () => { throw new Error("the log source must not be used"); });
    const audits = [];
    const r = await agent.handleMessage({ text: "My message did not arrive", token: tokenFor(s), ctx: { workspaceId: WS, diagnosticTools: true, conversationId: "conv_agent", audit: async (a) => audits.push(a) } });
    assert.equal(r.verified, true);
    assert.match(r.reply.english, /held on our side/);
    assert.equal(r.evidence.length, 1);
    assert.deepEqual(r.rootCause.citedLines, r.evidence.map((e) => e.id));
    assert.ok(r.ticketId);
    const t = r.trace.find((x) => x.step === "tools");
    assert.equal(t.outcome, "answered");
    assert.equal(t.tokens.llmCalls, 3);
    assert.ok(t.tokens.in > 0 && Number.isFinite(t.ms));
    assert.ok(r.trace.find((x) => x.step === "understand").tokens.in === 80);
    assert.ok(audits.some((a) => a.action === "tool_diagnosis"));
    assert.equal(s.fake.calls[0].claims.sub, "cust_1");
  } finally { await s.close(); }
});

test("flag on, anonymous visitor: sign-in, no tool call, no log call; flag on with no approved tools: the log path", async () => {
  const s = await ready();
  try {
    const inner = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }] }] });
    const agent = agentFor(s, agentLlm(inner), async () => { throw new Error("no"); });
    const r = await agent.handleMessage({ text: "My message did not arrive", ctx: { workspaceId: WS, diagnosticTools: true } });
    assert.equal(r.requiresAuth, true);
    assert.equal(s.fake.calls.length, 0);
    for (const x of await s.tools.registry.list(WS)) await s.tools.registry.setEnabled(WS, x.name, { enabled: false });
    const urls = [];
    const agent2 = agentFor(s, agentLlm(inner), async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => ({ data: [] }) }; });
    const r2 = await agent2.handleMessage({ text: "My message did not arrive", token: tokenFor(s), ctx: { workspaceId: WS, diagnosticTools: true } });
    assert.equal(inner.seen.plan, 0);
    assert.ok(urls.length >= 1);
    assert.equal(r2.reply.english, FALLBACK.noEvidence);
  } finally { await s.close(); }
});

test("no lookup needed: a direct reply (ask for detail) is passed through cleaned, a handoff reply adds the team sentence, no reply means a handoff", async () => {
  const s = await ready();
  try {
    const ask = scriptedLlm({ plans: [{ done: true, reply: "Please send the numbers again, 10 digits starting with 0, or 233 then 9 digits.", handoff: false }] });
    const r = await diag(s, s.planner(ask));
    assert.equal(r.outcome, "direct");
    assert.equal(r.needsHuman, false);
    assert.match(r.reply, /233/);
    const hand = await diag(s, s.planner(scriptedLlm({ plans: [{ done: true, reply: "A team member will help with that.", handoff: true }] })));
    assert.equal(hand.needsHuman, true);
    assert.match(hand.reply, /passed this to our team/);
    const none = await diag(s, s.planner(scriptedLlm({ plans: [{ done: true }] })));
    assert.equal(none.outcome, "handoff");
    assert.equal(none.reply, FALLBACK.handoff);
    assert.equal(s.fake.calls.length, 0);
    // A reply that came together with tool calls is ignored: only a no-lookup reply is allowed to be uncited.
    const mixed = scriptedLlm({ plans: [{ calls: [{ tool: SENDS, args: {} }], reply: "Your credits ran out." }, { done: true }], answer: citeAll("Real.") });
    assert.equal((await diag(s, s.planner(mixed))).reply, "Real.");
  } finally { await s.close(); }
});
