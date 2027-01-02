"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./_helpers");

// Found live 2027-01-02: short FAQ entries took all three places and the document with the answer never reached the model.
const QUESTION = "In general, how does someone who replied STOP on WhatsApp start receiving messages again?";
const FAQS = [
  ["How much do WhatsApp credits cost?", "WhatsApp bundles: 500 credits for 25, 2,000 for 80."],
  ["Do I need approval for WhatsApp?", "Business-initiated WhatsApp messages use approved templates; WhatsApp can reject."],
  ["Can I schedule messages?", "Yes, for SMS, WhatsApp and email. You can cancel while it is still pending."],
  ["How do I buy credits?", "Top up in the portal. SMS, email and WhatsApp credits are separate."],
];
const FILLER = Array.from({ length: 60 }, (_, i) => `detail${i}`).join(" ");
const DOC = `Accounts, sender names, balances and top ups are explained here. ${FILLER}\n\nOne WhatsApp number got nothing: the person may have replied STOP. Only they can opt back in, by replying START. ${FILLER}`;

const setup = async () => {
  const s = await boot();
  const o = await s.register("Alpha");
  for (const [question, answer] of FAQS) assert.equal((await s.call("/v1/faqs", { method: "POST", token: o.token, body: { question, answer } })).status, 201);
  await s.repo.addKnowledge(o.ws, { title: "Background", text: DOC });
  return { s, ws: o.ws };
};

test("a document that matches more of the question than any chosen FAQ is not crowded out", async () => {
  const { s, ws } = await setup();
  try {
    const hits = await s.repo.retrieve(ws, QUESTION, 3);
    assert.equal(hits.length, 3);
    assert.ok(hits.some((h) => /replying START/.test(h.text)), hits.map((h) => h.title).join(", "));
  } finally { await s.close(); }
});

test("an FAQ that answers the question still ranks first, and common words alone match nothing", async () => {
  const { s, ws } = await setup();
  try {
    const hits = await s.repo.retrieve(ws, "do I need approval for WhatsApp templates", 3);
    assert.match(hits[0].text, /approved templates/);
    assert.ok(hits.every((h) => h.title === "FAQ"), "a document with no better match takes no place");
    assert.deepEqual(await s.repo.retrieve(ws, "how does the weather look", 3), []);
  } finally { await s.close(); }
});
