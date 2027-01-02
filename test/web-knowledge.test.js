"use strict";
const test = require("node:test");
const assert = require("node:assert");

const load = () => import("../web/src/app/knowledgeLogic.js");
const page = { title: "Delivery", source: { kind: "page", channelLabel: "Website", url: "https://www.shop.example/delivery" } };

test("synced items are labelled by kind, own documents are not", async () => {
  const { syncedInfo } = await load();
  assert.equal(syncedInfo({ title: "Returns" }), null);
  assert.deepEqual(syncedInfo(page), { label: "Website (ChatFlow)", channel: "Website", href: "https://www.shop.example/delivery" });
  assert.deepEqual(syncedInfo({ title: "Prices", source: { kind: "document", channelLabel: null, url: null } }), { label: "File (ChatFlow)", channel: null, href: null });
  for (const url of ["javascript:alert(1)", "data:text/html,x", "not a url"]) assert.equal(syncedInfo({ source: { kind: "page", url } }).href, null, url);
});

test("deleting a synced item says the next sync restores it", async () => {
  const { deleteWarning } = await load();
  assert.match(deleteWarning(page), /next sync adds it again/);
  assert.doesNotMatch(deleteWarning({ title: "Returns" }), /sync/);
});

test("the double-index warning names only hosts that are both crawled and synced", async () => {
  const { doubleIndexed } = await load();
  assert.deepEqual(doubleIndexed([page], [{ url: "https://shop.example/" }, { url: "https://other.example/" }]), ["shop.example"]);
  assert.deepEqual(doubleIndexed([page], []), []);
  assert.deepEqual(doubleIndexed([{ title: "Returns" }, { source: { kind: "document", url: null } }], [{ url: "https://shop.example/" }]), []);
});
