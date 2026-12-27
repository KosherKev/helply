"use strict";
const test = require("node:test");
const assert = require("node:assert");
const P = require("../src/agent/prompts");

// Only account_issue reaches the tools and logs: a question about the customer's own records must count.
test("understand prompt: asking about your own account state is an account issue, not a general question", () => {
  assert.match(P.UNDERSTAND, /ask about its current state \(for example "what is my balance"/);
  assert.match(P.UNDERSTAND, /how the product works for anyone is "general_question"/);
});
