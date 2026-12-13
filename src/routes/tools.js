"use strict";
/** Diagnostic tool registry and signing keys for a workspace (docs/TOOL_CONTRACT.md). Admin only; the model never reaches these. */
const dns = require("node:dns").promises;
const { HttpError } = require("../errors");
const { validateWebhookUrl, isBlockedIp } = require("../webhooks/ssrf");

module.exports = (ctx) => {
  const { config, route, ah, auth, tools } = ctx;
  const { guard } = auth;
  const admin = guard({ role: "admin" });
  const userOnly = (req) => {
    if (req.principal.type === "apikey") throw new HttpError(403, "forbidden", "Use a signed-in session for this");
  };
  const keyView = (k) => ({ kid: k.kid, publicKeyPem: k.public_key_pem ?? k.publicKeyPem, status: k.status || "pending", createdAt: k.created_at ?? k.createdAt ?? null, retireAt: k.retire_at ?? null });

  /** The server fetches this URL with a credential, so it gets the same address checks as a log source. */
  ctx.checkToolUrl = async (raw) => {
    const v = validateWebhookUrl(raw, { allowHttp: config.allowPrivateLogSources });
    if (config.allowPrivateLogSources && v.ok === false && /local hostnames|private or reserved/.test(v.reason)) return new URL(raw);
    if (!v.ok) throw new HttpError(400, "unsafe_url", `Product URL rejected: ${v.reason}`);
    if (!config.allowPrivateLogSources) {
      try {
        const addrs = await dns.lookup(v.url.hostname, { all: true });
        if (addrs.some((a) => isBlockedIp(a.address))) throw new HttpError(400, "unsafe_url", "Product URL resolves to a private address");
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400, "unsafe_url", "Product host could not be resolved");
      }
    }
    return v.url;
  };

  route("get", "/v1/tools", admin, ah(async (req, res) => {
    userOnly(req);
    const ws = ctx.wsOf(req);
    res.json({ products: await tools.registry.listProducts(ws), tools: await tools.registry.list(ws) });
  }));

  route("post", "/v1/tools/products", admin, ah(async (req, res) => {
    userOnly(req);
    const ws = ctx.wsOf(req);
    const { product, baseUrl, credential } = req.body || {};
    const list = await tools.registry.connectProduct(ws, { product, baseUrl, credential });
    let key = null;
    if (!(await tools.keyring.list(ws)).length) { // the first connect creates the workspace's first key and starts signing with it
      const k = await tools.keyring.rotate(ws);
      await tools.keyring.activate(ws, k.kid);
      key = { kid: k.kid, publicKeyPem: k.publicKeyPem, status: "active", createdAt: new Date().toISOString(), retireAt: null };
    }
    await ctx.audit(req, "tool_product_connected", { product, tools: list.length });
    res.status(201).json({ tools: list, ...(key ? { key } : {}) });
  }));

  route("post", "/v1/tools/products/:product/refresh", admin, ah(async (req, res) => {
    userOnly(req);
    const list = await tools.registry.sync(ctx.wsOf(req), String(req.params.product));
    await ctx.audit(req, "tool_manifest_refreshed", { product: req.params.product, needsReapproval: list.filter((t) => t.state === "needs_reapproval").map((t) => t.name) });
    res.json({ tools: list });
  }));

  route("put", "/v1/tools/:name", admin, ah(async (req, res) => {
    userOnly(req);
    const { enabled, approveHash, tierFloor } = req.body || {};
    if (enabled !== undefined && typeof enabled !== "boolean") throw new HttpError(400, "invalid_request", "enabled must be true or false");
    const t = await tools.registry.setEnabled(ctx.wsOf(req), String(req.params.name), { enabled, approveHash, tierFloor });
    await ctx.audit(req, "tool_changed", { tool: t.name, state: t.state, tier: t.tier, manifestHash: t.manifestHash });
    res.json(t);
  }));

  route("get", "/v1/tools/keys", admin, ah(async (req, res) => {
    userOnly(req);
    res.json({ data: (await tools.keyring.list(ctx.wsOf(req))).map(keyView) });
  }));

  route("post", "/v1/tools/keys", admin, ah(async (req, res) => {
    userOnly(req);
    const k = await tools.keyring.rotate(ctx.wsOf(req));
    await ctx.audit(req, "tool_key_created", { kid: k.kid });
    res.status(201).json(keyView({ ...k, status: "pending", createdAt: new Date().toISOString() }));
  }));

  route("post", "/v1/tools/keys/:kid/activate", admin, ah(async (req, res) => {
    userOnly(req);
    const ws = ctx.wsOf(req);
    if (!(await tools.keyring.activate(ws, String(req.params.kid)))) throw new HttpError(404, "not_found", "No pending key with that id");
    await ctx.audit(req, "tool_key_activated", { kid: req.params.kid });
    res.json(keyView((await tools.keyring.list(ws)).find((k) => k.kid === req.params.kid)));
  }));

  route("delete", "/v1/tools/keys/:kid", admin, ah(async (req, res) => {
    userOnly(req);
    if (!(await tools.keyring.revoke(ctx.wsOf(req), String(req.params.kid)))) throw new HttpError(404, "not_found", "Unknown key");
    await ctx.audit(req, "tool_key_revoked", { kid: req.params.kid });
    res.status(204).end();
  }));
};
