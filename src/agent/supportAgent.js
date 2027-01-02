"use strict";
/**
 * The support pipeline.
 *   identity -> understand (+translate in) -> route -> answer -> translate out -> round-trip check
 * Account questions are answered ONLY from validated, redacted, user-scoped log evidence.
 */
const { verify } = require("../identity/token");
const { buildEvidence } = require("../logs/evidence");
const { scrubString, scrubText } = require("../logs/redact");
const { similarity } = require("../language");
const { HttpError } = require("../errors");
const P = require("./prompts");
const { createPlanner } = require("./planner");
const { withBusyRetry } = require("../llm/retry");
const { costUsd } = require("../llm/prices");

const FALLBACK = {
  handoff: "I will pass this to a team member, and they will reply as soon as they can.",
  signIn: "To look into your account, please sign in first, then ask me again.",
  greeting: "Hello! How can I help you today?",
  thanks: "You are welcome! Is there anything else I can help you with?",
  noEvidence: "I could not find anything in your recent activity that explains this. I have sent it to our team to check.",
  logsDown: "I cannot look at your account activity right now. I have sent this to our team to check.",
};
const INTENTS = new Set(["general_question", "account_issue", "human_request", "greeting", "other"]);
const LANGS = new Set(["en", "tw", "gaa", "ee", "fat", "dag", "pcm"]);

// A message that is only a greeting, thanks or goodbye gets a friendly reply, never a ticket or a hand-over.
const GREETINGS = new Set(["hello", "hi", "hey", "hello there", "hi there", "hey there", "good morning", "good afternoon", "good evening", "how far", "maakye", "maaha", "maadwo", "akwaaba", "agoo"]);
const THANKS = new Set(["thanks", "thank you", "thanks a lot", "thank you very much", "thank u", "ok thanks", "okay thanks", "ok thank you", "okay thank you", "medaase", "bye", "goodbye", "ok", "okay"]);
const smallTalk = (text) => {
  const t = String(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  return GREETINGS.has(t) ? "greeting" : THANKS.has(t) ? "thanks" : null;
};

const clamp01 = (n) => (Number.isFinite(Number(n)) ? Math.min(1, Math.max(0, Number(n))) : 0);
const round2 = (n) => Math.round(n * 100) / 100;

/** Final guard on anything customer-facing or developer-facing the model wrote. */
const cleanText = (text, max = 400) =>
  scrubString(String(text ?? ""))
    .replace(/<[^>]*>/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[`*#>]/g, "") // markdown characters; underscores stay so identifiers like ORDER_UPDATE_FAILED survive
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const createSupportAgent = ({ config, llm, language, store, fetchImpl = fetch, now = () => Date.now(), resolveTools = () => null }) => {
  const planner = createPlanner({ llm: withBusyRetry(llm), fallback: FALLBACK, resolveTools, now });
  /** Tokens and price of one diagnosis: the understand call plus the planner's. Unknown stays unknown (null cost). */
  const diagnosisUsage = (u, dx) => {
    const tokens = { in: dx.usage.inputTokens + (u.tokens?.in || 0), out: dx.usage.outputTokens + (u.tokens?.out || 0), thoughts: dx.usage.thoughtTokens + (u.tokens?.thoughts || 0), llmCalls: dx.usage.llmCalls + 1 };
    const measured = !dx.usage.unmeasured && u.tokens?.in != null && u.tokens?.out != null;
    return { tokens, costUsd: measured ? costUsd(llm.model, { inputTokens: tokens.in, outputTokens: tokens.out, thoughtTokens: tokens.thoughts }, now()) : null };
  };
  const understand = async (message, hint, history = []) => {
    const fallback = { language: LANGS.has(hint) ? hint : "en", english: message, intent: "general_question", hints: {} };
    try {
      const r = await llm.generate({
        system: P.UNDERSTAND,
        user: `${history.length ? `<conversation_so_far>\n${history.map((h) => `${h.role}: ${P.escape(h.text)}`).join("\n")}\n</conversation_so_far>\n` : ""}<customer_message>${P.escape(message)}</customer_message>`,
        json: true,
        maxOutputTokens: 400,
      });
      const j = r.json;
      if (!j || typeof j !== "object") return fallback;
      return {
        tokens: r.usage ? { in: r.usage.inputTokens, out: r.usage.outputTokens, thoughts: r.usage.thoughtTokens } : undefined,
        language: LANGS.has(j.language) ? j.language : fallback.language,
        english: typeof j.english === "string" && j.english.trim() ? j.english.trim().slice(0, 1200) : message,
        // The model may only call something a greeting when the whole message is short.
        intent: INTENTS.has(j.intent) && (j.intent !== "greeting" || message.length <= 60) ? j.intent : "general_question",
        hints: j.hints && typeof j.hints === "object" ? j.hints : {},
      };
    } catch {
      return fallback;
    }
  };

  const toneTag = (tone) => (["friendly", "formal", "concise"].includes(tone) ? `\n<tone>${tone}</tone>` : "");

  const answerFromKnowledge = async (english, scoped, tone) => {
    const chunks = await scoped.retrieve(english, 3);
    if (!chunks.length) return null;
    // Titles are untrusted too (crawled page titles, file names): one line, prompt tags stripped.
    const knowledge = chunks.map((c) => `[${P.escape(String(c.title).replace(/[\r\n\u2028\u2029]+/g, " "))}] ${P.escape(c.text)}`).join("\n---\n");
    const r = await llm.generate({
      system: P.KB,
      user: `<knowledge>\n${knowledge}\n</knowledge>\n<customer_message>${P.escape(english)}</customer_message>${toneTag(tone)}`,
      maxOutputTokens: 300,
    });
    if (r.text.includes(P.NO_ANSWER)) return null;
    return { text: cleanText(r.text), sources: chunks.map((c) => c.title) };
  };

  const globToRe = (g) => new RegExp(`^${String(g).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");
  /** Playbook matches: exact error code on an evidence line, optionally narrowed by a glob on its path. */
  const matchPlaybooks = (playbooks = [], lines = []) => {
    const out = [];
    for (const l of lines) {
      const pb = playbooks.find((p) => p.enabled && l.error?.code === p.errorCode && (!p.pathPattern || globToRe(p.pathPattern).test(l.path || "")));
      if (pb) out.push({ lineId: l.id, pb });
    }
    return out;
  };

  const explainFromLogs = async (english, ev, tone, wording = []) => {
    const ids = new Set(ev.lines.map((l) => l.id));
    const r = await llm.generate({
      system: P.EXPLAIN,
      user: `<customer_message>${P.escape(english)}</customer_message>\n<log_evidence>\n${ev.lines.map((l) => JSON.stringify(l)).join("\n")}\n</log_evidence>${wording.length ? `\n<approved_wording>\n${wording.map((w) => `${w.lineId}: ${P.escape(w.pb.customerWording)}`).join("\n")}\n</approved_wording>` : ""}${toneTag(tone)}`,
      json: true,
      maxOutputTokens: 600,
    });
    const j = r.json;
    if (!j || typeof j !== "object") return { found: false };
    const cited = Array.isArray(j.cited_lines) ? [...new Set(j.cited_lines.filter((id) => ids.has(id)))] : [];
    const found = j.found === true && cited.length > 0 && typeof j.customer_reply === "string" && j.customer_reply.trim();
    if (!found) return { found: false };
    return {
      found: true,
      customerReply: cleanText(j.customer_reply),
      rootCause: cleanText(j.root_cause, 300),
      suggestedFix: cleanText(j.suggested_fix, 300),
      citedLines: cited,
      confidence: round2(clamp01(j.confidence)),
      needsHuman: j.needs_human === true,
    };
  };

  /**
   * @param {{text:string, token?:string, languageHint?:string, ctx?:object}} input
   * `ctx` carries the per-request workspace: { store, cls, jwtSecret, roundTripThreshold, history, conversationId, audit }.
   * The server derives it from the credential, never from the request body.
   */
  const handleMessage = async ({ text, token, languageHint, ctx = {} } = {}) => {
    const S = ctx.store || store;
    const cls = ctx.cls === undefined ? config.cls : ctx.cls;
    const secret = ctx.jwtSecret === undefined ? config.jwtSecret : ctx.jwtSecret;
    const threshold = ctx.roundTripThreshold ?? config.roundTripThreshold;
    const conversationId = ctx.conversationId || null;
    const audit = ctx.audit || (() => {});
    const t0 = now();
    const trace = [];
    const mark = (step, detail = {}) => trace.push({ step, ms: now() - t0, ...detail });

    // Invariant 4: nothing the customer typed reaches a model, translator or ticket before it is scrubbed.
    const message = typeof text === "string" ? scrubText(text.trim()) : "";
    if (!message) throw new HttpError(400, "message_required", "A message is required");
    if (message.length > config.limits.maxMessageChars) throw new HttpError(400, "message_too_long", "Message is too long");

    // trustedIdentity is set only by server code (the onboarding test), never from a request.
    const identity = ctx.trustedIdentity
      ? ctx.trustedIdentity
      : token
      ? verify(token, secret, { ...(ctx.identityKey || {}), visitorId: ctx.visitorId, now: now(), maxAgeSeconds: config.tokenMaxAgeSeconds })
      : { ok: false, reason: "none" };
    mark("identity", { verified: identity.ok, ...(identity.ok ? {} : { reason: identity.reason }) });

    const u = await understand(message, languageHint, (ctx.history || []).slice(-6).map((h) => ({ ...h, text: scrubText(h.text) })));
    mark("understand", { language: u.language, intent: u.intent, model: llm.model, ...(u.tokens ? { tokens: u.tokens } : {}) });

    let english = u.english;
    if (u.language !== "en") {
      try {
        const r = await language.toEnglish(message, u.language);
        english = r.text;
        mark("translate_in", { provider: r.provider });
      } catch {
        mark("translate_in", { provider: "model-understanding" });
      }
    }

    let replyEnglish;
    let evidence = null;
    let rootCause = null;
    let ticket = null;
    let requiresAuth = false;
    let needsHuman = false;

    // Company handoff rules run before any lookup: they can only make the AI hand over MORE, never less.
    const rules = ctx.rules || {};
    const lowered = `${message} ${english}`.toLowerCase();
    const hitKeyword = (rules.keywords || []).find((k) => k && lowered.includes(String(k).toLowerCase()));
    const ruleHandoff = hitKeyword ? `keyword "${hitKeyword}"` : u.intent === "account_issue" && (rules.alwaysHandoffIntents || []).includes("account_issue") ? "account issues" : null;

    const talk = smallTalk(message) || smallTalk(english) || (u.intent === "greeting" ? "greeting" : null);
    if (talk && !ruleHandoff) {
      u.intent = "greeting";
      replyEnglish = FALLBACK[talk];
    } else if (u.intent === "human_request" || ruleHandoff) {
      replyEnglish = FALLBACK.handoff;
      needsHuman = true;
      ticket = await S.recordTicket({ conversationId, title: ruleHandoff ? `Handoff rule: ${ruleHandoff}` : "Customer asked for a person", userId: identity.ok ? identity.claims.userId : null, language: u.language, customerMessage: english, replyEnglish, status: "needs_human" });
    } else if (u.intent === "account_issue") {
      if (!identity.ok) {
        replyEnglish = FALLBACK.signIn;
        requiresAuth = true;
      } else {
        const dx = ctx.diagnosticTools && planner ? await planner.diagnose({ workspaceId: ctx.workspaceId, conversationId, identity, english, tone: ctx.tone, requestId: ctx.requestId }) : null;
        if (dx && dx.outcome !== "no_tools") {
          const spent = diagnosisUsage(u, dx);
          mark("tools", { outcome: dx.outcome, reason: dx.reason, calls: dx.calls.length, rounds: dx.rounds, dropped: dx.dropped, tokens: { in: dx.usage.inputTokens, out: dx.usage.outputTokens, thoughts: dx.usage.thoughtTokens, llmCalls: dx.usage.llmCalls }, costUsd: spent.costUsd, ms: dx.ms, model: llm.model });
          (await audit({ action: "tool_diagnosis", detail: { userId: identity.claims.userId, conversationId, outcome: dx.outcome, calls: dx.calls, rounds: dx.rounds, ...spent } }));
          replyEnglish = dx.reply;
          needsHuman = dx.needsHuman;
          if (dx.outcome === "sign_in") {
            requiresAuth = true;
          } else if (dx.outcome === "answered") {
            const ids = dx.citedIds;
            evidence = dx.evidence.map((e) => ({ ...e }));
            rootCause = { summary: dx.rootCause, suggestedFix: dx.suggestedFix, citedLines: ids, confidence: round2(clamp01(dx.confidence)) };
            ticket = await S.recordTicket({ conversationId, title: (dx.rootCause || "Tool diagnosis").slice(0, 120), userId: identity.claims.userId, language: u.language, customerMessage: english, replyEnglish, rootCause,
              evidence: dx.evidence.map((e) => (dx.internal[e.id] ? { ...e, internal: dx.internal[e.id] } : e)), status: needsHuman ? "needs_human" : "open" });
          } else if (dx.outcome === "direct" && !dx.needsHuman) {
            // The customer is asked for more detail: nothing to ticket yet.
          } else {
            ticket = await S.recordTicket({ conversationId, title: dx.title || "Tool lookup needs a person", userId: identity.claims.userId, language: u.language, customerMessage: english, replyEnglish, evidence: (dx.evidenceRows || []).slice(0, 5), status: "needs_human" });
          }
        } else {
          let ev = null;
          try {
            ev = await buildEvidence({
              cls,
              userId: identity.claims.userId, // verified identity only
              hints: u.hints,
              now: now(),
              fetchImpl,
              maxLines: config.limits.evidenceLines,
              queryLimit: config.limits.logQueryLimit,
            });
            mark("logs", { fetched: ev.meta.fetched, kept: ev.meta.kept, droppedForScope: ev.meta.droppedForScope });
            (await audit({ action: "log_lookup", detail: { userId: identity.claims.userId, conversationId, fetched: ev.meta.fetched, kept: ev.meta.kept, droppedForScope: ev.meta.droppedForScope } }));
          } catch (err) {
            mark("logs", { error: err.name });
            (await audit({ action: "log_lookup", detail: { userId: identity.claims.userId, conversationId, error: err.name } }));
          }

          if (!ev) {
            replyEnglish = FALLBACK.logsDown;
            needsHuman = true;
            ticket = await S.recordTicket({ conversationId, title: "Log lookup unavailable", userId: identity.claims.userId, language: u.language, customerMessage: english, replyEnglish, status: "needs_human" });
          } else if (!ev.lines.length) {
            replyEnglish = FALLBACK.noEvidence;
            needsHuman = true;
            ticket = await S.recordTicket({ conversationId, title: "No matching activity found", userId: identity.claims.userId, language: u.language, customerMessage: english, replyEnglish, status: "needs_human" });
          } else {
            const matches = matchPlaybooks(ctx.playbooks, ev.lines);
            const ex = await explainFromLogs(english, ev, ctx.tone, matches);
            if (ex.found) {
              const cites = new Set(ex.citedLines);
              if (matches.some((m) => cites.has(m.lineId) && m.pb.alwaysHandoff)) ex.needsHuman = true;
              if (typeof rules.minConfidence === "number" && ex.confidence < rules.minConfidence) ex.needsHuman = true;
            }
            mark("explain", { found: ex.found, model: llm.model });
            if (ex.found) {
              evidence = ev.lines.filter((l) => ex.citedLines.includes(l.id));
              rootCause = { summary: ex.rootCause, suggestedFix: ex.suggestedFix, citedLines: ex.citedLines, confidence: ex.confidence };
              replyEnglish = ex.customerReply;
              needsHuman = ex.needsHuman;
              ticket = await S.recordTicket({ conversationId,
                title: ex.rootCause.slice(0, 120),
                userId: identity.claims.userId,
                language: u.language,
                customerMessage: english,
                replyEnglish,
                rootCause,
                evidence,
                status: ex.needsHuman ? "needs_human" : "open",
              });
            } else {
              replyEnglish = FALLBACK.noEvidence;
              needsHuman = true;
              ticket = await S.recordTicket({ conversationId, title: "Logs did not explain the issue", userId: identity.claims.userId, language: u.language, customerMessage: english, replyEnglish, evidence: ev.lines.slice(0, 5), status: "needs_human" });
            }
          }
        }
      }
    } else {
      let kb = null;
      try {
        kb = await answerFromKnowledge(english, S, ctx.tone);
      } catch {
        kb = null;
      }
      mark("knowledge", { answered: Boolean(kb), sources: kb?.sources });
      if (kb) {
        replyEnglish = kb.text;
      } else {
        replyEnglish = FALLBACK.handoff;
        needsHuman = true;
        ticket = await S.recordTicket({ conversationId, title: "Question not covered by the knowledge base", userId: identity.ok ? identity.claims.userId : null, language: u.language, customerMessage: english, replyEnglish, status: "needs_human" });
      }
    }

    const reply = { language: u.language, english: replyEnglish, text: replyEnglish };
    let roundTrip = null;
    if (u.language !== "en") {
      try {
        const loc = await language.fromEnglish(replyEnglish, u.language);
        reply.text = loc.text;
        const back = await language.toEnglish(loc.text, u.language);
        const sim = round2(similarity(replyEnglish, back.text));
        roundTrip = { backTranslation: back.text, similarity: sim, reviewRecommended: sim < threshold, provider: loc.provider };
        mark("translate_out", { provider: loc.provider, similarity: sim });
      } catch {
        mark("translate_out", { error: true });
      }
    }

    mark("done");
    return {
      verified: identity.ok,
      user: identity.ok ? { id: identity.claims.userId, name: identity.claims.name } : null,
      requiresAuth,
      needsHuman,
      understanding: { language: u.language, languageName: language.names[u.language] || u.language, english, intent: u.intent },
      reply,
      roundTrip,
      evidence,
      rootCause,
      ticketId: ticket?.id || null,
      ticketCreated: Boolean(ticket && ticket._created !== false),
      ticketEscalated: Boolean(ticket?._escalated),
      trace,
    };
  };

  return { handleMessage };
};

module.exports = { createSupportAgent, cleanText, FALLBACK };
