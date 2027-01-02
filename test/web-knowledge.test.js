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

test("a typed website address gets https and anything that is not a web address is refused", async () => {
  const { siteUrl } = await load();
  assert.equal(siteUrl(" shop.example "), "https://shop.example/");
  assert.equal(siteUrl("https://www.shop.example/help"), "https://www.shop.example/help");
  for (const bad of ["", "shop", "two words.example", "ftp://shop.example", "javascript://shop.example"]) assert.equal(siteUrl(bad), null, bad);
});

test("each website says whether it is being read, was read, or failed", async () => {
  const { siteStatus, indexing } = await load();
  assert.equal(siteStatus({ status: "crawling", pages: 0 }), "Reading the site…");
  assert.equal(indexing({ status: "queued" }), true);
  assert.equal(siteStatus({ status: "ready", pages: 1, error: null }), "1 page indexed");
  assert.equal(siteStatus({ status: "ready", pages: 0, error: "No readable pages were found" }), "No readable pages were found");
  assert.equal(siteStatus({ status: "failed", error: "That address is not allowed" }), "That address is not allowed");
  assert.match(siteStatus({ status: "failed", error: "Could not read the site (EREDIRECT)" }), /redirects/);
});
