"use strict";
/**
 * Tool executor (docs/TOOL_CONTRACT.md sections 2, 5 to 8, 10, 11). The model only REQUESTS a call; this code decides.
 *   budgets -> registry -> breaker -> tier gate -> argument validation -> sign assertion -> call -> check, re-scope, redact -> audit
 * Identity comes from `identity` (a verified token) and nowhere else. Nothing here reads an id from arguments or model output.
 * Every refusal fetches nothing, and every call (including refusals) writes one audit row WITHOUT result bodies.
 */
const crypto = require("node:crypto");
const { newId } = require("../security/crypto");
const { validateArgs } = require("./validate");
const { argsSha256 } = require("./jcs");
const { ownerRef } = require("./keys");
const { processResponse } = require("./output");
const { TIER_RANK } = require("./lint");

const LIMITS = Object.freeze({ perRound: 3, rounds: 3, perConversation: 8, perCustomerPerHour: 30, s2MaxAgeSeconds: 1800, breakerErrors: 5, breakerWindowMs: 60_000, breakerOpenMs: 300_000, maxBodyChars: 256 * 1024 });
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

const createExecutor = ({ driver, registry, keyring, fetchImpl = fetch, now = () => Date.now(), limits = {}, onAlert = async () => {} }) => {
  const L = { ...LIMITS, ...limits };
  const breakers = new Map(); // `${ws}:${product}` -> { errors: number[], openUntil: number } (this process only)
  const iso = () => new Date(now()).toISOString();

  const breakerKey = (ws, product) => `${ws}:${product}`;
  const breakerOpen = (ws, product) => (breakers.get(breakerKey(ws, product))?.openUntil || 0) > now();
  const breakerError = async (ws, product) => {
    const k = breakerKey(ws, product);
    const b = breakers.get(k) || { errors: [], openUntil: 0 };
    b.errors = [...b.errors.filter((t) => now() - t < L.breakerWindowMs), now()];
    if (b.errors.length >= L.breakerErrors && b.openUntil <= now()) {
      b.openUntil = now() + L.breakerOpenMs;
      b.errors = [];
      await Promise.resolve(onAlert(ws, { kind: "tools_circuit_open", product })).catch(() => {});
    }
    breakers.set(k, b);
  };

  const audit = (row) => driver.run(
    "INSERT INTO tool_audit (id, workspace_id, conversation_id, customer_ref, tool, tier, round, args_sha256, status, refusal, rows_returned, rows_dropped, latency_ms, request_id, kid, jti, failure_cause, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [newId("tca"), row.ws, row.conv || null, row.customerRef || null, row.tool, row.tier || null, row.round, row.argsSha || null, row.status, row.refusal || null, row.rowsReturned || 0, row.rowsDropped || 0, row.latencyMs ?? null, row.requestId || null, row.kid || null, row.jti || null, row.failureCause || null, iso()]
  );

  const isAnon = (v) => typeof v === "string" && v.trim().toLowerCase() === "anonymous";
  const refused = (refusal, detail) => ({ status: "refused", refusal, ...(detail ? { detail } : {}), evidence: [], internal: [] });

  /** What the verified token allows. No complete identity means no customer data at all. */
  const principalOf = (identity) => {
    const c = identity && identity.ok ? identity.claims : null;
    if (!c || !c.userId || !c.subjectType || !c.role || isAnon(c.userId) || isAnon(c.subjectType) || isAnon(c.role) || !Number.isInteger(c.iat)) return null; // "anonymous" is reserved for S0 (contract section 5)
    return c;
  };

  const callOne = async ({ ws, conv, identity, requestId, round, bud }, { tool: name, args }) => {
    const principal = principalOf(identity);
    const customerRef = principal ? sha(principal.userId) : null;
    const base = { ws, conv, customerRef, tool: String(name).slice(0, 100), round, requestId };
    const done = async (res, extra = {}) => { await audit({ ...base, ...extra, status: res.status, refusal: res.refusal, rowsReturned: res.evidence.length, rowsDropped: extra.rowsDropped || 0 }); return { tool: base.tool, ...res }; };

    const reg = typeof name === "string" ? await registry.resolve(ws, name) : null;
    if (!reg) return done(refused("tool_not_available")); // unknown, disabled and un-approved read the same
    const tier = reg.tier;
    const b2 = { tier, tool: reg.tool.name };

    if (tier === "S3") return done(refused("handoff_required"), b2);
    if (breakerOpen(ws, reg.product)) return done(refused("circuit_open"), b2);

    // Tier gate. S0: anyone. S1: a complete verified identity. S2: also a token at most 30 minutes old.
    if (TIER_RANK[tier] >= 1 && !principal) return done(refused("step_up_required", { reason: identity && identity.ok ? "missing_subject_type_or_role" : "identity_required" }), b2);
    if (tier === "S2" && now() / 1000 - principal.iat > L.s2MaxAgeSeconds) return done(refused("step_up_required", { reason: "session_too_old" }), b2);

    const problems = args === undefined ? validateArgs(reg.tool.inputSchema, {}) : validateArgs(reg.tool.inputSchema, args);
    if (problems.length) return done(refused("invalid_arguments", problems.slice(0, 5)), b2);
    const cleanArgs = args === undefined ? {} : args;
    const w = reg.tool.limits.max_window_hours;
    if (w !== undefined && cleanArgs.window_hours !== undefined && cleanArgs.window_hours > w) return done(refused("invalid_arguments", ["args.window_hours: above this tool's window limit"]), b2);

    // Budgets come after argument validation (contract section 5 order): a malformed call never spends a slot it did not use.
    if (bud && (round > L.rounds || bud.inRound >= L.perRound || bud.total >= L.perConversation || (principal && bud.hour >= L.perCustomerPerHour))) return done(refused("budget_exceeded"), b2);

    const key = await keyring.signingKey(ws);
    if (!key) return done(refused("no_signing_key"), b2);

    // S0 never carries the customer: every S0 call, verified or not, is signed with the anonymous principal (contract section 5).
    const subject = tier === "S0" || !principal
      ? { sub: "anonymous", subjectType: "anonymous", role: "anonymous", sessionIat: Math.floor(now() / 1000) }
      : { sub: principal.userId, subjectType: principal.subjectType, role: principal.role, sessionIat: principal.iat };
    const expectedOwnerRef = tier === "S0" ? null : ownerRef({ ws, subjectType: subject.subjectType, id: subject.sub });
    const argsSha = argsSha256(cleanArgs);
    const started = now();

    let res = null;
    let last = null;
    let netCause = "adapter_unreachable";
    for (let attempt = 0; attempt < 2 && !res; attempt += 1) { // one retry, on a timeout or network failure only
      const a = keyring.signAssertion(key, { product: reg.product, ...subject, ws, conv, tool: reg.tool.name, args: cleanArgs, tierOk: tier });
      last = a;
      try {
        const r = await fetchImpl(`${reg.baseUrl}/helply/v1/tools/${encodeURIComponent(reg.tool.name)}`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(reg.tool.limits.timeout_ms),
          headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${reg.credential}`, "X-Helply-Assertion": a.jwt },
          body: JSON.stringify({ args: cleanArgs }),
        });
        const text = await r.text();
        res = { status: r.status, text: text.length > L.maxBodyChars ? "" : text };
      } catch (e) { netCause = e && e.name === "TimeoutError" ? "adapter_timeout" : "adapter_unreachable"; /* try once more */ }
    }
    const meta = { ...b2, argsSha, kid: key.kid, jti: last && last.jti, latencyMs: now() - started };
    // failure_cause: a closed enum, never message or exception text (contract section 11).
    const causeOf = (reason) => (reason === "product_unreachable" ? netCause
      : reason === "product_http_error" ? (res && res.status === 502 ? "adapter_bad_result" : res && res.status === 500 ? "adapter_threw" : "adapter_http_error")
      : "adapter_bad_result");
    const fail = async (reason, extra = {}) => { await breakerError(ws, reg.product); return done({ status: "error", refusal: reason, evidence: [], internal: [] }, { ...meta, failureCause: causeOf(reason), ...extra }); };
    if (!res) return fail("product_unreachable");

    const out = processResponse(res, { tool: reg.tool, tier, conv, expectedOwnerRef });
    if (!out.ok) return fail(out.reason, { rowsDropped: out.rowsDropped });
    return done({ status: out.status, evidence: out.evidence, internal: out.internal, coverage: out.coverage, ...(out.audienceNote ? { audienceNote: out.audienceNote } : {}) }, { ...meta, rowsDropped: out.rowsDropped });
  };

  /**
   * One planner round: up to 3 calls. Budgets are counted from the audit table, so they hold across processes and restarts.
   * @param {{workspaceId:string, conversationId:string, identity:object|null, requestId?:string, calls:Array<{tool:string,args?:object}>}} p
   */
  const runRound = async ({ workspaceId: ws, conversationId: conv, identity = null, requestId, calls }) => {
    const principal = principalOf(identity);
    const used = await driver.get("SELECT COUNT(*) AS n, COALESCE(MAX(round), 0) AS r FROM tool_audit WHERE workspace_id = ? AND conversation_id = ? AND (refusal IS NULL OR refusal <> 'budget_exceeded')", [ws, conv]);
    const round = Number(used.r) + 1;
    const total = Number(used.n);
    const hour = principal ? Number((await driver.get("SELECT COUNT(*) AS n FROM tool_audit WHERE workspace_id = ? AND customer_ref = ? AND created_at >= ? AND (refusal IS NULL OR refusal <> 'budget_exceeded')", [ws, sha(principal.userId), new Date(now() - 3600_000).toISOString()])).n) : 0;
    const results = [];
    const bud = { inRound: 0, total, hour };
    for (const c of calls) {
      const r = await callOne({ ws, conv, identity, requestId, round, bud }, c || {});
      if (r.refusal !== "budget_exceeded") { bud.inRound += 1; bud.total += 1; bud.hour += 1; } // every audited call counts, refused ones included
      results.push(r);
    }
    return results;
  };

  return { runRound, LIMITS: L, _breakers: breakers };
};

module.exports = { createExecutor, LIMITS };
