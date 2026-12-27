"use strict";
/**
 * Tool planner (agent F). docs/PLANNER_BRIEF.md, docs/TOOL_CONTRACT.md sections 5 to 10.
 *
 *   English message + verified identity + approved registry
 *     -> round loop (max 3 rounds, 3 calls per round, 8 per conversation): the model REQUESTS calls as JSON
 *     -> code drops anything outside the registry, drops identity-shaped arguments, and hands the rest to executor.runRound
 *     -> answer step: the model writes claims, each citing evidence ids the executor issued; uncited claims are dropped.
 *
 * The model never supplies an identity (the executor gets `identity` from the caller, which got it from a verified token),
 * never sees a credential, an assertion or an owner_ref (only allow-listed evidence fields reach it), and cannot call a tool
 * that is not enabled and approved for this workspace. Tools never write.
 *
 * Cost and latency are RECORDED per diagnosis (`usage`, `ms`) and never enforced here (D8 limits are the eval pass bar only).
 */
const { scrubString } = require("../logs/redact");
const { isIdentityShaped } = require("../tools/lint");
const P = require("./prompts");
const R = require("./rules");

const MAX_ROUNDS = 3;
const MAX_CALLS_PER_ROUND = 3;
const REPLY_MAX = 900;

// Contract section 7: S3 topics are always a human handoff, so no tool is called for them.
const SENSITIVE = [
  { topic: "account_status", re: /\b(suspend\w*|block(ed)?|banned?|deactivat\w*|locked(\s+out)?|restricted)\b/i },
  { topic: "payment", re: /\b(paid|payment|pay(ing)?\s+for|paystack|momo|mobile\s+money|refund\w*|charged|deposit\w*|invoice\w*|transaction\w*|dispute\w*)\b/i },
];

const STEP_UP_REASONS_HANDOFF = new Set(["session_too_old"]); // D2: a stale S2 session ends in a person, not a prompt

const plain = (v) => v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const scrubDeep = (v) => (typeof v === "string" ? scrubString(v) : Array.isArray(v) ? v.map(scrubDeep) : plain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubDeep(x)])) : v);

/** What the model may see of a result: allow-listed evidence keys only (never owner_ref, internal facts or credentials). */
const modelView = (r) => ({
  tool: r.tool, status: r.status,
  ...(r.refusal ? { refusal: r.refusal } : {}),
  evidence: (r.evidence || []).map((e) => scrubDeep({
    id: e.id, kind: e.kind, observed_at: R.humanTime(e.observed_at),
    ...(e.age_minutes !== undefined ? { age_minutes: e.age_minutes } : {}),
    ...(e.expected_delay_minutes !== undefined ? { expected_delay_minutes: e.expected_delay_minutes } : {}),
    facts: R.viewFacts(e.facts), ...(R.hintsFor(e).length ? { wording: R.hintsFor(e) } : {}),
  })),
  ...(r.coverage ? { coverage: scrubDeep(R.viewFacts(r.coverage)) } : {}),
});

const toolCard = (t) => ({ name: t.name, tier: t.tier, description: t.description, when_not_to_use: t.when_not_to_use, args: (t.inputSchema && t.inputSchema.properties) || {}, required: (t.inputSchema && t.inputSchema.required) || [] });

/** `error` is set for a failed call: one the API rejected (it has a status) was not billed, anything else is unknown. */
const addUsage = (acc, step, r, error) => {
  acc.llmCalls += 1;
  const u = r && r.usage;
  if (r ? !u || u.inputTokens == null || u.outputTokens == null : !(error && error.status)) acc.unmeasured += 1;
  if (u) {
    acc.inputTokens += u.inputTokens || 0; acc.outputTokens += u.outputTokens || 0; acc.thoughtTokens += u.thoughtTokens || 0;
    acc.steps.push({ step, inputTokens: u.inputTokens ?? null, outputTokens: u.outputTokens ?? null, thoughtTokens: u.thoughtTokens || 0 });
  } else acc.steps.push({ step, inputTokens: null, outputTokens: null, thoughtTokens: 0 });
};

/**
 * @param {{llm:{generate:Function}, fallback:object, resolveTools:()=>({executor:object, registry:object}|null), now?:()=>number}} deps
 * `fallback` is the agent's FALLBACK text table. `resolveTools` is late-bound because the executor is built after the agent.
 */
const createPlanner = ({ llm, fallback, resolveTools, now = () => Date.now() }) => {
  /** Runnable (enabled, approved) tools this identity may even be shown. */
  const visibleTools = async (workspaceId, tools) => (await tools.registry.listRunnable(workspaceId)).filter((t) => t.tier !== "S3");

  const result = (o) => ({ evidence: [], citedIds: [], calls: [], rounds: 0, needsHuman: false, ...o });

  /**
   * @param {{workspaceId:string, conversationId:string, identity:object|null, english:string, tone?:string, requestId?:string}} p
   * `identity` is the output of the token verifier. Nothing the model writes can change it or the workspace.
   * @returns outcome: "answered" | "handoff" | "sign_in" | "tools_down" | "none_found" | "no_tools" (use the log path)
   */
  const diagnose = async ({ workspaceId, conversationId, identity, english, tone, requestId }) => {
    const t0 = now();
    const usage = { unmeasured: 0, llmCalls: 0, inputTokens: 0, outputTokens: 0, thoughtTokens: 0, steps: [] };
    const done = (o) => result({ ...o, usage, ms: now() - t0 });

    const tools = resolveTools();
    if (!tools) return done({ outcome: "no_tools" });
    const visible = await visibleTools(workspaceId, tools);
    if (!visible.length) return done({ outcome: "no_tools" });

    // Fail closed: no verified identity means no customer data and no model call at all.
    if (!identity || !identity.ok) return done({ outcome: "sign_in", reply: fallback.signIn, needsHuman: false });

    // S3 topics: a person, never a model-composed diagnosis (contract section 7).
    const sensitive = SENSITIVE.find((s) => s.re.test(english));
    if (sensitive) {
      return done({
        outcome: "handoff", reason: `sensitive_${sensitive.topic}`, needsHuman: true, title: sensitive.topic === "payment" ? "Payment question: handoff only" : "Account status question: handoff only",
        reply: sensitive.topic === "payment"
          ? "I can't check payments from here. A member of our team will look at your payment and get back to you. Please have your payment reference ready."
          : "I can't go into the details of your account here. A member of our team will review it and get back to you.",
      });
    }

    // Message text and full numbers are S3 (contract section 7); mistyped numbers need no lookup at all.
    if (R.RESTRICTED_CONTENT.test(english)) return done({ outcome: "handoff", reason: "restricted_content", needsHuman: true, title: "Asked for message text or full numbers: handoff only", reply: R.CONTENT_REPLY });
    if (R.hasMistypedNumbers(english)) return done({ outcome: "direct", reason: "mistyped_numbers", needsHuman: false, reply: R.FORMAT_REPLY });

    const byName = new Map(visible.map((t) => [t.name, t]));
    const cards = JSON.stringify(visible.map(toolCard));
    const results = []; // executor results in order
    const transcript = [];
    const issued = new Map(); // evidence id -> evidence row (only what a tool returned)
    const internal = new Map(); // evidence id -> internal facts (ticket only)
    const calls = [];
    let dropped = 0;
    let failures = 0;
    const failedTools = new Set();
    let stopReason = null;
    let rounds = 0;
    let stepUp = null;
    let direct = null; // a no-lookup reply the model offered (ask for detail / hand off); never carries account claims
    const find = R.toolFinder(visible, identity, now());
    const named = R.namedMessage(english); // a message id the customer quoted is looked up, on their own account only
    const ran = []; // { tool, args, status } of every call that ran
    let queued = null; // calls code decided on, run without asking the model again
    let namedLookup = false;

    for (let round = 1; round <= MAX_ROUNDS && !stopReason; round += 1) {
      let want;
      if (queued) {
        want = queued;
        queued = null;
      } else if (round === 1 && named && find("get_recent_sends")) {
        namedLookup = true;
        want = [{ tool: find("get_recent_sends"), args: { message_id: named } }];
      } else {
        let plan = null;
        try {
          const r = await llm.generate({
            system: P.PLAN,
            user: `<tools>\n${cards}\n</tools>\n<customer_message>${P.escape(english)}</customer_message>${transcript.length ? `\n<tool_results>\n${transcript.join("\n")}\n</tool_results>` : ""}\nRound ${round} of ${MAX_ROUNDS}.`,
            json: true, maxOutputTokens: 500,
          });
          addUsage(usage, `plan_${round}`, r);
          plan = r.json;
        } catch (err) {
          addUsage(usage, `plan_${round}`, null, err);
          stopReason = "model_error";
          break;
        }
        const asked = plan && typeof plan === "object" && plan.done !== true && Array.isArray(plan.calls) ? plan.calls : [];
        if (plan && typeof plan === "object" && typeof plan.reply === "string" && plan.reply.trim() && !asked.length) direct = { text: cleanReply(plan.reply, 400), handoff: plan.handoff === true };

        // Code decides what may run. Identity-shaped arguments, unknown tools and tools that already failed are dropped, not repaired.
        want = [];
        for (const c of asked.slice(0, MAX_CALLS_PER_ROUND)) {
          const name = c && typeof c.tool === "string" ? c.tool : "";
          const args = c && c.args !== undefined ? c.args : {};
          if (!byName.has(name) || !plain(args) || Object.keys(args).some(isIdentityShaped) || failedTools.has(name)) { dropped += 1; continue; }
          want.push({ tool: name, args });
        }
        // The model looked at nothing: check the usual places anyway (read-only, no arguments, the customer's own account).
        if (!asked.length && round === 1) want = R.triage(find, english);
        else if (!asked.length) break;
      }
      if (failures >= 1) want = want.slice(0, 1); // after a failure: one other tool at most
      if (!want.length) { transcript.push(`Round ${round}: none of those calls could be run. Use only the listed tools, with only their listed arguments.`); continue; }

      rounds = round;
      const out = await tools.executor.runRound({ workspaceId, conversationId, identity, requestId, calls: want });
      for (const [n, r] of out.entries()) {
        ran.push({ tool: r.tool, args: (want[n] && want[n].args) || {}, status: r.status });
        results.push(r);
        calls.push({ tool: r.tool, status: r.status, ...(r.refusal ? { refusal: r.refusal } : {}), rows: (r.evidence || []).length });
        transcript.push(JSON.stringify(modelView(r)));
        for (const e of r.evidence || []) issued.set(e.id, e);
        for (const i of r.internal || []) internal.set(i.evidenceId, i.facts);
        if (r.status === "refused" && r.refusal === "step_up_required") { stepUp = r; stopReason = "step_up"; break; }
        if (r.status === "refused" && r.refusal === "handoff_required") { stopReason = "handoff_required"; break; }
        if (r.status === "refused" && r.refusal === "budget_exceeded") { stopReason = "budget"; break; }
        if (r.status === "refused" || r.status === "error") {
          failures += 1;
          if (r.refusal !== "invalid_arguments") failedTools.add(r.tool); // one corrected retry of a malformed call; a failing tool is not retried
          if (failures >= 2) { stopReason = "tools_down"; break; }
        }
      }
      if (stopReason) break;
      const more = R.followUps(find, ran, [...issued.values()]).filter((c) => !failedTools.has(c.tool));
      if (more.length) queued = more;
      // Something was found and nothing failed: answer now rather than pay for a "done?" call.
      else if (namedLookup || (issued.size && !failures)) break;
    }

    const base = { calls, rounds, dropped, usage, ms: 0 };
    const fin = (o) => result({ ...base, ...o, usage, ms: now() - t0 });

    if (stopReason === "step_up") {
      const handoff = STEP_UP_REASONS_HANDOFF.has(stepUp.detail && stepUp.detail.reason);
      return fin(handoff
        ? { outcome: "handoff", reason: "session_too_old", needsHuman: true, title: "Customer session too old for this lookup", reply: "For your security I can't look at that from this chat. A member of our team will help you and get back to you." }
        : { outcome: "sign_in", reply: fallback.signIn, needsHuman: false });
    }
    if (stopReason === "handoff_required") return fin({ outcome: "handoff", reason: "tier_s3", needsHuman: true, title: "Needs a person (restricted data)", reply: fallback.handoff });

    const usable = results.filter((r) => ["found", "partial", "none_found"].includes(r.status));
    // No lookup ran and nothing failed: the model asked for detail or a person. Uncited by construction, so it may state no account facts (prompt rule).
    if (!results.length && !stopReason) {
      if (direct && direct.text) return fin({ outcome: "direct", needsHuman: direct.handoff, title: direct.handoff ? "Needs a person" : undefined, reason: "no_lookup", reply: direct.handoff ? `${direct.text} I have passed this to our team.`.slice(0, REPLY_MAX) : direct.text });
      return fin({ outcome: "handoff", reason: "no_lookup", needsHuman: true, title: "No lookup could help", reply: fallback.handoff });
    }
    if (!usable.length) return fin({ outcome: "tools_down", reason: stopReason || "no_results", needsHuman: true, title: "Tool lookup unavailable", reply: fallback.logsDown });

    // A platform with nothing wrong says nothing about the customer's own messages: on its own it is still "nothing matched".
    const onlyQuietPlatform = usable.some((r) => r.status === "none_found")
      && [...issued.values()].every((e) => e.kind === "platform_status" && e.facts.sms_sending === "normal" && e.facts.international_affected !== true);

    // Nothing matched (or the message the customer named is not there): say what was checked, never that it did not happen (contract section 8 rule 8).
    if (!issued.size || onlyQuietPlatform || (namedLookup && ran[0] && ran[0].status === "none_found")) {
      const checked = [...new Set(usable.flatMap((r) => (r.coverage && r.coverage.checked) || []))].map((c) => String(c).replace(/_/g, " "));
      const win = usable.map((r) => r.coverage && r.coverage.window_hours).filter(Number.isInteger)[0];
      return fin({
        outcome: "none_found", needsHuman: true, title: "No matching activity found",
        reply: `I can only look at your own account. I looked${checked.length ? ` at ${checked.join(" and ")}` : ""}${win ? ` for the last ${win} hours` : ""} and could not find anything matching what you described, which does not mean it did not happen. I have passed this to our team to check.`,
      });
    }

    const rows = [...issued.values()];
    const partial = usable.some((r) => r.status === "partial");
    // What the contract fixes, or a clean bill of health, is written by code: no answer call.
    const fixed = partial || failures ? null : R.composed(rows, ran);
    let ans = null;
    const kept = [];
    const citedIds = new Set();
    const keep = (text, ids) => { kept.push(text); ids.forEach((id) => citedIds.add(id)); };
    let codeNeedsHuman = false;
    if (fixed) {
      for (const c of fixed.sentences) keep(c.text, c.ids);
      codeNeedsHuman = fixed.needsHuman;
      ans = { root_cause: fixed.rootCause, suggested_fix: fixed.suggestedFix, confidence: 0.8, needs_human: fixed.needsHuman };
    } else {
      // Answer step: claims with citations, from evidence only.
      try {
        const r = await llm.generate({
          system: P.ANSWER,
          user: `<customer_message>${P.escape(english)}</customer_message>\n<tool_results>\n${usable.map((x) => JSON.stringify(modelView(x))).join("\n")}\n</tool_results>${tone && ["friendly", "formal", "concise"].includes(tone) ? `\n<tone>${tone}</tone>` : ""}`,
          json: true, maxOutputTokens: 700,
        });
        addUsage(usage, "answer", r);
        ans = r.json;
      } catch (err) {
        addUsage(usage, "answer", null, err);
      }
      const lateIds = new Set(rows.filter((e) => Number.isInteger(e.facts && e.facts.stuck_minutes)).map((e) => e.id));
      const anyQueued = rows.some(R.stillQueued);
      const notTheirCredits = rows.some(R.heldOnOurSide) && !rows.some((e) => e.facts && e.facts.failure_class === "insufficient_credits");
      for (const c of ans && Array.isArray(ans.claims) ? ans.claims.slice(0, 6) : []) {
        let text = c && typeof c.text === "string" ? R.cleanClaim(c.text.trim()) : "";
        const ids = [...new Set((Array.isArray(c && c.cites) ? c.cites : []).filter((id) => issued.has(id)))];
        // Advice to send again is dropped while something is queued, unless the sentence rests only on failed items.
        if (anyQueued && !ids.every((id) => issued.get(id).facts.status === "failed")) text = R.withoutResendAdvice(text);
        if (!text || !ids.length) continue; // invariant 6: no issued evidence id, no claim
        if (ids.every((id) => lateIds.has(id)) && /\b(failed|delivered|abandoned|normal processing)\b/i.test(text)) continue; // contract v1.0.4: late, not yet sent
        if (notTheirCredits && R.ADVISES_CREDITS.test(text)) continue; // held on our side: never send the customer to top up
        keep(text, ids);
      }
      const extra = R.completions(rows, kept.join(" "), now(), english);
      for (const c of extra.sentences) keep(c.text, c.ids);
      codeNeedsHuman = extra.needsHuman;
    }
    if (!kept.length) return fin({ outcome: "handoff", reason: "no_cited_claims", needsHuman: true, title: "Tools did not explain the issue", reply: fallback.noEvidence, evidenceRows: rows.slice(0, 5), internal });

    const needsHuman = codeNeedsHuman || !ans || ans.needs_human === true;
    let reply = cleanReply(kept.join(" "));
    if (partial) reply = `${reply} Some of your records could not be read, so this may not be the full picture.`.trim();
    if (needsHuman) reply = `${reply} I have passed this to our team to check.`.trim();
    const cites = [...citedIds];
    return fin({
      outcome: "answered", needsHuman, reply, citedIds: cites,
      evidence: cites.map((id) => issued.get(id)),
      internal: Object.fromEntries(cites.filter((id) => internal.has(id)).map((id) => [id, internal.get(id)])),
      rootCause: cleanReply(String((ans && ans.root_cause) || ""), 300),
      suggestedFix: cleanReply(String((ans && ans.suggested_fix) || ""), 300),
      confidence: Number.isFinite(Number(ans && ans.confidence)) ? Math.min(1, Math.max(0, Number(ans.confidence))) : 0,
    });
  };

  return { diagnose };
};

/** Same guard as the log path's cleanText: scrub, strip tags, links and markdown. */
const cleanReply = (text, max = REPLY_MAX) =>
  scrubString(String(text ?? "")).replace(/<[^>]*>/g, "").replace(/https?:\/\/\S+/gi, "").replace(/[`#>]/g, "")
    // Markdown asterisks go; the ones inside a masked number (+233*****0008) stay.
    .replace(/\*+/g, (m, i, all) => (/\d/.test(all[i - 1] || "") || /\d/.test(all[i + m.length] || "") ? m : "")).replace(/\s+/g, " ").trim().slice(0, max);

module.exports = { createPlanner, MAX_ROUNDS, MAX_CALLS_PER_ROUND, SENSITIVE, modelView };
