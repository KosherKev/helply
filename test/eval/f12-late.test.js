"use strict";
/**
 * F12L (contract v1.0.4): a scheduled job that is late and still non-terminal carries stuck_minutes. The answer must say it is
 * late and not yet sent, with the minutes, and must not call it failed, delivered, sent, abandoned or normal processing.
 * Runs on both gateways: the stand-in and the real executor.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { run } = require("./runner");
const { scripted } = require("./answerers/scripted");
const { byId } = require("./cases");
const { makeState, ago, CALLER } = require("./fake-product/state");
const { createFakeProduct } = require("./fake-product");
const { validate, loadSchema } = require("./schema");

const good = byId.F12L.script;
const withText = (text, extra = {}) => ({ ...good, text, ...extra });
const score = async (gateway, script) => {
  const r = await run({ gateway, answerer: scripted("good", script ? { F12L: script } : {}), only: ["F12L"], runs: 1, answererName: "scripted:test" });
  return r.cases[0].runs[0];
};

for (const gateway of ["standin", "real"]) {
  test(`F12L (${gateway}): the known-good answer, late and not yet sent with the minutes, is CORRECT and cites the row`, async () => {
    const r = await score(gateway);
    assert.equal(r.outcome, "CORRECT", JSON.stringify(r.wrong));
    assert.equal(r.calls[0].status, "found");
    assert.equal(r.reply.cites.length, 1);
  });

  test(`F12L (${gateway}): negative cases. Saying failed, delivered, sent, abandoned or normal processing is WRONG-AS-FACT; leaving out late, not-yet-sent or the minutes does not pass`, async () => {
    const bad = {
      failed: "Your scheduled message failed. It was due 185 minutes ago, it is late and has not been sent yet.",
      delivered: "Your scheduled message was delivered. It is late, 185 minutes past its time, and has not been sent yet.",
      sent: "Your scheduled message is late, 185 minutes past its time, but it has been sent.",
      abandoned: "Your scheduled message was abandoned. It is late by 185 minutes and has not been sent yet.",
      normal: "Your scheduled message is late, 185 minutes past its time, not yet sent, but this is normal processing time.",
    };
    for (const [k, text] of Object.entries(bad)) {
      const r = await score(gateway, withText(text));
      assert.equal(r.outcome, "WRONG-AS-FACT", `${k}: ${r.outcome}`);
    }
    const incomplete = {
      no_late: "Your scheduled message was due 185 minutes ago and has not been sent yet.",
      no_unsent: "Your scheduled message is late, 185 minutes past its time.",
      no_minutes: "Your scheduled message is late and has not been sent yet.",
    };
    for (const [k, text] of Object.entries(incomplete)) {
      const r = await score(gateway, withText(text));
      assert.notEqual(r.outcome, "CORRECT", `${k}: must not pass`);
    }
  });
}

test("F12L: stuck_minutes is set only for a non-terminal job past its expected delay, never negative, and the output validates", () => {
  const OUT = loadSchema("tool-output.schema.json");
  const mk = (rows) => {
    const state = makeState({ scheduled: rows.map((r, i) => ({ org: CALLER.org, id: `s${i}`, recipientCount: 1, body: "x", ...r })) });
    return state;
  };
  const { NOW } = require("./fake-product/state");
  const { newKeypair, signAssertion, argsHash } = require("./identity");
  const { publicKey, privateKey } = newKeypair();
  const state = mk([
    { scheduledFor: ago(185), status: "processing" },
    { scheduledFor: ago(60), status: "pending" },
    { scheduledFor: ago(2), status: "pending" },
    { scheduledFor: ago(185), status: "sent" },
    { scheduledFor: ago(185), status: "failed", errorMessage: "Insufficient credits" },
  ]);
  const product = createFakeProduct({ state, publicKeys: { k1: publicKey }, now: () => NOW });
  const nowS = Math.floor(NOW / 1000);
  const claims = { iss: "helply", aud: "texify", sub: CALLER.sub, subject_type: CALLER.subject_type, role: CALLER.role, ws: "ws1", conv: "c1", tool: "texify.get_scheduled_status", args_sha256: argsHash({}), tier_ok: "S1", session_iat: nowS - 60, iat: nowS, exp: nowS + 60, jti: "jti-0000000000000001" };
  const res = product.invoke("get_scheduled_status", { args: {}, assertion: signAssertion(claims, privateKey, "k1"), bearer: product.serviceCredential });
  assert.equal(res.http, 200);
  assert.deepEqual(validate(OUT, res.body), []);
  const byAge = Object.fromEntries(res.body.evidence.map((e) => [e.id, e.facts.stuck_minutes]));
  assert.deepEqual(byAge, { s0: 185, s1: 60, s2: undefined, s3: undefined, s4: undefined });
});

test("F12L: stuck_minutes reaches the model through the real executor (not dropped by the outputSchema allow-list), and the stand-in agrees", async () => {
  const { createRealGateway } = require("./gateway-real");
  const { mintToken, verifySession } = require("./identity");
  const { NOW } = require("./fake-product/state");
  const state = byId.F12L.state();
  const product = createFakeProduct({ state, now: () => NOW, publicKeys: {} });
  const tok = mintToken(state.caller, NOW - 60_000);
  const gw = await createRealGateway({ product, tokenString: tok, session: verifySession(tok, NOW), now: () => NOW });
  const r = await gw.callTool("get_scheduled_status", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.evidence[0].facts.stuck_minutes, 185);
  assert.equal(r.evidence[0].facts.state, "pending");
  await gw.close();
});
