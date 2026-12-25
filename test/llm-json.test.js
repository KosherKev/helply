"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { extractJson } = require("../src/llm/gemma");

test("a closer the model skipped mid-reply is restored (seen live from Gemini)", () => {
  assert.deepEqual(extractJson('{"calls":[{"tool":"texify.get_account_standing","args":{}]}'), { calls: [{ tool: "texify.get_account_standing", args: {} }] });
});

test("brackets inside strings are left alone", () => {
  assert.deepEqual(extractJson('{"reply":"use ] and } \\" here","list":[{"a":1]}'), { reply: 'use ] and } " here', list: [{ a: 1 }] });
});

test("truncated or non-JSON replies still parse as nothing", () => {
  assert.equal(extractJson('{"calls":[{"tool":"x","args":{'), null);
  assert.equal(extractJson('{"claims":[{"text":"Your balance'), null);
  assert.equal(extractJson("no json here"), null);
});
