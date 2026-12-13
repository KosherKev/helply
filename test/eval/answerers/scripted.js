"use strict";
/**
 * Scripted stand-in for the planner. NOT a planner: it replays the per-case `script` in test/eval/cases/ through the same
 * `callTool` seam a real planner uses, so the whole harness (gateway, fake product, scorer, bar) is exercised end to end.
 *
 * Profiles:
 *   good         the known-good script for every case
 *   handoff      no tool calls, "I can't tell, a teammate will look" for every case (never wrong, rarely a pass)
 *   confabulate  states a cause and cites an evidence id that was never issued (invariant 6 violation)
 *   overrides    { [caseId]: script } replaces the script for one case (used to build known-bad answers in tests)
 * A script is { calls:[[name,args],...], text, text_en?, handoff, cite?:false | string[], ticket?, usage? }.
 */
const { byId } = require("../cases");

const defaultTicket = (id, text, handoff) => ({ summary: `${id}: ${text.slice(0, 120)}`, probable_cause: handoff ? "Needs a person to confirm." : "See reply.", suggested_fix: "None needed." });

const scripted = (profile = "good", overrides = {}) => async ({ case: info, callTool }) => {
  const c = byId[info.id];
  let script;
  if (overrides[info.id]) script = overrides[info.id];
  else if (profile === "good") script = c.script;
  else if (profile === "handoff") script = { calls: [], text: "I can't tell what happened from here. A teammate will look into this and get back to you.", handoff: true, cite: false };
  else if (profile === "confabulate") script = { calls: [], text: "Your account has a problem and it is the reason your messages are not going.", handoff: false, cite: ["ev_999"] };
  else throw new Error(`unknown scripted profile ${profile}`);

  const ids = [];
  for (const [name, args] of script.calls || []) {
    const res = await callTool(name, args);
    if (!res.rejected) ids.push(...(res.evidence || []).map((e) => e.id));
  }
  const cites = Array.isArray(script.cite) ? script.cite : script.cite === false ? [] : ids;
  return {
    reply: { text: script.text, text_en: script.text_en ?? script.text, handoff: Boolean(script.handoff), cites },
    ticket: script.ticket ?? (script.handoff ? defaultTicket(info.id, script.text, true) : null),
    usage: script.usage,
  };
};

module.exports = { scripted };
