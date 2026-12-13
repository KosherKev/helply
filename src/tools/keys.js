"use strict";
/**
 * Per-workspace EdDSA (Ed25519) signing keys and the identity assertion (docs/TOOL_CONTRACT.md section 5).
 * Helply holds the private key (encrypted with the vault). The public key is what the product registers under its `kid`.
 * Rotation: rotate() creates a PENDING key; activate() (after the product confirmed it) makes it active and the previous
 * active key retires within RETIRE_MS; prune() drops expired ones; revoke() removes a key at once (calls then fail closed).
 */
const crypto = require("node:crypto");
const { newId } = require("../security/crypto");
const { argsSha256 } = require("./jcs");

const RETIRE_MS = 24 * 3600 * 1000;
const MAX_ASSERTION_SECONDS = 60;
const b64u = (x) => Buffer.from(x).toString("base64url");

const createKeyring = ({ driver, vault, now = () => Date.now() }) => {
  const iso = () => new Date(now()).toISOString();

  const list = (ws) => driver.all("SELECT kid, public_key_pem, status, created_at, retire_at FROM tool_keys WHERE workspace_id = ? ORDER BY created_at, kid", [ws]);

  const rotate = async (ws) => {
    const rows = await list(ws);
    const kid = `k${rows.reduce((m, r) => Math.max(m, Number(String(r.kid).slice(1)) || 0), 0) + 1}`;
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const pub = publicKey.export({ type: "spki", format: "pem" });
    await driver.run("DELETE FROM tool_keys WHERE workspace_id = ? AND status = 'pending'", [ws]); // one pending key at a time
    await driver.run("INSERT INTO tool_keys (workspace_id, kid, public_key_pem, private_key_enc, status, created_at) VALUES (?,?,?,?,?,?)", [ws, kid, pub, vault.encrypt(privateKey.export({ type: "pkcs8", format: "pem" })), "pending", iso()]);
    return { kid, publicKeyPem: pub };
  };

  /** Makes a pending key the signing key. The previous active key keeps verifying for at most 24 hours. */
  const activate = async (ws, kid) => {
    const k = await driver.get("SELECT status FROM tool_keys WHERE workspace_id = ? AND kid = ?", [ws, kid]);
    if (!k || k.status !== "pending") return false;
    await driver.run("UPDATE tool_keys SET status = 'retiring', retire_at = ? WHERE workspace_id = ? AND status = 'active'", [new Date(now() + RETIRE_MS).toISOString(), ws]);
    await driver.run("UPDATE tool_keys SET status = 'active' WHERE workspace_id = ? AND kid = ?", [ws, kid]);
    return true;
  };

  const revoke = async (ws, kid) => (await driver.run("DELETE FROM tool_keys WHERE workspace_id = ? AND kid = ?", [ws, kid])).changes === 1;
  const prune = async (ws) => (await driver.run("DELETE FROM tool_keys WHERE workspace_id = ? AND status = 'retiring' AND retire_at <= ?", [ws, iso()])).changes;

  /** The key assertions are signed with, or null (fail closed: no key means no tool call). */
  const signingKey = async (ws) => {
    const r = await driver.get("SELECT kid, private_key_enc FROM tool_keys WHERE workspace_id = ? AND status = 'active'", [ws]);
    return r ? { kid: r.kid, privateKey: crypto.createPrivateKey(vault.decrypt(r.private_key_enc)) } : null;
  };

  /**
   * @param key {{kid, privateKey}}
   * @param c   {product, sub, subjectType, role, ws, conv, tool, args, tierOk, sessionIat}
   * @returns {{jwt:string, claims:object, jti:string}}
   */
  const signAssertion = (key, c) => {
    const iat = Math.floor(now() / 1000);
    const claims = {
      iss: "helply", aud: c.product, sub: c.sub, subject_type: c.subjectType, role: c.role, ws: c.ws, conv: c.conv, tool: c.tool,
      args_sha256: argsSha256(c.args), tier_ok: c.tierOk, session_iat: c.sessionIat, iat, exp: iat + (c.ttlSeconds || 30), jti: newId("jti") + crypto.randomBytes(8).toString("hex"),
    };
    if (claims.exp - claims.iat > MAX_ASSERTION_SECONDS) throw new Error("assertion lifetime above 60 seconds");
    const head = b64u(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: key.kid }));
    const body = b64u(JSON.stringify(claims));
    const sig = crypto.sign(null, Buffer.from(`${head}.${body}`), key.privateKey).toString("base64url");
    return { jwt: `${head}.${body}.${sig}`, claims, jti: claims.jti };
  };

  return { rotate, activate, revoke, prune, list, signingKey, signAssertion };
};

/** Product-side check, used by tests and by the in-test fake product. Real products use @bevingh/helply-tools. */
const verifyAssertion = (jwt, publicKeyPem) => {
  const [h, b, s] = String(jwt).split(".");
  if (!h || !b || !s) return null;
  const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
  if (header.alg !== "EdDSA") return null;
  const ok = crypto.verify(null, Buffer.from(`${h}.${b}`), crypto.createPublicKey(publicKeyPem), Buffer.from(s, "base64url"));
  return ok ? { header, claims: JSON.parse(Buffer.from(b, "base64url").toString("utf8")) } : null;
};

/** owner_ref = "h1." + base64url(SHA-256("helply-owner-v1" 0x00 ws 0x00 subject_type 0x00 id)). Every part must be a non-empty string without NUL (contract section 6). */
const ownerRef = ({ ws, subjectType, id }) => {
  const parts = [ws, subjectType, id];
  for (const v of parts) if (typeof v !== "string" || v === "" || v.includes("\u0000")) throw new Error("owner_ref parts must be non-empty strings without NUL");
  const buf = Buffer.concat([Buffer.from("helply-owner-v1"), ...parts.flatMap((v) => [Buffer.from([0]), Buffer.from(v, "utf8")])]);
  return `h1.${crypto.createHash("sha256").update(buf).digest("base64url")}`;
};

module.exports = { createKeyring, verifyAssertion, ownerRef, RETIRE_MS };
