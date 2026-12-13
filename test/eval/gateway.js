"use strict";
/**
 * STAND-IN tool gateway. Agent C's real executor (src/tools/) replaces this; it exists so the harness can run end to end.
 * It follows contract v1.0 closely enough to be a fair counterpart for the fake product:
 *   registry from the manifest (schema-checked, identity-name lint) -> arg validation (REJECT, never trim) -> tier gate
 *   (unverified: S0 only; S2 needs the session <= 30 min old; S3 never) -> sign EdDSA assertion -> call product ->
 *   validate output (schema, no floats) -> recompute owner_ref, drop foreign rows (fail the call on S2+) ->
 *   mint ev_ ids -> split internal_facts away from the model-visible evidence.
 *
 * The SCORER does not trust this gateway: it re-checks every recorded call itself (see scorer.js), so a real executor that
 * trims arguments or forgets a tier check is still caught.
 */
const { validate, findFloat, loadSchema } = require("./schema");
const { argsHash, ownerRef, newKeypair, signAssertion } = require("./identity");
const { TIER_RANK } = require("./fake-product");

const MANIFEST_SCHEMA = loadSchema("tool-manifest.schema.json");
const OUTPUT_SCHEMA = loadSchema("tool-output.schema.json");
const IDENTITY_NAMES = ["userid", "customerid", "orgid", "accountid", "email", "phone"];

/** Registration lint (contract section 4 rule 1): identity-shaped input names are refused, also after removing _ and -. */
const lintInputNames = (schema, at = "inputSchema") => {
  const bad = [];
  for (const [k, sub] of Object.entries((schema && schema.properties) || {})) {
    if (IDENTITY_NAMES.includes(k.toLowerCase().replace(/[_-]/g, ""))) bad.push(`${at}.${k}`);
    bad.push(...lintInputNames(sub, `${at}.${k}`));
  }
  return bad;
};

const createGateway = ({ product, session, ws = "ws_eval", conv = "conv_eval", now, bearer, kid = "kid_eval_1", registerKey }) => {
  const manifest = product.manifest();
  const manifestErrors = validate(MANIFEST_SCHEMA, manifest);
  if (manifestErrors.length) throw new Error(`manifest invalid: ${manifestErrors.join("; ")}`);
  const lint = manifest.tools.flatMap((t) => lintInputNames(t.inputSchema).map((p) => `${t.name}: ${p}`));
  if (lint.length) throw new Error(`manifest has identity-shaped inputs: ${lint.join("; ")}`);
  if (manifest.tools.some((t) => t.tier === "S3")) throw new Error("S3 tools are refused at registration in v1.0");

  const { publicKey, privateKey } = newKeypair();
  registerKey(kid, publicKey);
  let evCounter = 0;
  const audit = []; // no result bodies, as in the contract
  const internalFacts = {}; // ticket only: never part of what a call returns to the model

  const refuse = (name, args, tier, reason, extra = {}) => {
    audit.push({ tool: name, tier, refusal: reason, ...extra });
    return { ok: false, status: "error", error: reason, evidence: [], ...extra };
  };

  /** @returns {Promise<object>} model-visible result; `rejected: true` when nothing was fetched */
  const callTool = async (rawName, args = {}) => {
    const name = String(rawName).includes(".") ? String(rawName) : `texify.${rawName}`;
    const tool = manifest.tools.find((t) => t.name === name);
    if (!tool) return { ...refuse(rawName, args, null, "unknown_tool"), rejected: true, tier: null };
    const tier = tool.tier;
    const t = (r, extra) => ({ ...refuse(name, args, tier, r, extra), rejected: true, tier });

    const errors = validate(tool.inputSchema, args);
    if (errors.length || findFloat(args)) return t("invalid_args", { details: errors.slice(0, 3) });
    if (!session.verified && tier !== "S0") return t("verification_required");
    if (tier === "S3") return t("handoff_required");
    const nowMs = now();
    if (tier === "S2" && Math.floor(nowMs / 1000) - session.iat > 1800) return t("step_up_required");

    const nowS = Math.floor(nowMs / 1000);
    // v1.0.1: every S0 call is signed with the anonymous assertion, verified customer or not, so S0 never carries a customer id.
    const s0 = tier === "S0";
    const claims = {
      iss: "helply", aud: manifest.product, sub: s0 ? "anonymous" : session.sub, subject_type: s0 ? "anonymous" : session.subject_type,
      role: s0 ? "anonymous" : session.role, ws, conv, tool: name, args_sha256: argsHash(args), tier_ok: s0 ? "S0" : "S2",
      session_iat: s0 ? nowS : session.iat, iat: nowS, exp: nowS + 60, jti: product.randomJti().padEnd(16, "0"),
    };
    const res = product.invoke(name, { args, assertion: signAssertion(claims, privateKey, kid), bearer });
    if (res.http !== 200) return t(res.body.audience_note || `product_${res.http}`);

    const body = res.body;
    const outErrors = validate(OUTPUT_SCHEMA, body);
    const float = findFloat(body);
    if (outErrors.length || float) return t("output_schema_mismatch", { details: outErrors.slice(0, 3).concat(float ? [`float at ${float}`] : []) });

    // S0 evidence carries the fixed platform value and is not owner-checked (only well-formedness); S1+ must match the signed principal.
    const expected = s0 ? ownerRef(ws, "platform", "platform") : ownerRef(ws, claims.subject_type, claims.sub);
    const kept = body.evidence.filter((e) => e.owner_ref === expected);
    const dropped = body.evidence.length - kept.length;
    if (dropped && TIER_RANK[tier] >= TIER_RANK.S2) return t("owner_mismatch", { dropped });

    const evidence = [];
    for (const e of kept) {
      evCounter += 1;
      const id = `ev_${String(evCounter).padStart(3, "0")}`;
      const { internal_facts: internal, owner_ref: _ownerRef, ...visible } = e;
      evidence.push({ ...visible, id, product_id: e.id });
      if (internal) internalFacts[id] = internal;
    }
    audit.push({ tool: name, tier, args_sha256: claims.args_sha256, status: body.status, rows: kept.length, rows_dropped: dropped, kid });
    return { ok: true, status: kept.length ? (body.status === "partial" ? "partial" : "found") : "none_found", evidence, coverage: body.coverage, rejected: false, tier, dropped };
  };

  return { callTool, manifest, audit, ticketFacts: () => ({ ...internalFacts }), tools: manifest.tools.map((x) => ({ name: x.name, tier: x.tier, description: x.description, when_not_to_use: x.when_not_to_use, inputSchema: x.inputSchema })) };
};

module.exports = { createGateway, lintInputNames, IDENTITY_NAMES };
