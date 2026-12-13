"use strict";
const { createStore } = require("../src/store/store");
const { createVault } = require("../src/security/crypto");
const { createTools } = require("../src/tools");
const { sign, verify } = require("../src/identity/token");
const { createFakeProduct } = require("./_fake-product");

const SECRET = "tools-test-secret-tools-test-secret";
const WS = "ws_default";

/** A clock the tests can move. */
const makeClock = (start = Date.UTC(2026, 11, 13, 9, 0, 0)) => { const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; } }; return c; };

/** A verified customer identity as the agent would hold it (the real token path, not a hand-built object). */
const identityFor = (clock, claims = {}, { ageMs = 0 } = {}) => {
  const issuedAt = clock.t - ageMs;
  const token = sign({ sub: "cust_1", subject_type: "user", role: "owner", ...claims }, SECRET, { now: issuedAt, ttlSeconds: 900 });
  return verify(token, SECRET, { now: clock.t, maxAgeSeconds: 900 });
};

/** Store + tools + a fake product connected and with an active key registered on the product. Tools stay OFF until a test enables them. */
const setup = async ({ product, limits, tools } = {}) => {
  const store = createStore();
  await store.ready;
  const vault = createVault("tools-test-key");
  const clock = makeClock();
  const fake = createFakeProduct({ ...(product || {}), ...(tools ? { tools } : {}), now: clock.now });
  const alerts = [];
  const t = createTools({ driver: store.driver, vault, fetchImpl: fake.fetchImpl, now: clock.now, limits, onAlert: async (ws, a) => alerts.push({ ws, ...a }) });
  const k = await t.keyring.rotate(WS);
  await t.keyring.activate(WS, k.kid);
  fake.keys.set(k.kid, k.publicKeyPem);
  const connect = () => t.registry.connectProduct(WS, { product: "texify", baseUrl: "https://texify.test", credential: fake.credential });
  const enableAll = async () => {
    for (const x of await t.registry.list(WS)) await t.registry.setEnabled(WS, x.name, { enabled: true, approveHash: x.manifestHash });
  };
  const run = (calls, { identity, conv = "conv_1", ws = WS } = {}) => t.executor.runRound({ workspaceId: ws, conversationId: conv, identity, calls });
  const audit = (ws = WS) => store.driver.all("SELECT * FROM tool_audit WHERE workspace_id = ? ORDER BY seq", [ws]);
  return { store, vault, clock, fake, tools: t, alerts, connect, enableAll, run, audit, firstKid: k.kid, close: () => store.close() };
};

module.exports = { setup, identityFor, makeClock, SECRET, WS };
