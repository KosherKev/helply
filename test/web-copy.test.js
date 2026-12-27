"use strict";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");

const load = () => import("../web/src/components/copy.js");
const refused = { writeText: async () => { throw new Error("NotAllowedError"); } };
const page = (result) => {
  const seen = { removed: 0, value: null };
  const area = { style: {}, setAttribute() {}, select() {}, remove() { seen.removed += 1; }, set value(v) { seen.value = v; } };
  return { seen, createElement: () => area, body: { appendChild() {} }, execCommand: () => { if (result instanceof Error) throw result; return result; } };
};

test("copy: uses the clipboard, and falls back to a selection when it is refused", async () => {
  const { copyText } = await load();
  let got;
  assert.equal(await copyText("abc", { clipboard: { writeText: async (t) => { got = t; } }, doc: null }), true);
  assert.equal(got, "abc");
  const doc = page(true);
  assert.equal(await copyText("abc", { clipboard: refused, doc }), true);
  assert.equal(doc.seen.value, "abc");
  assert.equal(doc.seen.removed, 1);
});

test("copy: reports failure instead of pretending, and leaves nothing behind", async () => {
  const { copyText } = await load();
  for (const result of [false, new Error("blocked")]) {
    const doc = page(result);
    assert.equal(await copyText("abc", { clipboard: refused, doc }), false);
    assert.equal(doc.seen.removed, 1);
  }
  assert.equal(await copyText("abc", { clipboard: refused, doc: null }), false);
});

test("public key: the one-line form for an environment variable is the same key", async () => {
  const { oneLinePem } = await import("../web/src/app/toolsLogic.js");
  const pem = crypto.generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
  const line = oneLinePem(pem);
  assert.ok(!line.includes("\n"));
  const restored = crypto.createPublicKey(line.replace(/\\n/g, "\n"));
  assert.equal(restored.export({ type: "spki", format: "pem" }), pem);
});
