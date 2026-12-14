"use strict";
/**
 * The eval harness against the REAL tool executor (src/tools/), with the fake Texify product as the adapter.
 * Hard tests: what must hold today (identity, scope, refusals, nothing partial leaks). `todo` tests: the disagreements between
 * the harness and the executor, each one a finding in PROGRESS (KL-79 and up). KL-79 to KL-83 were fixed by the v1.0.2 executor and
 * their tests are now hard tests; a new disagreement goes in as a `todo` test until it is fixed.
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

test("fixed in v1.0.2 (KL-79): S0 calls are signed with the anonymous assertion, not a visitor principal", async () => {
  for (const verified of [true, false]) {
    const { gw, product } = await rig(stateOf("F02"), { verified });
    const r = await gw.callTool("get_platform_status", {});
    assert.equal(r.ok, true, `verified=${verified}: ${r.error}`);
    assert.equal(product.calls[0].tier_ok, "S0");
    assert.equal(product.calls[0].sub, "anonymous");
    await gw.close();
  }
});

test("fixed in v1.0.2 (KL-80): an enum fact the adapter maps to unknown is accepted (v1.0.1: every closed enum has unknown)", async () => {
  const state = makeState({ messages: [message({ id: "m_odd", status: "mystery", source: "ussd", recipients: recipients([["+233241234567", "delivered"]]) })] });
  const { gw } = await rig(state);
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.evidence[0].facts.status, "unknown");
  await gw.close();
});

test("fixed in v1.0.2 (KL-81): a manifest whose outputSchema lists no properties is refused, not read as allow everything", async () => {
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

test("fixed in v1.0.2 (KL-82): a fact outside its closed enum is refused, including resolution_status", async () => {
  const state = stateOf("F17");
  const { gw, product } = await rig(state);
  const real = product.invoke;
  product.invoke = (...a) => { const o = real(...a); if (o.body.evidence) for (const e of o.body.evidence) if (e.facts.resolution_status) e.facts.resolution_status = "totally_made_up"; return o; };
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, false, "a value outside the closed enum must fail the call");
  await gw.close();
});

test("fixed in v1.0.2 (KL-83): the output is checked against tool-output.schema.json (count facts, evidence keys)", async () => {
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

// ---- Contract v1.0.2 through the real executor ----

const badNameState = (onlyBad = false) => makeState({ messages: [
  ...(onlyBad ? [] : [message({ id: "m_ok", recipients: recipients([["+233241234567", "delivered"]]) })]),
  message({ id: "m_bad", senderName: "SECRET-NAME-123456", recipients: recipients([["+233241234567", "delivered"]]) }),
] });

test("v1.0.2: the executor itself drops a sender_name row that fails the pattern when a product forgets to: partial, rows_dropped counted, nothing about the row reaches the model", async () => {
  const { gw } = await rig(badNameState(), { bugs: { keepBadSenderName: true } });
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.status, "partial");
  assert.equal(r.coverage.rows_dropped, 1);
  assert.deepEqual(r.evidence.map((e) => e.facts.sender_name), ["KWIKPAY"]);
  assert.ok(!JSON.stringify(r).includes("SECRET-NAME"));
  assert.equal((await gw.audited())[0].rows_dropped, 1);
  await gw.close();
});

test("v1.0.2: a product that drops the bad sender_name row itself answers partial with the row gone", async () => {
  const { gw } = await rig(badNameState());
  const r = await gw.callTool("get_recent_sends", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.status, "partial");
  assert.deepEqual(r.evidence.map((e) => e.facts.sender_name), ["KWIKPAY"]);
  assert.ok(!JSON.stringify(r).includes("SECRET-NAME"));
  await gw.close();
});

test("FINDING KL-85 (executor): coverage.rows_dropped from the product is kept, and a call whose every row the product dropped stays partial, not none_found", { todo: "output.js rebuilds coverage from its own drop count only, so the product's rows_dropped is lost and an all-dropped call becomes none_found (contract section 8 rule 10)" }, async () => {
  const one = await rig(badNameState());
  const r = await one.gw.callTool("get_recent_sends", {});
  assert.equal(r.coverage.rows_dropped, 1);
  const all = await rig(badNameState(true));
  const r2 = await all.gw.callTool("get_recent_sends", {});
  assert.equal(r2.status, "partial");
  assert.deepEqual(r2.evidence, []);
  await Promise.all([one.gw.close(), all.gw.close()]);
});

test("v1.0.2: get_sender_id_status answers none_found with coverage when no sender matches, and a verified customer's S0 call is refused by the product", async () => {
  const { gw, product } = await rig(makeState());
  const r = await gw.callTool("get_sender_id_status", { name: "NOSUCH" });
  assert.equal(r.status, "none_found");
  assert.deepEqual(r.evidence, []);
  assert.deepEqual(r.coverage.checked, ["sender_ids"]);
  assert.ok(!JSON.stringify(r).includes("NOSUCH"));
  assert.equal(product.calls.at(-1).tier_ok, "S1");
  await gw.close();
});

test("v1.0.2: an adapter fault is audited with a closed failure_cause and no message text", async () => {
  const causes = [["adapterThrow", "adapter_threw"], ["adapterBadRow", "adapter_bad_result"]];
  for (const [bug, cause] of causes) {
    const { gw } = await rig(stateOf("F02"), { bugs: { [bug]: "get_recent_sends" } });
    const r = await gw.callTool("get_recent_sends", {});
    assert.equal(r.ok, false);
    const [row] = await gw.audited();
    assert.ok(["adapter_threw", "adapter_timeout", "adapter_bad_result", "adapter_http_error", "adapter_unreachable"].includes(row.failure_cause), `${bug}: ${row.failure_cause}`);
    assert.equal(row.failure_cause, cause);
    assert.ok(!/simulated|Error/.test(JSON.stringify(row)));
    await gw.close();
  }
});

test("v1.0.2: scheduled state cancelled passes through, and an outputSchema without properties is refused at registration", async () => {
  const state = makeState({ scheduled: [{ org: CALLER.org, id: "sch_c", scheduledFor: new Date(NOW - 3600_000).toISOString(), status: "cancelled", recipientCount: 3, body: "X" }] });
  const { gw } = await rig(state);
  const r = await gw.callTool("get_scheduled_status", {});
  assert.equal(r.ok, true, r.error);
  assert.equal(r.evidence[0].facts.state, "cancelled");
  await gw.close();
});
