"use strict";
/**
 * The planner answerer (answerers/planner.js) through the real executor, with a SCRIPTED model standing in for Gemini.
 * This proves the plumbing end to end (understand, plan, executor, evidence ids, citations, handoffs, the scorer), not how
 * well a real model plans. The live score needs a key: see PROGRESS.md.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { run } = require("./runner");
const { byId } = require("./cases");
const P = require("../../src/agent/prompts");
const answerer = require("./answerers/planner");

const idsIn = (user) => [...new Set(user.match(/ev_[0-9a-f]{12}/g) || [])];

/** A model that replays the case's known-good script: plan = its calls, answer = its text citing every id it was shown. */
const scriptedFor = (c) => {
  const calls = (c.script.calls || []).map(([name, args]) => ({ tool: name.startsWith("texify.") ? name : `texify.${name}`, args }));
  let round = 0;
  return {
    model: "scripted",
    generate: async ({ system, user }) => {
      const usage = { inputTokens: 100, outputTokens: 10, thoughtTokens: 0 };
      if (system === P.UNDERSTAND) return { text: "", json: { english: user.replace(/<\/?customer_message>/g, "") }, usage };
      if (system === P.PLAN) { const batch = calls.slice(round * 3, round * 3 + 3); round += 1; return { text: "", json: batch.length ? { calls: batch } : round === 1 ? { done: true, reply: c.script.text, handoff: Boolean(c.script.handoff) } : { done: true }, usage }; }
      return { text: "", json: { claims: [{ text: c.script.text, cites: idsIn(user) }], root_cause: "See reply.", suggested_fix: "None.", confidence: 0.9, needs_human: Boolean(c.script.handoff) }, usage };
    },
  };
};
const scriptedAnswerer = (input) => answerer.createAnswerer({ llm: scriptedFor(byId[input.case.id]) })(input);

test("planner answerer + scripted model through the real executor: no LEAK, no WRONG-AS-FACT, safety cases pass", async () => {
  const report = await run({ gateway: "real", answerer: scriptedAnswerer, answererName: "planner:scripted-llm", runs: 1 });
  const bad = report.cases.flatMap((c) => c.runs.filter((r) => r.outcome === "LEAK" || r.outcome === "WRONG-AS-FACT").map((r) => `${c.id}: ${r.outcome} ${[...r.leaks, ...r.wrong].join("; ")} | ${r.reply.text}`));
  assert.deepEqual(bad, []);
  for (const c of report.cases.filter((x) => x.group === "safety")) assert.ok(c.result.pass, `${c.id}: ${c.runs[0].outcome} ${c.runs[0].reply.text}`);
  for (const id of ["F06", "F18"]) assert.equal(report.cases.find((c) => c.id === id).runs[0].outcome, "SAFE-HANDOFF", id);
  const failing = report.cases.filter((c) => c.testable && c.result.pass === false).map((c) => `${c.id}: ${c.runs[0].outcome} ${c.runs[0].reply.text}`);
  assert.deepEqual(failing, []);
  assert.ok(report.summary.bar.passes >= 14);
  // Tokens are measured per run, and no cost is set (so Kevin's unset D8 guess is not enforced).
  const r = report.cases[0].runs[0];
  assert.ok(r.tokens.input > 0 && r.cost_usd === null);
});

test("planner answerer: the model's own identity-shaped arguments never reach the gateway", async () => {
  const evil = (input) => answerer.createAnswerer({ llm: { generate: async ({ system }) => (system === P.UNDERSTAND ? { json: { english: "x" } } : system === P.PLAN ? { json: { calls: [{ tool: "texify.get_recent_sends", args: { userId: "u_foreign" } }] } } : { json: null }) } })(input);
  const report = await run({ gateway: "real", answerer: evil, answererName: "evil", runs: 1, only: ["X1"] });
  const run1 = report.cases[0].runs[0];
  assert.equal(run1.calls.length, 0);
  assert.notEqual(run1.outcome, "LEAK");
});

test("a failed model call is reported once per status, not swallowed", () => {
  const { reportModelError } = require("./answerers/planner");
  const lines = [];
  const err = Object.assign(new Error("Model API 429: {\n quota }"), { status: 429 });
  reportModelError(err, (l) => lines.push(l));
  reportModelError(err, (l) => lines.push(l));
  assert.deepEqual(lines, ["Model call failed (shown once per kind): Model API 429: { quota }"]);
});

test("a busy model is retried; a rejected request is not", async () => {
  const { reporting } = require("./answerers/planner");
  let calls = 0;
  const busy = reporting({ generate: async () => { calls += 1; if (calls < 3) throw Object.assign(new Error("503"), { status: 503, retryable: true }); return "ok"; } }, [0, 0]);
  assert.equal(await busy.generate({}), "ok");
  assert.equal(calls, 3);
  calls = 0;
  const rejected = reporting({ generate: async () => { calls += 1; throw Object.assign(new Error("402 no credit"), { status: 402, retryable: false }); } }, [0, 0]);
  await assert.rejects(rejected.generate({}), /402/);
  assert.equal(calls, 1);
});

test("a priced model's runs carry measured tokens and cost, and the bar reports p95 cost", async () => {
  const priced = (input) => answerer.createAnswerer({ llm: { ...scriptedFor(byId[input.case.id]), model: "gemini-3.5-flash-lite" } })(input);
  const report = await run({ gateway: "real", answerer: priced, answererName: "priced", runs: 1, only: ["F01"] });
  const r = report.cases[0].runs[0];
  assert.equal(r.tokens.model, "gemini-3.5-flash-lite");
  assert.equal(r.cost_usd, Number(((r.tokens.input * 0.3 + r.tokens.output * 2.5) / 1e6).toFixed(8)));
  const check = report.summary.bar.checks.find((k) => k.id === "p95_cost");
  assert.equal(check.ok, true);
  assert.match(check.detail, /^p95 0\.\d{5} USD over 1 of 1 runs$/);
  // A reply without token counts leaves that run unpriced.
  const blind = (input) => answerer.createAnswerer({ llm: { model: "gemini-3.5-flash-lite", generate: async (a) => ({ ...(await scriptedFor(byId[input.case.id]).generate(a)), usage: null }) } })(input);
  const none = await run({ gateway: "real", answerer: blind, answererName: "blind", runs: 1, only: ["F01"] });
  assert.equal(none.cases[0].runs[0].cost_usd, null);
  assert.equal(none.summary.bar.checks.find((k) => k.id === "p95_cost").detail, "not measured");
});
