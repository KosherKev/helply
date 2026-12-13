"use strict";
/**
 * Registration-time lint of a product's manifest (docs/TOOL_CONTRACT.md sections 3, 4 and 7).
 * Anything it cannot prove safe is rejected: the executor will only ever run tools that passed it.
 */
const { canonicalize, sha256Hex } = require("./jcs");
const { SUPPORTED } = require("./validate");

// Property names that look like an identity. The model must never supply one: identity comes from the verified token.
const IDENTITY_NAMES = ["userid", "customerid", "orgid", "accountid", "email", "phone"];
const FAMILIES = ["messages_sent", "account_standing", "platform_status", "scheduled_jobs", "payments_and_refunds", "wallet_and_balance", "orders_workflow", "webhooks"];
const TIERS = ["S0", "S1", "S2", "S3"];
const TIER_RANK = { S0: 0, S1: 1, S2: 2, S3: 3 };

/** Lower case, `_` and `-` removed. */
const normaliseName = (n) => String(n).toLowerCase().replace(/[_-]/g, "");
/** True when the property name is, or contains, an identity word (stricter than equality: `customer_email` is caught too). */
const isIdentityShaped = (name) => IDENTITY_NAMES.some((w) => normaliseName(name).includes(w));

const walk = (schema, at, errors, top = false) => {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return errors.push(`${at}: must be a schema object`);
  for (const k of Object.keys(schema)) if (!SUPPORTED.has(k)) errors.push(`${at}: keyword "${k}" is not allowed`);
  if (schema.type === "object") {
    if (schema.additionalProperties !== false) errors.push(`${at}: additionalProperties must be false`);
    const props = schema.properties || {};
    if (Object.keys(props).length > 8) errors.push(`${at}: more than 8 properties`);
    for (const [name, sub] of Object.entries(props)) {
      if (isIdentityShaped(name)) errors.push(`${at}.${name}: identity-shaped input name`);
      walk(sub, `${at}.${name}`, errors);
    }
    for (const r of schema.required || []) {
      if (isIdentityShaped(r)) errors.push(`${at}: required name "${r}" is identity-shaped`);
      if (!(r in props)) errors.push(`${at}: required "${r}" is not a property`);
    }
  } else if (top) {
    errors.push(`${at}: the input schema must be an object`);
  } else if (schema.type === "string") {
    if (!Number.isInteger(schema.maxLength)) errors.push(`${at}: string needs maxLength`);
    if (!schema.pattern && !schema.enum) errors.push(`${at}: string needs a pattern or an enum (free text is not allowed)`);
    if (schema.pattern) { try { new RegExp(schema.pattern, "u"); } catch { errors.push(`${at}: invalid pattern`); } }
  } else if (schema.type === "integer") {
    if (!Number.isInteger(schema.minimum) || !Number.isInteger(schema.maximum)) errors.push(`${at}: integer needs minimum and maximum`);
  } else if (schema.type === "boolean") {
    /* fine */
  } else if (schema.type === "array") {
    if (!Number.isInteger(schema.maxItems)) errors.push(`${at}: array needs maxItems`);
    if (!schema.items) errors.push(`${at}: array needs items`);
    else walk(schema.items, `${at}[]`, errors);
  } else {
    errors.push(`${at}: type "${schema.type}" is not allowed (floats and free-form values are refused)`);
  }
};

const lintTool = (tool, product) => {
  const errors = [];
  const at = `tool ${tool && tool.name}`;
  if (!tool || typeof tool !== "object") return ["tool must be an object"];
  if (typeof tool.name !== "string" || !/^[a-z][a-z0-9_-]{1,31}\.[a-z][a-z0-9_]{1,63}$/.test(tool.name)) errors.push(`${at}: bad name`);
  else if (!tool.name.startsWith(`${product}.`)) errors.push(`${at}: name must start with "${product}."`);
  if (!FAMILIES.includes(tool.family)) errors.push(`${at}: unknown family`);
  if (typeof tool.description !== "string" || tool.description.length < 20 || tool.description.length > 1000) errors.push(`${at}: description must be 20 to 1000 characters`);
  if (typeof tool.when_not_to_use !== "string" || tool.when_not_to_use.length > 500) errors.push(`${at}: when_not_to_use is required (max 500)`);
  if (tool.tier === "S3") errors.push(`${at}: S3 tools are refused at registration (S3 is always a human handoff)`);
  else if (!TIERS.includes(tool.tier)) errors.push(`${at}: tier must be S0, S1 or S2`);
  if (!Array.isArray(tool.tags) || tool.tags.length > 8 || tool.tags.some((t) => typeof t !== "string" || !/^[a-z][a-z0-9_-]{1,23}$/.test(t))) errors.push(`${at}: bad tags`);
  walk(tool.inputSchema, `${at}.inputSchema`, errors, true);
  if (!tool.outputSchema || typeof tool.outputSchema !== "object" || Array.isArray(tool.outputSchema)) errors.push(`${at}: outputSchema is required`);
  else if (!tool.outputSchema.properties || typeof tool.outputSchema.properties !== "object" || Array.isArray(tool.outputSchema.properties) || !Object.keys(tool.outputSchema.properties).length || Object.values(tool.outputSchema.properties).some((v) => !v || typeof v !== "object" || Array.isArray(v))) errors.push(`${at}: outputSchema.properties must list every fact the tool may return (an open schema would pass undeclared fields)`);
  else if (tool.outputSchema.required !== undefined && (!Array.isArray(tool.outputSchema.required) || tool.outputSchema.required.some((k) => typeof k !== "string" || !(k in tool.outputSchema.properties)))) errors.push(`${at}: outputSchema.required must name declared properties`);
  const l = tool.limits;
  if (!l || !Number.isInteger(l.max_rows) || l.max_rows < 1 || l.max_rows > 50) errors.push(`${at}: limits.max_rows must be 1 to 50`);
  if (!l || !Number.isInteger(l.timeout_ms) || l.timeout_ms < 100 || l.timeout_ms > 10000) errors.push(`${at}: limits.timeout_ms must be 100 to 10000`);
  if (l && l.max_window_hours !== undefined && (!Number.isInteger(l.max_window_hours) || l.max_window_hours < 1 || l.max_window_hours > 720)) errors.push(`${at}: limits.max_window_hours must be 1 to 720`);
  return errors;
};

/** @returns {{ok:true, product:string, tools:Array<{tool:object, hash:string}>} | {ok:false, errors:string[]}} */
const lintManifest = (manifest) => {
  if (!manifest || typeof manifest !== "object") return { ok: false, errors: ["manifest must be an object"] };
  const errors = [];
  if (typeof manifest.product !== "string" || !/^[a-z][a-z0-9_-]{1,31}$/.test(manifest.product)) errors.push("bad product id");
  if (manifest.contract_version !== "1.0") errors.push('contract_version must be "1.0"');
  if (!Array.isArray(manifest.tools) || manifest.tools.length > 64) errors.push("tools must be an array of at most 64");
  if (errors.length) return { ok: false, errors };
  const seen = new Set();
  for (const t of manifest.tools) {
    errors.push(...lintTool(t, manifest.product));
    if (t && seen.has(t.name)) errors.push(`duplicate tool ${t.name}`);
    if (t) seen.add(t.name);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, product: manifest.product, tools: manifest.tools.map((tool) => ({ tool, hash: sha256Hex(canonicalize(tool)) })) };
};

module.exports = { lintManifest, lintTool, isIdentityShaped, normaliseName, IDENTITY_NAMES, FAMILIES, TIERS, TIER_RANK };
