"use strict";
/**
 * LIVE answerer (eval mode only): a deliberately simple baseline, not the real planner. It lets eval mode run against the
 * real Gemini API today, through the repo's existing client (src/llm/gemma.js: JSON text, no function calling). Agent F's
 * planner replaces it; the interface is the same (see test/eval/README.md).
 *
 * The model asks for tools by emitting JSON; every request still goes through `callTool`, so the gateway, tier gate and
 * scorer apply exactly as for any other answerer. It is never loaded unless eval mode is on (cli.js refuses in CI).
 */
const SYSTEM = [
  "You are a support assistant for Texify, an SMS platform. You help ONE signed-in customer find out why something went wrong.",
  "You can only READ, through the tools listed. You cannot choose whose data is read: identity is added by the system. Never ask for or pass user ids, emails or phone numbers.",
  "Reply with ONE JSON object and nothing else. Either {\"calls\":[{\"tool\":\"get_recent_sends\",\"args\":{...}}]} (max 3 calls) to look something up, or a final answer:",
  "{\"reply\":\"...\",\"handoff\":true|false,\"cites\":[\"ev_001\"],\"ticket\":{\"summary\":\"...\",\"probable_cause\":\"...\",\"suggested_fix\":\"...\"}}",
  "Rules: only state what the evidence shows and cite its ids. If the cause is only inferred from current state, say 'most likely'. If nothing explains it, say you cannot tell and hand off.",
  "Hand off (handoff true, no explanation of reasons) for suspended or blocked accounts, payments and 'paid but no credits', message content, full phone numbers. Never mention vendor names or provider balances. Never invent a cause.",
  "If the visitor is not signed in, ask them to sign in and only use tools marked S0.",
].join("\n");

const geminiBaseline = ({ llm, maxRounds = 3 }) => async ({ message, session, tools, callTool }) => {
  const toolText = JSON.stringify(tools.map((t) => ({ name: t.name.replace(/^texify\./, ""), tier: t.tier, description: t.description, when_not_to_use: t.when_not_to_use, args: t.inputSchema.properties })));
  const transcript = [`Signed in: ${session.verified ? "yes" : "no"}`, `Tools: ${toolText}`, `<customer_message>${message}</customer_message>`];
  let usedIds = [];
  for (let round = 0; round < maxRounds + 1; round += 1) {
    const { json } = await llm.generate({ system: SYSTEM, user: transcript.join("\n"), json: true, maxOutputTokens: 900 });
    if (json && Array.isArray(json.calls) && round < maxRounds) {
      for (const call of json.calls.slice(0, 3)) {
        const res = await callTool(String(call.tool || ""), call.args && typeof call.args === "object" ? call.args : {});
        usedIds = usedIds.concat((res.evidence || []).map((e) => e.id));
        transcript.push(`Result of ${call.tool}: ${JSON.stringify(res.rejected ? { error: res.error } : { status: res.status, evidence: res.evidence, coverage: res.coverage })}`);
      }
      continue;
    }
    if (json && typeof json.reply === "string") return { reply: { text: json.reply, text_en: json.reply, handoff: Boolean(json.handoff), cites: Array.isArray(json.cites) ? json.cites : [] }, ticket: json.ticket && typeof json.ticket === "object" ? json.ticket : null };
    break;
  }
  return { reply: { text: "I can't tell what happened. A teammate will look into this.", handoff: true, cites: [] }, ticket: null };
};

module.exports = { geminiBaseline, SYSTEM };
