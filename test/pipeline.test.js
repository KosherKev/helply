"use strict";
/** The pipeline must never lose or leak a customer message, whatever the model or the log source does. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, makeLlm, makeLanguage, makeCls, logRow } = require("./_helpers");

const understand = (text) => {
  const t = text.toLowerCase();
  if (t.includes("momo")) return { language: "en", english: text, intent: "account_issue", hints: { keywords: ["momo"] } };
  return { language: "en", english: text, intent: "general_question", hints: {} };
};

/** A live workspace with a log source. `llm` can be swapped to simulate failures. */
const setup = async ({ llm, rows = [logRow("usr_ama")] } = {}) => {
  const cls = makeCls(rows);
  const s = await boot({ overrides: { fetchImpl: cls.fetchImpl, llm: llm || makeLlm({ understand, kb: "Delivery takes 1 to 3 days." }), language: makeLanguage() } });
  const owner = await s.register("Pipeline");
  await s.call("/v1/log-source", { method: "PUT", token: owner.token, body: { baseUrl: "http://logs.test", apiKey: "k", service: "demo-shop-api" } });
  const tokenFor = async (userId) => (await s.call("/v1/identity/tokens", { method: "POST", token: owner.token, body: { userId } })).data.token;
  const say = (message, extra = {}) => s.call("/v1/support/message", { method: "POST", body: { message, publicKey: owner.workspace.publicKey, ...extra } });
  return { s, owner, tokenFor, say };
};

test("when the model fails mid-pipeline the message is kept, the customer is handed over and a ticket is opened", async () => {
  const base = makeLlm({ understand });
  const llm = { ...base, generate: async (a) => { if (a.system.includes("explain a customer's problem")) throw new Error("model 503"); return base.generate(a); } };
  const { s, owner, tokenFor, say } = await setup({ llm });
  try {
    const r = await say("My MoMo payment failed", { token: await tokenFor("usr_ama") });
    assert.equal(r.status, 200);
    assert.equal(r.data.needsHuman, true);
    assert.ok(r.data.ticketId);
    const d = (await s.call(`/v1/conversations/${r.data.conversationId}`, { token: owner.token })).data;
    assert.deepEqual(d.messages.map((m) => m.role), ["customer", "ai"]);
    assert.equal(d.messages[0].text, "My MoMo payment failed");
    assert.equal(d.status, "needs_human");
    const audit = (await s.call("/v1/audit?action=pipeline_error", { token: owner.token })).data.data;
    assert.equal(audit.length, 1);
  } finally { await s.close(); }
});

test("a failure with no log source or no model output still keeps the message (anonymous caller)", async () => {
  const llm = { model: "fake", isConfigured: () => true, generate: async () => { throw new Error("down"); } };
  const { s, owner, say } = await setup({ llm });
  try {
    const r = await say("How long does delivery take?");
    assert.equal(r.status, 200);
    const d = (await s.call(`/v1/conversations/${r.data.conversationId}`, { token: owner.token })).data;
    assert.equal(d.messages[0].role, "customer");
    assert.equal(d.messages[0].text, "How long does delivery take?");
  } finally { await s.close(); }
});
