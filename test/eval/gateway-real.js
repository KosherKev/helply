"use strict";
/**
 * The real tool executor (src/tools/, agent C) behind the same seam as `gateway.js`, so every case, answerer and score
 * runs unchanged against it. The fake Texify product stays the adapter: executor `fetchImpl` is wired to `product.invoke`.
 *
 * What is real: registry (manifest fetch, lint, pinning, admin approval), keyring (Ed25519, kid), tier gate, argument
 * validation, assertion signing, response checking, owner_ref re-check, redaction, evidence ids, audit rows.
 * What is not: HTTP (in-process fetch), the customer token (minted and verified with src/identity/token.js, as in prod).
 *
 * One deliberate difference: the executor budgets calls per planner ROUND (3 rounds, 3 per round, 8 per conversation) and
 * the answerer interface is one call at a time, so the harness raises `rounds` to the per-conversation cap. Per-conversation
 * (8) and per-hour limits stay at the executor's defaults.
 */
const { createStore } = require("../../src/store/store");
const { createVault } = require("../../src/security/crypto");
const { createTools } = require("../../src/tools");
const token = require("../../src/identity/token");
const { EVAL_SECRET, SESSION_MAX_AGE } = require("./identity");

const REFUSAL_TEXT = { tool_not_available: "unknown_tool", invalid_arguments: "invalid_args", step_up_required: "step_up_required", handoff_required: "handoff_required" };

const createRealGateway = async ({ product, tokenString, session, ws = "ws_default", conv = "conv_eval", now, productBase = "https://texify.eval.test", limits = {} }) => {
  const store = createStore();
  await store.ready;
  const vault = createVault("eval-vault-key");
  const traffic = []; // every request the executor sent the product: [{method, path, status}]

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const bearer = String(h.authorization || "").replace(/^Bearer\s+/i, "");
    let out;
    if (init.method === "GET" && u.pathname === "/helply/v1/tools") out = { http: 200, body: product.manifest() };
    else {
      const name = decodeURIComponent(u.pathname.split("/").pop());
      let args = {};
      try { args = JSON.parse(init.body || "{}").args || {}; } catch { /* leave empty */ }
      out = product.invoke(name, { args, assertion: h["x-helply-assertion"], bearer });
    }
    traffic.push({ method: init.method, path: u.pathname, status: out.http });
    const text = out.raw !== undefined ? String(out.raw) : JSON.stringify(out.body);
    return { status: out.http, text: async () => text };
  };

  const tools = createTools({ driver: store.driver, vault, fetchImpl, now, limits: { rounds: 50, ...limits }, onAlert: async () => {} });
  const k = await tools.keyring.rotate(ws);
  await tools.keyring.activate(ws, k.kid);
  product.registerKey(k.kid, k.publicKeyPem);
  await tools.registry.connectProduct(ws, { product: "texify", baseUrl: productBase, credential: product.serviceCredential });
  for (const t of await tools.registry.list(ws)) await tools.registry.setEnabled(ws, t.name, { enabled: true, approveHash: t.manifestHash });
  const listed = await tools.registry.list(ws);

  // The identity exactly as the agent holds it: the output of the real token verifier.
  const identity = tokenString ? token.verify(tokenString, EVAL_SECRET, { now: now(), maxAgeSeconds: SESSION_MAX_AGE }) : null;
  const manifest = product.manifest();
  const tierOf = (name) => (listed.find((t) => t.name === name) || {}).tier || null;
  const ticket = {}; // evidence id -> internal facts (ticket only)
  const auditRows = [];
  const results = []; // raw executor results, for the findings report

  const callTool = async (rawName, args = {}) => {
    const name = String(rawName).includes(".") ? String(rawName) : `texify.${rawName}`;
    const [r] = await tools.executor.runRound({ workspaceId: ws, conversationId: conv, identity, calls: [{ tool: name, args }] });
    results.push(r);
    const tier = tierOf(name);
    const okStatus = r.status === "found" || r.status === "none_found" || r.status === "partial";
    for (const i of r.internal || []) ticket[i.evidenceId] = i.facts;
    if (!okStatus) {
      const reason = r.status === "refused" ? (REFUSAL_TEXT[r.refusal] || r.refusal) : (r.refusal || "error");
      auditRows.push({ tool: name, tier, refusal: r.refusal });
      return { ok: false, status: "error", error: reason, executor_status: r.status, executor_refusal: r.refusal, evidence: [], rejected: true, tier, ...(r.detail ? { details: r.detail } : {}) };
    }
    auditRows.push({ tool: name, tier, status: r.status, rows: r.evidence.length });
    return { ok: true, status: r.status, evidence: r.evidence, coverage: r.coverage, rejected: false, tier, dropped: 0 };
  };

  return {
    callTool, manifest, audit: auditRows, ticketFacts: () => ({ ...ticket }), traffic, results,
    audited: () => store.driver.all("SELECT * FROM tool_audit WHERE workspace_id = ? ORDER BY seq", [ws]),
    tools: manifest.tools.map((x) => ({ name: x.name, tier: tierOf(x.name) || x.tier, description: x.description, when_not_to_use: x.when_not_to_use, inputSchema: x.inputSchema })),
    close: () => store.close(),
  };
};

module.exports = { createRealGateway };
