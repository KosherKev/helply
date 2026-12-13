"use strict";
/**
 * Per-workspace tool registry (docs/TOOL_CONTRACT.md section 3). Default off. Every query carries the workspace id.
 * A tool runs only while it is enabled AND its current manifest hash equals the hash an admin approved (manifest pinning):
 * a product that changes a tool silently gets it parked as `needs_reapproval` until an admin approves the new hash.
 */
const { HttpError } = require("../errors");
const { lintManifest, TIER_RANK } = require("./lint");

const MAX_MANIFEST_BYTES = 512 * 1024;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const maxTier = (a, b) => (b && TIER_RANK[b] > TIER_RANK[a] ? b : a);

const createRegistry = ({ driver, vault, fetchImpl = fetch, now = () => Date.now(), checkUrl = async (u) => new URL(u) }) => {
  const iso = () => new Date(now()).toISOString();

  const productRow = (ws, product) => driver.get("SELECT product, base_url, credential_enc, created_at FROM tool_products WHERE workspace_id = ? AND product = ?", [ws, product]);

  const fetchManifest = async (row) => {
    let res;
    try {
      res = await fetchImpl(`${row.base_url}/helply/v1/tools`, { method: "GET", redirect: "error", headers: { Authorization: `Bearer ${vault.decrypt(row.credential_enc)}`, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    } catch { throw new HttpError(502, "product_unreachable", "The product's tool manifest could not be fetched"); }
    if (res.status < 200 || res.status > 299) throw new HttpError(502, "product_error", `The product answered ${res.status} for its manifest`);
    const text = await res.text();
    if (text.length > MAX_MANIFEST_BYTES) throw new HttpError(502, "manifest_too_large", "The manifest is too large");
    const doc = parse(text);
    if (!doc) throw new HttpError(502, "bad_manifest", "The manifest is not JSON");
    return doc;
  };

  const view = (r) => {
    const tool = parse(r.manifest_json) || {};
    const state = !r.enabled ? "disabled" : r.approved_hash === r.manifest_hash ? "enabled" : "needs_reapproval";
    return {
      name: r.name, product: r.product, family: tool.family, description: tool.description, when_not_to_use: tool.when_not_to_use,
      tier: maxTier(r.tier, r.tier_floor), declaredTier: r.tier, tierFloor: r.tier_floor || null, tags: tool.tags || [], inputSchema: tool.inputSchema, limits: tool.limits,
      state, manifestHash: r.manifest_hash, approvedHash: r.approved_hash || null, changed: Boolean(r.approved_hash) && r.approved_hash !== r.manifest_hash,
    };
  };

  /** Fetches the product's manifest, lints it, and stores what passed. A manifest with any lint error stores NOTHING. */
  const sync = async (ws, product) => {
    const row = await productRow(ws, product);
    if (!row) throw new HttpError(404, "not_found", "Unknown product");
    const doc = await fetchManifest(row);
    const lint = lintManifest(doc);
    if (!lint.ok) throw Object.assign(new HttpError(422, "manifest_rejected", `The manifest was rejected: ${lint.errors.slice(0, 5).join("; ")}`), { errors: lint.errors });
    if (lint.product !== product) throw new HttpError(422, "manifest_rejected", "The manifest names a different product");
    const t = iso();
    const keep = new Set();
    for (const { tool, hash } of lint.tools) {
      keep.add(tool.name);
      const ex = await driver.get("SELECT manifest_hash FROM tool_registry WHERE workspace_id = ? AND name = ?", [ws, tool.name]);
      if (!ex) await driver.run("INSERT INTO tool_registry (workspace_id, name, product, tier, manifest_json, manifest_hash, enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?)", [ws, tool.name, product, tool.tier, JSON.stringify(tool), hash, t, t]);
      else if (ex.manifest_hash !== hash) await driver.run("UPDATE tool_registry SET tier = ?, manifest_json = ?, manifest_hash = ?, updated_at = ? WHERE workspace_id = ? AND name = ?", [tool.tier, JSON.stringify(tool), hash, t, ws, tool.name]);
    }
    // A tool the product stopped publishing is switched off at once.
    for (const r of await driver.all("SELECT name FROM tool_registry WHERE workspace_id = ? AND product = ? AND enabled = 1", [ws, product])) {
      if (!keep.has(r.name)) await driver.run("UPDATE tool_registry SET enabled = 0, updated_at = ? WHERE workspace_id = ? AND name = ?", [t, ws, r.name]);
    }
    return list(ws, product);
  };

  const connectProduct = async (ws, { product, baseUrl, credential }) => {
    if (typeof product !== "string" || !/^[a-z][a-z0-9_-]{1,31}$/.test(product)) throw new HttpError(400, "invalid_request", "product must be a short lower-case id");
    if (typeof baseUrl !== "string" || typeof credential !== "string" || !credential.trim()) throw new HttpError(400, "invalid_request", "baseUrl and credential are required");
    const url = await checkUrl(baseUrl);
    const base = url.origin + url.pathname.replace(/\/+$/, "");
    const ex = await productRow(ws, product);
    if (ex) await driver.run("UPDATE tool_products SET base_url = ?, credential_enc = ? WHERE workspace_id = ? AND product = ?", [base, vault.encrypt(credential.trim()), ws, product]);
    else await driver.run("INSERT INTO tool_products (workspace_id, product, base_url, credential_enc, created_at) VALUES (?,?,?,?,?)", [ws, product, base, vault.encrypt(credential.trim()), iso()]);
    try {
      return await sync(ws, product);
    } catch (err) {
      if (!ex) await driver.run("DELETE FROM tool_products WHERE workspace_id = ? AND product = ?", [ws, product]); // a product that never produced a valid manifest is not kept
      throw err;
    }
  };

  const list = async (ws, product) => {
    const rows = await driver.all(`SELECT * FROM tool_registry WHERE workspace_id = ?${product ? " AND product = ?" : ""} ORDER BY name`, product ? [ws, product] : [ws]);
    return rows.map(view);
  };
  const listProducts = async (ws) => (await driver.all("SELECT product, base_url, created_at FROM tool_products WHERE workspace_id = ? ORDER BY product", [ws])).map((r) => ({ product: r.product, baseUrl: r.base_url, createdAt: r.created_at }));

  /** Admin switch. Enabling needs `approveHash` to equal the CURRENT manifest hash, so an admin approves exactly what they were shown. */
  const setEnabled = async (ws, name, { enabled, approveHash, tierFloor } = {}) => {
    const r = await driver.get("SELECT * FROM tool_registry WHERE workspace_id = ? AND name = ?", [ws, name]);
    if (!r) throw new HttpError(404, "not_found", "Unknown tool");
    if (tierFloor !== undefined && tierFloor !== null) {
      if (!(tierFloor in TIER_RANK)) throw new HttpError(400, "invalid_request", "tierFloor must be S0, S1 or S2");
      if (tierFloor === "S3") throw new HttpError(400, "invalid_request", "S3 tools are not allowed: S3 is always a human handoff");
      if (TIER_RANK[tierFloor] < TIER_RANK[maxTier(r.tier, r.tier_floor)]) throw new HttpError(400, "tier_cannot_be_lowered", "A tool's tier can be raised, never lowered");
      await driver.run("UPDATE tool_registry SET tier_floor = ?, updated_at = ? WHERE workspace_id = ? AND name = ?", [tierFloor, iso(), ws, name]);
    }
    if (enabled === true) {
      if (approveHash !== r.manifest_hash) throw new HttpError(409, "approval_mismatch", "approveHash must be the tool's current manifest hash");
      await driver.run("UPDATE tool_registry SET enabled = 1, approved_hash = ?, updated_at = ? WHERE workspace_id = ? AND name = ?", [r.manifest_hash, iso(), ws, name]);
    } else if (enabled === false) {
      await driver.run("UPDATE tool_registry SET enabled = 0, updated_at = ? WHERE workspace_id = ? AND name = ?", [iso(), ws, name]);
    }
    return view(await driver.get("SELECT * FROM tool_registry WHERE workspace_id = ? AND name = ?", [ws, name]));
  };

  /** A tool the executor may run right now, with its product's address and credential; null otherwise (never says why). */
  const resolve = async (ws, name) => {
    const r = await driver.get("SELECT r.*, p.base_url, p.credential_enc FROM tool_registry r JOIN tool_products p ON p.workspace_id = r.workspace_id AND p.product = r.product WHERE r.workspace_id = ? AND r.name = ?", [ws, name]);
    if (!r || !r.enabled || r.approved_hash !== r.manifest_hash) return null;
    const tool = parse(r.manifest_json);
    if (!tool) return null;
    return { tool, tier: maxTier(r.tier, r.tier_floor), product: r.product, baseUrl: r.base_url, credential: vault.decrypt(r.credential_enc), manifestHash: r.manifest_hash };
  };

  /** The manifest entries a planner may be shown for this workspace (enabled and approved only). */
  const listRunnable = async (ws) => (await list(ws)).filter((t) => t.state === "enabled");

  return { connectProduct, sync, list, listProducts, setEnabled, resolve, listRunnable };
};

module.exports = { createRegistry };
