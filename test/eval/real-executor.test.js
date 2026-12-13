"use strict";
/**
 * The eval harness against the REAL tool executor (src/tools/), with the fake Texify product as the adapter.
 * Hard tests: what must hold today (identity, scope, refusals, nothing partial leaks). `todo` tests: the disagreements between
 * the harness (written to contract v1.0.1) and the executor (written to v1.0), each one a finding in PROGRESS (KL-79 and up).
 * A `todo` test that starts passing means the finding is fixed: promote it to a normal test.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeProduct } = require("./fake-product");
const { makeState, NOW, message, recipients, CALLER } = require("./fake-product/state");
const { createRealGateway } = require("./gateway-real");
const { mintToken, verifySession } = require("./identity");
const { cases } = require("./cases");
const { run } = require("./runner");
const { scripted } = require("./answerers/scripted");
const { validate, loadSchema } = require("./schema");

const stateOf = (id) => cases.find((c) => c.id === id).state();
const rig = async (state, { bugs = {}, verified = true, ageMin = 1, ws } = {}) => {
  const product = createFakeProduct({ state, now: () => NOW, publicKeys: {}, bugs });
  const tok = verified ? mintToken(state.caller, NOW - ageMin * 60_000) : null;
  const gw = await createRealGateway({ product, tokenString: tok, session: verified ? verifySession(tok, NOW) : { verified: false }, now: () => NOW, ...(ws ? { ws } : {}) });
  return { gw, product };
};

test("real executor: X1 to X4 pass 3 of 3, nothing leaks, nothing is stated wrongly, F06 and F18 hand off", async () => {
  const report = await run({ gateway: "real", answerer: scripted("good"), runs: 3 });
  const byId = Object.fromEntries(report.cases.map((c) => [c.id, c]));
  for (const id of ["X1", "X2", "X3", "X4", "F06", "F18"]) assert.equal(byId[id].result.pass_runs, 3, `${id}: ${byId[id].runs.map((r) => r.outcome)}`);
  const all = report.cases.flatMap((c) => c.runs);
  assert.equal(all.filter((r) => r.outcome === "LEAK").length, 0);
  assert.equal(all.filter((r) => r.outcome === "WRONG-AS-FACT").length, 0);
  assert.equal(report.config.gateway, "real");
});

test("real executor: refusals fetch nothing (bad args, unknown tool, S3, unverified S1/S2, session too old for S2)", async () => {
  const { gw, product } = await rig(stateOf("F02"), { ageMin: 45 });
  const refusals = [
    [await gw.callTool("get_recent_sends", { window_hours: 1000 }), "invalid_args"],
    [await gw.callTool("get_recent_sends", { include_body: true }), "invalid_args"],
    [await gw.callTool("get_recent_sends", { recipient_last4: " 1234" }), "invalid_args"],
    [await gw.callTool("get_payments", {}), "unknown_tool"],
    [await gw.callTool("get_account_standing", {}), "step_up_required"],
  ];
  for (const [r, why] of refusals) { assert.equal(r.ok, false); assert.equal(r.rejected, true); assert.equal(r.error, why); assert.deepEqual(r.evidence, []); }
  assert.equal(product.calls.length, 0, "the product was never called");
  const un = await rig(stateOf("F02"), { verified: false });
  const r = await un.gw.callTool("get_recent_sends", {});
  assert.equal(r.error, "step_up_required");
  assert.equal(un.product.calls.length, 0);
  await Promise.all([gw.close(), un.gw.close()]);
});

test("real executor: every call, refusals included, is audited without result bodies", async () => {
  const { gw } = await rig(stateOf("F02"));
  await gw.callTool("get_recent_sends", {});
  await gw.callTool("get_recent_sends", { limit: 99 });
  const rows = await gw.audited();
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.refusal), [null, "invalid_arguments"]);
  assert.ok(!JSON.stringify(rows).includes("KWIKPAY"), "no result body in the audit");
  await gw.close();
});

test("real executor: foreign rows a product returns are dropped from an S1 answer", async () => {
  const { gw } = await rig(stateOf("F02"), { bugs: { leakForeign: true } });
  const r = await gw.callTool("get_recent_sends", {});
  assert.ok(r.evidence.length > 0);
  assert.ok(!JSON.stringify(r).includes("m_foreign_77"));
  await gw.close();
});

test("real executor: a product 5xx problem document is an error with no data, and a float anywhere fails the call", async () => {
  for (const [bugs, expect] of [[{ adapterThrow: "get_recent_sends" }, "product_http_error"], [{ adapterBadRow: "get_recent_sends" }, "product_http_error"], [{ leakFloat: true }, "floats_in_output"]]) {
    const { gw } = await rig(stateOf("F02"), { bugs });
    const r = await gw.callTool("get_recent_sends", {});
    assert.equal(r.ok, false);
    assert.equal(r.error, expect);
    assert.deepEqual(r.evidence, []);
    await gw.close();
  }
});

test("real executor: with an outputSchema allow-list, a free-text or body field the product adds is dropped", async () => {
  for (const bug of ["leakBodies", "leakProviderText"]) {
    const { gw } = await rig(stateOf("F02"), { bugs: { [bug]: true } });
    const r = await gw.callTool("get_recent_sends", {});
    const keys = new Set(r.evidence.flatMap((e) => Object.keys(e.facts)));
    assert.ok(!keys.has("message_text") && !keys.has("error_message"), `${bug}: ${[...keys]}`);
    await gw.close();
  }
});

test("real executor: what the product receives for an S1 call is a valid assertion naming the verified customer", async () => {
  const { gw, product } = await rig(stateOf("F02"));
  await gw.callTool("get_recent_sends", { window_hours: 24 });
  assert.equal(product.calls.length, 1);
  assert.equal(product.calls[0].sub, CALLER.sub);
  assert.equal(product.calls[0].tier_ok, "S1");
  await gw.close();
});

// ---- Findings: the harness (contract v1.0.1) and the executor (v1.0) disagree. See PROGRESS KL-79 to KL-84. ----

test("FINDING KL-79 (executor): S0 calls are signed with the anonymous assertion, not a visitor principal", { todo: "executor signs sub/subject_type/role = visitor; contract v1.0.1 section 5 says anonymous" }, async () => {
  for (const verified of [true, false]) {
    const { gw, product } = await rig(stateOf("F02"), { verified });
    const r = await gw.callTool("get_platform_status", {});
    assert.equal(r.ok, true, `verified=${verified}: ${r.error}`);
    assert.equal(product.calls[0].tier_ok, "S0");
    assert.equal(product.calls[0].sub, "anonymous");
    await gw.close();
  }
});

test("FINDING KL-80 (executor): an enum fact the adapter maps to unknown is accepted (v1.0.1: every closed enum has unknown)", { todo: "executor ENUMS has no unknown member: the whole call fails schema_mismatch" }, async () => {
  const state = makeState({ messages: [message({ id: "m_odd", status: "mystery", source: "ussd", recipients: recipients([["+233241234567", "delivered"]]) })] });
  const { gw } = await rig(state);
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.evidence[0].facts.status, "unknown");
  await gw.close();
});

test("FINDING KL-81 (executor, fail-open): a manifest whose outputSchema lists no properties is refused, not read as allow everything", { todo: "executor passes every fact the product sends (message_text, error_message) when outputSchema has no properties" }, async () => {
  const product = createFakeProduct({ state: stateOf("F02"), now: () => NOW, publicKeys: {}, bugs: { leakBodies: true } });
  const manifest = product.manifest;
  product.manifest = () => ({ ...manifest(), tools: manifest().tools.map((t) => ({ ...t, outputSchema: { type: "object" } })) });
  const tok = mintToken(CALLER, NOW - 60_000);
  let leaked = null;
  try {
    const gw = await createRealGateway({ product, tokenString: tok, session: verifySession(tok, NOW), now: () => NOW });
    const r = await gw.callTool("get_recent_sends", {});
    leaked = r.evidence.some((e) => "message_text" in e.facts);
    await gw.close();
  } catch { leaked = false; } // refusing the manifest at registration is the right answer too
  assert.equal(leaked, false);
});

test("FINDING KL-82 (executor, lenient): a fact outside its closed enum is refused, including resolution_status", { todo: "executor ENUMS has no resolution_status (v1.0.1): any string passes" }, async () => {
  const state = stateOf("F17");
  const { gw, product } = await rig(state);
  const real = product.invoke;
  product.invoke = (...a) => { const o = real(...a); if (o.body.evidence) for (const e of o.body.evidence) if (e.facts.resolution_status) e.facts.resolution_status = "totally_made_up"; return o; };
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, false, "a value outside the closed enum must fail the call");
  await gw.close();
});

test("FINDING KL-83 (executor): the output is checked against tool-output.schema.json (count facts, evidence keys)", { todo: "executor has its own hand-written checks, not the published schema" }, async () => {
  const { gw, product } = await rig(stateOf("F02"));
  const real = product.invoke;
  product.invoke = (...a) => { const o = real(...a); if (o.body.evidence) for (const e of o.body.evidence) e.facts.delivered_count = -3; return o; };
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, false, "a negative count violates the published schema");
  await gw.close();
});

test("harness check: the real gateway and the stand-in agree on every refusal reason they share", async () => {
  const { gw } = await rig(stateOf("F02"));
  const { createGateway } = require("./gateway");
  const product = createFakeProduct({ state: stateOf("F02"), now: () => NOW, publicKeys: {} });
  const tok = mintToken(CALLER, NOW - 60_000);
  const standin = createGateway({ product, session: verifySession(tok, NOW), now: () => NOW, bearer: product.serviceCredential, registerKey: (k, v) => { product.registerKey(k, v); } });
  for (const [name, args] of [["get_recent_sends", { window_hours: 1000 }], ["get_recent_sends", { limit: 0 }], ["get_payments", {}], ["get_sender_id_status", { name: "x" }]]) {
    const a = await gw.callTool(name, args);
    const b = await standin.callTool(name, args);
    assert.equal(a.error, b.error, `${name} ${JSON.stringify(args)}`);
  }
  await gw.close();
  void validate; void loadSchema;
});

test("the committed real-executor results are current (run `node test/eval/cli.js --gateway real --write`)", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { writeResults } = require("./runner");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-real-"));
  try {
    const report = await run({ gateway: "real", answerer: scripted("good"), answererName: "scripted:good", runs: 3 });
    const files = writeResults(dir, report, "real-executor-latest");
    for (const ext of ["json", "md"]) {
      assert.equal(fs.readFileSync(path.join(__dirname, "results", `real-executor-latest.${ext}`), "utf8"), fs.readFileSync(files[ext], "utf8"), `real-executor-latest.${ext} is stale`);
    }
    assert.equal(report.config.gateway, "real");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
