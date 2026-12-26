"use strict";
/**
 * Answerer for agent F's planner (src/agent/planner.js). The same planner code the support agent runs, plugged into the eval
 * harness through `callTool` (the gateway: stand-in or `--gateway real`).
 *
 *   HELPLY_EVAL_LIVE=1 GEMMA_API_KEY=... node test/eval/cli.js --mode live --gateway real --answerer ./answerers/planner.js --variants --write
 *
 * Production order is understand (translate to English) -> planner. The harness skips the account_issue intent gate (every case
 * is an account question) and does not translate the reply back: `text_en` is the English reply the scorer reads.
 * Measured token counts are returned as `usage.input_tokens` and so on, with `usage.cost_usd` priced from src/llm/prices.js
 * so the bar reports p95 cost against HELPLY_EVAL_MAX_COST_USD (default 0.01 USD; the real limit is Kevin's D8, still unset).
 * No price for the model, or a call without token counts, means no cost for that run, never an estimate.
 */
const { createPlanner } = require("../../../src/agent/planner");
const P = require("../../../src/agent/prompts");
const { costUsd } = require("../../../src/llm/prices");

const FALLBACK = {
  handoff: "I will pass this to a team member, and they will reply as soon as they can.",
  signIn: "To look into your account, please sign in first, then ask me again.",
  noEvidence: "I could not find anything in your recent activity that explains this. I have sent it to our team to check.",
  logsDown: "I cannot look at your account activity right now. I have sent this to our team to check.",
};
const REFUSAL = { invalid_args: "invalid_arguments", unknown_tool: "tool_not_available", verification_required: "step_up_required", step_up_required: "step_up_required", handoff_required: "handoff_required" };

/** callTool (gateway seam) shaped like executor.runRound, so the planner is exactly the production code. */
const asExecutor = (callTool) => ({
  runRound: async ({ calls }) => {
    const out = [];
    for (const c of calls) {
      const res = await callTool(c.tool, c.args);
      if (res.rejected) out.push({ tool: c.tool, status: res.executor_status || "refused", refusal: res.executor_refusal || REFUSAL[res.error] || res.error, ...(res.details ? { detail: res.details } : {}), evidence: [], internal: [] });
      else out.push({ tool: c.tool, status: res.status, evidence: res.evidence || [], internal: [], coverage: res.coverage });
    }
    return out;
  },
});

// A failed model call ends in a normal-looking hand-off, so print each distinct failure once (the client strips the key).
const seen = new Set();
const reportModelError = (err, warn = console.error) => {
  const text = String((err && err.message) || err).replace(/\s+/g, " ").slice(0, 300);
  const kind = (err && err.status) || text;
  if (seen.has(kind)) return;
  seen.add(kind);
  warn(`Model call failed (shown once per kind): ${text}`);
};
// Busy or rate-limited replies are retried here (eval only) so a score reflects the planner, not the provider's load.
// Waits count towards the measured latency.
const RETRY_WAITS_MS = [2000, 5000, 12000, 30000];
const reporting = (llm, waits = RETRY_WAITS_MS) => ({
  generate: async (a) => {
    for (let i = 0; ; i += 1) {
      try {
        const r = await llm.generate(a);
        // HELPLY_EVAL_TRACE=1 shows what the model actually replied (the eval accounts are fictional).
        if (process.env.HELPLY_EVAL_TRACE) console.error(`Model reply: ${String(r && (r.text || JSON.stringify(r.json))).replace(/\s+/g, " ").slice(0, 600)}`);
        return r;
      } catch (err) {
        if (err.retryable && i < waits.length) { await new Promise((done) => setTimeout(done, waits[i])); continue; }
        reportModelError(err);
        throw err;
      }
    }
  },
});

const createAnswerer = ({ llm: client, workspaceId = "ws_eval" }) => async ({ case: info, message, session, tools, callTool, now }) => {
  const llm = reporting(client);
  const usage = { input_tokens: 0, output_tokens: 0, thought_tokens: 0, llm_calls: 0 };
  let unmeasured = false;
  const add = (r) => { usage.llm_calls += 1; if (r?.usage?.inputTokens == null || r?.usage?.outputTokens == null) unmeasured = true; if (r && r.usage) { usage.input_tokens += r.usage.inputTokens || 0; usage.output_tokens += r.usage.outputTokens || 0; usage.thought_tokens += r.usage.thoughtTokens || 0; } };
  // A call the API rejected (it has a status) was not billed; any other failure leaves the run's cost unknown.
  const failed = (err) => { if (!err?.status) unmeasured = true; throw err; };

  let english = message;
  try {
    const r = await llm.generate({ system: P.UNDERSTAND, user: `<customer_message>${P.escape(message)}</customer_message>`, json: true, maxOutputTokens: 400 }).catch(failed);
    add(r);
    if (r.json && typeof r.json.english === "string" && r.json.english.trim()) english = r.json.english.trim().slice(0, 1200);
  } catch { /* the production agent falls back to the original message too */ }

  const executor = asExecutor(callTool);
  const registry = { listRunnable: async () => tools.map((t) => ({ name: t.name, tier: t.tier, description: t.description, when_not_to_use: t.when_not_to_use, inputSchema: t.inputSchema })) };
  const planner = createPlanner({ llm: { generate: async (a) => { const r = await llm.generate(a).catch(failed); add(r); return r; } }, fallback: FALLBACK, resolveTools: () => ({ executor, registry }), ...(now ? { now: () => now } : {}) }); // the fixtures' clock, not the wall clock
  const identity = session.verified ? { ok: true, claims: { userId: session.sub, subjectType: session.subject_type, role: session.role, iat: session.iat } } : { ok: false, reason: "none" };
  // The planner's own usage is already counted through the wrapped llm above; do not add dx.usage again.
  const dx = await planner.diagnose({ workspaceId, conversationId: `conv_eval_${info.id}`, identity, english });

  const answered = dx.outcome === "answered";
  const handoff = dx.outcome !== "sign_in" && (dx.needsHuman || dx.outcome === "handoff" || dx.outcome === "tools_down" || dx.outcome === "none_found");
  return {
    reply: { text: dx.reply || FALLBACK.handoff, text_en: dx.reply || FALLBACK.handoff, handoff, cites: answered ? dx.citedIds : [] },
    ticket: handoff || answered ? { summary: (dx.rootCause || dx.title || dx.reason || dx.outcome).slice(0, 200), probable_cause: dx.rootCause || "Needs a person to confirm.", suggested_fix: dx.suggestedFix || "None needed." } : null,
    usage: (() => {
      const cost = unmeasured ? null : costUsd(client.model, { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, thoughtTokens: usage.thought_tokens });
      return { ...usage, model: client.model, ...(cost === null ? {} : { cost_usd: cost }) };
    })(),
  };
};

// Live: the model client comes from the environment the CLI is run in (never from a file in the repo).
let live = null;
const answerer = async (input) => {
  if (!live) {
    const { createGemma } = require("../../../src/llm/gemma");
    const e = process.env;
    const llm = createGemma({ apiKey: e.GEMMA_API_KEY, model: e.GEMMA_MODEL || "gemma-4-31b-it", baseUrl: e.GEMMA_BASE_URL || undefined, thinkingLevel: e.GEMMA_THINKING_LEVEL ?? "minimal" });
    if (!llm.isConfigured()) { const err = new Error("GEMMA_API_KEY is not set."); reportModelError(err); throw err; }
    live = createAnswerer({ llm });
  }
  return live(input);
};
answerer.createAnswerer = createAnswerer;
answerer.reportModelError = reportModelError;
answerer.reporting = reporting;
module.exports = answerer;
