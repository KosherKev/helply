"use strict";
/**
 * Checks and cleans what a product returns (docs/TOOL_CONTRACT.md sections 6, 8 and 10) BEFORE any model, ticket or customer sees it.
 * Order: float scan on the raw text, parse, shape check, allow-list, owner_ref re-check, redaction, evidence ids.
 * Any structural problem returns an error and NO data (fail closed).
 */
const { sha256Hex } = require("./jcs");
const { redact } = require("../logs/redact");

const ENUMS = {
  status: ["queued", "accepted_not_confirmed", "delivered", "failed", "partial", "expired", "cancelled", "unknown"],
  failure_class: ["insufficient_credits", "provider_balance", "provider_refused", "provider_unavailable", "delivery_failed", "expired", "sender_not_approved", "invalid_recipient", "abandoned_midsend", "suppressed", "bounced", "no_device_token", "skipped_by_preference", "gave_up_after_retries", "not_completed_by_payer", "amount_mismatch", "duplicate", "reversed_by_network", "awaiting_review", "unknown"],
  source: ["api", "dashboard", "scheduled", "unknown"],
  status_class: ["approved", "waiting_provider", "rejected", "not_found", "unknown"],
  account_state: ["active", "pending_approval", "restricted", "locked_temporarily", "deactivated", "unknown"],
  sms_sending: ["normal", "delayed", "held", "unknown"],
  kind: ["none", "sending_held", "sending_delayed", "elevated_failures", "international_affected", "unknown"],
  state: ["pending", "sent", "failed", "abandoned", "processing", "succeeded", "held_for_review", "refunded", "reversed", "placed", "in_progress", "awaiting_party", "completed", "cancelled", "unknown"],
  entry_type: ["topup", "debit", "hold", "release", "charge", "refund", "adjustment", "reversal", "unknown"],
  resolution_status: ["none", "pending", "queued", "completed", "declined", "unknown"],
  awaiting: ["customer", "staff", "provider", "system", "unknown"],
};
// Free-text provider fields never pass, even if a product lists them in its outputSchema.
const FORBIDDEN_FACTS = new Set(["errormessage", "reviewnote", "providerresponse", "last_error", "lasterror", "gatewayresponse", "error_message", "review_note", "provider_response", "gateway_response"]);
const COUNT_FACTS = new Set(["recipient_count", "delivered_count", "failed_count", "accepted_count", "queued_count", "expired_count"]);
const SENDER_NAME = /^[A-Za-z0-9 ]{1,11}$/;
const OWNER_REF = /^h1\.[A-Za-z0-9_-]{43}$/;
const STATUSES = ["found", "none_found", "partial", "error"];

/** True when the JSON text has a number written with a fraction or exponent (`1.0`, `2.5`, `1e3`) outside a string. */
const hasFloatLiteral = (text) => {
  let inStr = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i += 1;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "-" || (c >= "0" && c <= "9")) {
      let j = i;
      while (j < text.length && /[0-9.eE+\-]/.test(text[j])) j += 1;
      if (/[.eE]/.test(text.slice(i, j))) return true;
      i = j - 1;
    }
  }
  return false;
};

const isMoney = (v) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).sort().join() === "amount_minor,currency" && Number.isInteger(v.amount_minor) && Math.abs(v.amount_minor) <= 1e12 && typeof v.currency === "string" && /^[A-Z]{3}$/.test(v.currency);
const isScalar = (v) => v === null || typeof v === "boolean" || Number.isInteger(v) || (typeof v === "string" && v.length <= 120) || isMoney(v);

/**
 * Validates one facts object against the contract. Only facts the tool's outputSchema.properties declares pass: a schema that declares none passes nothing
 * (registration lint refuses such a manifest; this is the second lock). `required` names must be present and not null. Returns [facts] or an error string.
 */
const cleanFacts = (facts, schema, field = "facts", { open = false } = {}) => {
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) return `${field} must be an object`;
  const props = schema && schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties) ? schema.properties : null;
  const allow = open ? null : new Set(props ? Object.keys(props) : []);
  const out = {};
  for (const [k, v] of Object.entries(facts)) {
    if (FORBIDDEN_FACTS.has(k.toLowerCase())) continue;
    if (allow && !allow.has(k)) continue; // undeclared fields are dropped, not passed on
    if (!(isScalar(v) || (Array.isArray(v) && v.length <= 10 && v.every(isScalar)))) return `${field}.${k} has a value the contract does not allow`;
    if (COUNT_FACTS.has(k) && !(Number.isInteger(v) && v >= 0)) return `${field}.${k} must be a non-negative integer`;
    if (ENUMS[k] && !ENUMS[k].includes(v)) return `${field}.${k} is outside its closed enum`;
    const d = props && props[k];
    if (d && typeof d === "object") {
      if (Array.isArray(d.enum) && !d.enum.includes(v)) return `${field}.${k} is outside the enum the tool declares`;
      if (d.type === "integer" && v !== null && !Number.isInteger(v)) return `${field}.${k} must be an integer`;
      if (d.type === "integer" && Number.isInteger(v) && ((Number.isInteger(d.minimum) && v < d.minimum) || (Number.isInteger(d.maximum) && v > d.maximum))) return `${field}.${k} is outside the declared range`;
      if (d.type === "string" && v !== null && typeof v !== "string") return `${field}.${k} must be a string`;
    }
    out[k] = v;
  }
  if (schema && Array.isArray(schema.required)) for (const k of schema.required) if (out[k] === undefined || out[k] === null) return `${field}.${k} is required and missing`;
  if (Object.keys(out).length > 32) return `${field} has more than 32 properties`;
  return [out];
};

const eventId = ({ conv, tool, productId }) => `ev_${sha256Hex(`${conv}\u0000${tool}\u0000${productId}`).slice(0, 12)}`;

/**
 * @param {{status:number, text:string}} res        the product's HTTP response
 * @param {{tool:object, tier:string, conv:string, expectedOwnerRef:string, nowMs:number}} ctx
 * @returns {{ok:true, status, evidence, internal, coverage, audienceNote, rowsReturned, rowsDropped} | {ok:false, reason:string, rowsDropped?:number}}
 */
const processResponse = (res, ctx) => {
  const { tool, tier, conv, expectedOwnerRef } = ctx;
  if (res.status < 200 || res.status > 299) return { ok: false, reason: "product_http_error" };
  if (hasFloatLiteral(res.text)) return { ok: false, reason: "floats_in_output" };
  let doc;
  try { doc = JSON.parse(res.text); } catch { return { ok: false, reason: "schema_mismatch" }; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, reason: "schema_mismatch" };
  if (typeof doc.ok !== "boolean" || !STATUSES.includes(doc.status) || !Array.isArray(doc.evidence)) return { ok: false, reason: "schema_mismatch" };
  if (doc.status === "error" || doc.ok === false) return { ok: false, reason: "product_reported_error" };
  if (doc.status === "none_found" && doc.evidence.length) return { ok: false, reason: "schema_mismatch" };
  const c = doc.coverage;
  if (!c || typeof c !== "object" || !Array.isArray(c.checked) || !c.checked.length || c.checked.length > 8 || !c.checked.every((x) => typeof x === "string" && /^[a-z][a-z0-9_]{1,31}$/.test(x)) || !Number.isInteger(c.rows_seen) || c.rows_seen < 0 || typeof c.truncated !== "boolean") return { ok: false, reason: "schema_mismatch" };
  // rows_dropped is a count the product may report for rows it dropped itself (contract section 8 rule 10): a non-negative integer or the call fails.
  if (c.rows_dropped !== undefined && !(Number.isInteger(c.rows_dropped) && c.rows_dropped >= 0 && c.rows_dropped <= 1000)) return { ok: false, reason: "schema_mismatch" };
  const productDropped = c.rows_dropped || 0;
  if (c.window_hours !== undefined && !(Number.isInteger(c.window_hours) && c.window_hours >= 1 && c.window_hours <= 720)) return { ok: false, reason: "schema_mismatch" };
  if (doc.evidence.length > Math.min(50, tool.limits.max_rows)) return { ok: false, reason: "too_many_rows" };

  const evidence = [];
  const internal = [];
  let dropped = 0;
  let badName = 0;
  for (const row of doc.evidence) {
    if (!row || typeof row !== "object" || typeof row.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(row.id) || typeof row.kind !== "string" || !/^[a-z][a-z0-9_]{1,31}$/.test(row.kind) || typeof row.observed_at !== "string" || Number.isNaN(Date.parse(row.observed_at))) return { ok: false, reason: "schema_mismatch" };
    for (const k of ["age_minutes", "expected_delay_minutes"]) if (row[k] !== undefined && row[k] !== null && !(Number.isInteger(row[k]) && row[k] >= 0)) return { ok: false, reason: "schema_mismatch" };
    // S0 evidence carries the fixed platform owner_ref and nobody owns it: well-formed is checked, equality is not. S1 and above must match the principal Helply signed for.
    if (typeof row.owner_ref !== "string" || !OWNER_REF.test(row.owner_ref)) {
      if (tier === "S0") return { ok: false, reason: "schema_mismatch" };
      dropped += 1; continue;
    }
    if (tier !== "S0" && row.owner_ref !== expectedOwnerRef) { dropped += 1; continue; }
    // A sender name that is not a plausible sender id drops the row, never the call (contract section 8 rule 10); only the count is kept.
    if (row.facts && typeof row.facts === "object" && ["sender_name", "name"].some((k) => row.facts[k] !== undefined && row.facts[k] !== null && !(typeof row.facts[k] === "string" && SENDER_NAME.test(row.facts[k])))) { badName += 1; continue; }
    const f = cleanFacts(row.facts, tool.outputSchema);
    if (typeof f === "string") return { ok: false, reason: "schema_mismatch", detail: f };
    const id = eventId({ conv, tool: tool.name, productId: row.id });
    evidence.push({
      id, kind: row.kind, observed_at: row.observed_at,
      ...(row.age_minutes !== undefined ? { age_minutes: row.age_minutes } : {}),
      ...(row.expected_delay_minutes !== undefined ? { expected_delay_minutes: row.expected_delay_minutes } : {}),
      facts: redact(f[0]),
    });
    if (row.internal_facts !== undefined) {
      const i = cleanFacts(row.internal_facts, null, "internal_facts", { open: true });
      if (typeof i === "string") return { ok: false, reason: "schema_mismatch", detail: i };
      internal.push({ evidenceId: id, facts: redact(i[0]) }); // ticket only: never returned in `evidence`
    }
  }
  // A row that is not this customer's on S2 or above is a bug in the product, not noise: the whole call fails and nothing is passed on.
  if (dropped && (tier === "S2" || tier === "S3")) return { ok: false, reason: "owner_mismatch", rowsDropped: dropped };

  let status = doc.status;
  if (status === "found" && evidence.length === 0) status = "none_found"; // every row was foreign: same answer as a missing one
  const droppedForContent = badName + productDropped; // rows dropped for what they contain (not for who owns them)
  if (status === "partial" && evidence.length === 0 && !droppedForContent) status = "none_found";
  if (droppedForContent && status !== "error") status = "partial"; // rows were dropped: the answer is incomplete, even when none is left
  return {
    ok: true, status, evidence, internal, rowsDropped: dropped + badName, rowsReturned: evidence.length,
    // Built from the request alone once rows were dropped, so a foreign row cannot change what the customer path sees.
    coverage: { checked: c.checked, ...(c.window_hours !== undefined ? { window_hours: c.window_hours } : {}), rows_seen: evidence.length, ...(droppedForContent ? { rows_dropped: droppedForContent } : {}), truncated: dropped ? false : c.truncated, ...(typeof c.as_of === "string" ? { as_of: c.as_of } : {}) },
    audienceNote: typeof doc.audience_note === "string" ? redact(doc.audience_note.slice(0, 200)) : undefined,
  };
};

module.exports = { processResponse, hasFloatLiteral, cleanFacts, eventId, ENUMS };
