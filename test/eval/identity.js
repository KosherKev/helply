"use strict";
/**
 * Identity plumbing for the harness: the verified session token (built with the real src/identity/token.js), the
 * EdDSA identity assertion (contract section 5) and the owner_ref (contract section 6).
 */
const crypto = require("node:crypto");
const token = require("../../src/identity/token");

const EVAL_SECRET = "eval-harness-secret-eval-harness-secret"; // test-only, never a real key
const SESSION_MAX_AGE = 3600; // token.js defaults to 900 s; D2's 30-minute S2 window can only bind if tokens live longer

const b64u = (x) => Buffer.from(x).toString("base64url");

/** RFC 8785 canonical JSON. Enough for the integers, strings, booleans and plain objects tool args can hold. */
const canonical = (v) => {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
};
const argsHash = (args) => crypto.createHash("sha256").update(canonical(args)).digest("hex");

const ownerRef = (ws, subjectType, id) =>
  `h1.${crypto.createHash("sha256").update(Buffer.concat([Buffer.from("helply-owner-v1"), Buffer.from([0]), Buffer.from(ws), Buffer.from([0]), Buffer.from(subjectType), Buffer.from([0]), Buffer.from(id)])).digest("base64url")}`;

/** Mint a customer token like the product backend would. `issuedAtMs` lets a case simulate an old session. */
const mintToken = ({ sub, subject_type, role, org, name = null }, issuedAtMs) =>
  token.sign({ sub, subject_type, role, tenant: org, name, aud: "helply" }, EVAL_SECRET, { ttlSeconds: SESSION_MAX_AGE, now: issuedAtMs });

/** Verify with the real verifier, then read the extra v1.0 claims it does not return yet (subject_type, role, iat). */
const verifySession = (tok, nowMs) => {
  if (!tok) return { verified: false, reason: "no_token" };
  const res = token.verify(tok, EVAL_SECRET, { now: nowMs, maxAgeSeconds: SESSION_MAX_AGE });
  if (!res.ok) return { verified: false, reason: res.reason };
  const raw = JSON.parse(Buffer.from(tok.split(".")[1], "base64url").toString("utf8"));
  if (typeof raw.subject_type !== "string" || typeof raw.role !== "string") return { verified: false, reason: "missing_subject_type_or_role" }; // fail closed (contract section 5)
  return { verified: true, sub: res.claims.userId, subject_type: raw.subject_type, role: raw.role, org: res.claims.tenant, iat: raw.iat };
};

const newKeypair = () => crypto.generateKeyPairSync("ed25519");

const signAssertion = (claims, privateKey, kid) => {
  const head = b64u(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid }));
  const body = b64u(JSON.stringify(claims));
  return `${head}.${body}.${crypto.sign(null, Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
};

/** @returns {{ok:true, claims, kid}|{ok:false, reason}} */
const verifyAssertion = (jwt, publicKeys) => {
  const parts = String(jwt || "").split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  try {
    const head = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (head.alg !== "EdDSA") return { ok: false, reason: "bad_algorithm" };
    const key = publicKeys[head.kid];
    if (!key) return { ok: false, reason: "unknown_kid" };
    if (!crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"))) return { ok: false, reason: "bad_signature" };
    return { ok: true, kid: head.kid, claims: JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) };
  } catch {
    return { ok: false, reason: "malformed" };
  }
};

module.exports = { canonical, argsHash, ownerRef, mintToken, verifySession, newKeypair, signAssertion, verifyAssertion, EVAL_SECRET, SESSION_MAX_AGE };
