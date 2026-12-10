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
  const s = await boot({ env: { RATE_SUPPORT_IP: "1000", RATE_SUPPORT_WS: "1000" }, overrides: { fetchImpl: cls.fetchImpl, llm: llm || makeLlm({ understand, kb: "Delivery takes 1 to 3 days." }), language: makeLanguage() } });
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

test("secrets and contact details in a customer message never reach the model, the store or the ticket", async () => {
  const seen = [];
  const base = makeLlm({ understand });
  const llm = { ...base, generate: async (a) => { seen.push(a.user); return base.generate(a); } };
  const { s, owner, say } = await setup({ llm });
  try {
    const r = await say("my pin is 4821, call me on 0244123456 or ama@example.com. How long does delivery take?");
    assert.equal(r.status, 200);
    assert.ok(seen.length > 0);
    for (const prompt of seen) assert.ok(!/4821|0244123456|ama@example\.com/.test(prompt), prompt);
    const d = (await s.call(`/v1/conversations/${r.data.conversationId}`, { token: owner.token })).data;
    assert.ok(!/4821|0244123456|ama@example\.com/.test(JSON.stringify(d)));
    assert.match(d.messages[0].text, /\[REDACTED\].*\[phone\].*\[email\]/);
    // a follow-up sees the scrubbed history only
    seen.length = 0;
    await say("and the price?", { conversationId: r.data.conversationId });
    assert.ok(seen.every((p) => !/4821|0244123456/.test(p)));
    for (const t of (await s.call("/v1/tickets", { token: owner.token })).data.data) assert.ok(!/4821|0244123456/.test(t.customerMessage));
  } finally { await s.close(); }
});

test("a long customer message is stored whole, not cut at the log-field cap", async () => {
  const { s, owner, say } = await setup();
  try {
    const msg = `${"Delivery question number one. ".repeat(30)}end`;
    const r = await say(msg.slice(0, 900));
    const d = (await s.call(`/v1/conversations/${r.data.conversationId}`, { token: owner.token })).data;
    assert.equal(d.messages[0].text.length, msg.slice(0, 900).trim().length);
  } finally { await s.close(); }
});

test("the AI sees the latest messages and the transcript pages back from the newest", async () => {
  const seen = [];
  const base = makeLlm({ understand });
  const llm = { ...base, generate: async (a) => { seen.push(a.user); return base.generate(a); } };
  const { s, owner, say } = await setup({ llm });
  try {
    let id;
    for (let i = 1; i <= 60; i += 1) id = (await say(`question number ${i}`, id ? { conversationId: id } : {})).data.conversationId;
    // 120 messages stored. The context for the 60th question contains recent turns only, never the first ones.
    const last = seen.filter((p) => p.includes("<conversation_so_far>")).pop();
    assert.ok(last.includes("question number 59"));
    assert.ok(!last.includes("question number 1\n") && !last.includes("question number 2\n"));

    const first = (await s.call(`/v1/conversations/${id}`, { token: owner.token })).data;
    assert.equal(first.messages.length, 100);
    assert.equal(first.messages.at(-1).role, "ai");
    assert.ok(first.messages.some((m) => m.text === "question number 60"));
    assert.ok(first.olderCursor);
    const older = (await s.call(`/v1/conversations/${id}?before=${first.olderCursor}&limit=100`, { token: owner.token })).data;
    assert.equal(older.messages.length, 20);
    assert.equal(older.olderCursor, null);
    assert.equal(older.messages[0].text, "question number 1");
    assert.equal(new Set([...first.messages, ...older.messages].map((m) => m.id)).size, 120);

    // the customer's own poll also starts from the newest
    const poll = await s.call(`/v1/support/conversations/${id}/messages`, { headers: { "x-helply-public-key": owner.workspace.publicKey } });
    assert.equal(poll.status, 200);
    assert.ok(poll.data.messages.length > 0 && poll.data.messages.length <= 100);
    assert.ok(poll.data.messages.every((m) => m.role !== "customer"));
  } finally { await s.close(); }
});
