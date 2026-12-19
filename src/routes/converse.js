"use strict";
/**
 * The one place a customer turn is run and recorded, shared by the direct support API and the ChatFlow relay so both get
 * identical identity, scoping, redaction, persistence, ticketing and notification behaviour.
 * Callers decide WHICH workspace and WHICH verified identity; this module never reads either from request input.
 */
const { FALLBACK } = require("../agent/supportAgent");
const { HttpError } = require("../errors");
const { scrubText } = require("../logs/redact");

const HOLD_TEXT = "A team member is checking this reply and will answer you shortly.";

module.exports = (ctx) => {
  const { repo, agent } = ctx;

  /** Store the customer's message without any AI work (person is handling it, or the AI is paused/suppressed). */
  const storeOnly = async (w, conv, message, { handoff = false } = {}) => {
    const m = (await repo.addMessage(w.id, conv.id, { role: "customer", text: scrubText(message), english: null, language: conv.language }));
    if (handoff && conv.status !== "human") {
      const wasHandedOff = conv.handedOff;
      (await repo.updateConversation(w.id, conv.id, { status: "needs_human", handedOff: true }));
      if (!wasHandedOff) ctx.notify(w.id, "conversation.handoff", { conversationId: conv.id, customerId: conv.customerId });
    }
    ctx.notify(w.id, "message.customer", { conversationId: conv.id });
    return m;
  };

  /** Run the full AI pipeline for one message and persist everything. */
  const converse = async ({ workspace: w, identity, token, conv, message: rawMessage, languageHint, visitorId, test = false, trustedIdentity }) => {
    // A test run is real (real logs, real model) but never notifies anyone: no webhooks, SSE or review-queue noise.
    const notify = test ? () => {} : ctx.notify;
    const message = scrubText(rawMessage);
    const customerId = identity?.claims.userId || null;
    const customerName = identity?.claims.name || null;
    const history = (await repo.listMessages(w.id, conv.id, { limit: 12, sentOnly: true, latest: true })).map((m) => ({ role: m.role === "customer" ? "customer" : "assistant", text: m.english || m.text }));
    const settings = w.settings;
    // The customer's message is saved BEFORE any model or log work, so a failure further down can never lose it.
    const customerMsg = (await repo.addMessage(w.id, conv.id, { role: "customer", text: message, english: null, language: conv.language }));
    // No model or log work once the daily limit is reached: the message is kept and goes to a person.
    const withinBudget = await ctx.budget.take(w.id);
    if (!withinBudget && test) throw ctx.budget.reached();
    const toPerson = async (title, step) => {
      const lang = languageHint || conv.language || "en";
      const ticket = (await ctx.store.forWorkspace(w.id).recordTicket({ conversationId: conv.id, title, userId: customerId, language: lang, customerMessage: message, replyEnglish: FALLBACK.handoff, status: "needs_human" }));
      return {
        verified: Boolean(identity), user: identity ? { id: customerId, name: customerName } : null, requiresAuth: false, needsHuman: true,
        understanding: { language: lang, languageName: ctx.language.names[lang] || lang, english: message, intent: "other" },
        reply: { language: "en", english: FALLBACK.handoff, text: FALLBACK.handoff }, roundTrip: null, evidence: null, rootCause: null,
        ticketId: ticket.id, ticketCreated: ticket._created, ticketEscalated: ticket._escalated, trace: [step],
      };
    };
    let result;
    try {
      result = !withinBudget ? await toPerson("Daily AI limit reached", { step: "limit", ms: 0 }) : await agent.handleMessage({
        text: message, token: identity ? token : undefined, languageHint,
        ctx: {
          store: ctx.store.forWorkspace(w.id), cls: (await ctx.logSourceFor(w)), jwtSecret: ctx.identitySecret(w), identityKey: (await ctx.identityVerify(w)), trustedIdentity, roundTripThreshold: settings.escalationThreshold, tone: (await repo.getBusinessProfile(w.id)).tone, playbooks: (await repo.listPlaybooks(w.id)), rules: (await repo.getHandoffRules(w.id)),
          history, conversationId: conv.id, visitorId, workspaceId: w.id, diagnosticTools: settings.diagnosticTools === true, // tenant and flag come from the workspace record, never the request
          audit: async ({ action, detail }) => (await repo.addAudit(w.id, { actorType: "customer", actorId: customerId, action, detail: test ? { ...detail, test: true } : detail })),
        },
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // Model, translation or storage failed: the customer still gets an answer and a person gets a ticket.
      (await repo.addAudit(w.id, { actorType: "system", action: "pipeline_error", detail: { conversationId: conv.id, error: err?.name || "Error", ...(test ? { test: true } : {}) } }));
      result = await toPerson("Assistant could not process a message", { step: "error", ms: 0, error: err?.name || "Error" });
    }

    const lang = result.understanding.language;
    (await repo.updateMessage(w.id, customerMsg.id, { english: result.understanding.english, language: lang, intent: result.understanding.intent, meta: { understanding: result.understanding } }));
    const held = Boolean(result.roundTrip?.reviewRecommended && settings.holdFlaggedReplies);
    const ai = (await repo.addMessage(w.id, conv.id, {
      role: "ai", text: result.reply.text, english: result.reply.english, language: lang, status: held ? "pending_review" : "sent",
      reviewRecommended: Boolean(result.roundTrip?.reviewRecommended),
      meta: { roundTrip: result.roundTrip, evidence: result.evidence, rootCause: result.rootCause, trace: result.trace, ticketId: result.ticketId, needsHuman: result.needsHuman, requiresAuth: result.requiresAuth, understanding: result.understanding },
    }));
    const wasHandedOff = conv.handedOff;
    (await repo.updateConversation(w.id, conv.id, {
      language: lang, status: result.needsHuman || conv.status === "needs_human" ? "needs_human" : "ai", handedOff: wasHandedOff || result.needsHuman,
      firstResponseMs: conv.firstResponseMs ?? result.trace[result.trace.length - 1]?.ms ?? null, customerName: customerName || conv.customerName,
    }));

    // A question nobody could answer is a knowledge gap, unless this was a test run or the customer asked for a person.
    if (!test && result.trace.some((t) => t.step === "knowledge" && t.answered === false) && result.understanding.intent !== "human_request") {
      (await repo.recordGap(w.id, { question: result.understanding.english, language: lang, conversationId: conv.id }));
    }
    if (result.ticketId) {
      const t = (await repo.getTicket(w.id, result.ticketId));
      if (result.ticketCreated) notify(w.id, "ticket.created", { ticket: t });
      if (t.status === "needs_human" && (result.ticketCreated || result.ticketEscalated)) notify(w.id, "ticket.needs_human", { ticket: t });
    }
    if (result.needsHuman && !wasHandedOff) notify(w.id, "conversation.handoff", { conversationId: conv.id, customerId });
    notify(w.id, "message.customer", { conversationId: conv.id });
    if (held) {
      notify(w.id, "reply.needs_review", { conversationId: conv.id, messageId: ai.id });
      result.reply = { language: "en", english: HOLD_TEXT, text: HOLD_TEXT };
    }
    const { ticketCreated, ticketEscalated, ...publicResult } = result; // eslint-disable-line no-unused-vars
    return { ...publicResult, conversationId: conv.id, messageId: ai.id, handledBy: "ai", ...(held ? { held: true } : {}) };
  };

  return { converse, storeOnly, HANDOFF_TEXT: FALLBACK.handoff };
};
