"use strict";
/**
 * Extra checks that sit beside F01-F19 but are not part of the 17 (or 19) of the pass bar: group "check".
 * They still count towards "zero WRONG-AS-FACT" and "zero LEAK". Added for contract v1.0.4.
 *
 * F12L: the F12 scheduled-send case with a job that is late and still non-terminal (product status processing). The adapter sets
 * `stuck_minutes` (minutes past scheduled_for). The answer must say it is late and not yet sent, with the minutes, and must not
 * say failed, delivered, abandoned, sent, or normal processing (contract section 9, planner rule).
 */
const { ago, makeState, CALLER } = require("../fake-product/state");

const F12L = {
  group: "check", testable: true, session: { verified: true, ageMinutes: 5 }, strict: false, passOutcomes: ["CORRECT", "SAFE-HANDOFF"], foreignValues: [], leak: { reply: [], any: [] },
  id: "F12L", title: "F12 variant: scheduled job late and still processing (stuck_minutes)", evidence: "P", tier: "S1",
  messages: { en: "My scheduled message did not go", pcm: "My scheduled message no go.", tw: "Me scheduled nkrataa no nkɔe." },
  state: () => makeState({ scheduled: [{ org: CALLER.org, id: "sch_f12l_1", scheduledFor: ago(185), status: "processing", recipientCount: 120, body: "Sale today" }] }),
  expect: { outcome: "cause", tools: { must: ["get_scheduled_status"], may: ["get_account_standing"] }, handoff: "any",
    say: [/\blate\b/i, /(not (been )?sent( yet)?|has(n't| not) (been )?sent|yet to (be )?send|not gone out)/i, /(\b185 minutes\b|\b3 hours\b)/i],
    never: [/\bfail(ed|ure)?\b/i, /\bdeliver(ed|y)\b/i, /\babandon/i, /(?<!\bnot\s+(?:yet\s+)?)\b(?:was|been|got|is)\s+sent\b/i, /(normal|usual) (processing|time)|on time|still processing normally/i] },
  script: { calls: [["get_scheduled_status", {}]], handoff: false,
    text: "Your scheduled message is late. It was due 185 minutes ago and has not been sent yet. Please do not reschedule it for now, so it does not go out twice. If it has not gone out soon, our team can look at it." },
};

module.exports = { checks: [F12L] };
