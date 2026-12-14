"use strict";
/**
 * A minimal in-process fake product for src/tools tests ONLY (the full Texify fake lives in test/eval/, built by another agent).
 * It behaves like @bevingh/helply-tools on the product side: it checks the assertion (EdDSA signature by kid, iss, aud, exp, single-use jti,
 * tool, args_sha256, tier) and then hands the claims and args to a handler that returns the response document. `fetchImpl` is passed to Helply.
 */
const { verifyAssertion, ownerRef } = require("../src/tools");
const { argsSha256 } = require("../src/tools/jcs");
const { validateArgs } = require("../src/tools/validate");

// Every fact the tests below may return. A product MUST list its facts: an open outputSchema is refused at registration.
const OUT = Object.fromEntries(["status", "failure_class", "source", "resolution_status", "recipient_count", "delivered_count", "failed_count", "accepted_count", "queued_count", "expired_count", "account_state", "sms_balance", "sms_sending", "kind", "state", "since", "balance", "status_class", "nested", "sender_name", "api_token"].map((k) => [k, {}]));
const tool = (name, tier, props = {}, extra = {}) => ({
  name, family: "messages_sent", tier, tags: ["sms"],
  description: `Test tool ${name}: recent sends for the signed-in customer, with a failure class per message.`,
  when_not_to_use: "Payments or suspension.",
  inputSchema: { type: "object", additionalProperties: false, properties: props },
  outputSchema: { type: "object", properties: OUT },
  limits: { max_rows: 10, max_window_hours: 72, timeout_ms: 500 },
  ...extra,
});
const WINDOW = { window_hours: { type: "integer", minimum: 1, maximum: 72 } };
const LAST4 = { recipient_last4: { type: "string", maxLength: 4, pattern: "^[0-9]{4}$" } };
const manifest = (tools, product = "texify") => ({ product, contract_version: "1.0", package: { name: "@bevingh/helply-tools", version: "0.1.0" }, tools });
const defaultTools = () => [
  tool("texify.get_recent_sends", "S1", { ...WINDOW, ...LAST4 }),
  tool("texify.get_account_standing", "S2"),
  tool("texify.get_platform_status", "S0", {}, { family: "platform_status" }),
];

const coverage = (rows = 0) => ({ checked: ["sms_messages"], window_hours: 24, rows_seen: rows, truncated: false });
const row = (id, owner, facts = { status: "failed", failure_class: "provider_balance", recipient_count: 3 }) => ({ id, kind: "sms_message", observed_at: "2026-12-13T06:40:11Z", age_minutes: 95, owner_ref: owner, facts });
const found = (rows) => ({ ok: true, status: "found", evidence: rows, coverage: coverage(rows.length) });

const createFakeProduct = ({ product = "texify", tools = defaultTools(), credential = "svc-secret", now = () => Date.now() } = {}) => {
  const keys = new Map(); // kid -> public key pem
  const seenJti = new Set();
  const calls = []; // every POST that reached the product
  const state = { manifest: manifest(tools, product), handler: null, failNext: 0, hang: 0, netdown: false, raw: null, status: 200 };
  const reject = (code) => ({ status: 401, text: async () => JSON.stringify({ ok: false, error: code }) });

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (state.netdown) throw new Error("ECONNREFUSED 10.0.0.5:443 secret-host");
    if (init.headers.Authorization !== `Bearer ${credential}`) return reject("bad_credential");
    if (init.method === "GET" && u.pathname === "/helply/v1/tools") return { status: 200, text: async () => JSON.stringify(state.manifest) };
    const name = decodeURIComponent(u.pathname.split("/").pop());
    const args = JSON.parse(init.body).args;
    const a = (() => { try { const jwt = init.headers["X-Helply-Assertion"]; const kid = JSON.parse(Buffer.from(jwt.split(".")[0], "base64url")).kid; return keys.has(kid) ? verifyAssertion(jwt, keys.get(kid)) : null; } catch { return null; } })();
    if (!a) return reject("bad_assertion");
    const c = a.claims;
    const nowS = Math.floor(now() / 1000);
    const t = state.manifest.tools.find((x) => x.name === name);
    const rank = { S0: 0, S1: 1, S2: 2, S3: 3 };
    if (c.iss !== "helply" || c.aud !== product || c.exp <= nowS || c.exp - c.iat > 60 || c.tool !== name || c.args_sha256 !== argsSha256(args) || !t || rank[t.tier] > rank[c.tier_ok]) return reject("bad_claims");
    // an S0 tool accepts only the anonymous form (contract section 5), and the anonymous form is refused for anything above S0
    const anon = c.sub === "anonymous" && c.subject_type === "anonymous" && c.role === "anonymous";
    if ((t.tier === "S0") !== anon && (t.tier === "S0" || c.subject_type === "anonymous" || c.sub === "anonymous" || c.role === "anonymous")) return reject("anonymous_form_mismatch");
    // contract section 5: argument validation (400) comes before the jti is consumed, so a malformed request does not burn a valid assertion
    if (validateArgs(t.inputSchema, args).length) return { status: 400, text: async () => JSON.stringify({ ok: false, error: "invalid_arguments" }) };
    if (seenJti.has(c.jti)) return reject("replayed_jti");
    seenJti.add(c.jti);
    calls.push({ name, args, claims: c, kid: a.header.kid });
    if (state.hang > 0) { state.hang -= 1; throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }
    if (state.failNext > 0) { state.failNext -= 1; return { status: 500, text: async () => "boom" }; }
    if (state.raw !== null) return { status: state.status, text: async () => state.raw };
    const doc = state.handler ? state.handler(c, args) : found([]);
    return { status: state.status, text: async () => JSON.stringify(doc) };
  };
  return { fetchImpl, keys, calls, state, credential, seenJti, ownerFor: (c) => ownerRef({ ws: c.ws, subjectType: c.subject_type, id: c.sub }) };
};

module.exports = { OUT, createFakeProduct, tool, manifest, defaultTools, row, found, coverage, WINDOW, LAST4 };
