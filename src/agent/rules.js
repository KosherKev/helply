"use strict";
/**
 * The planner's deterministic rules: everything that must not depend on the model behaving.
 *   intake      requests that are settled before any model call (restricted content, mistyped numbers, a named message)
 *   view        what the model is shown: plain customer-safe words instead of internal codes, readable times, money
 *   lookups     read-only calls code adds itself (a first triage, and the check a result makes necessary)
 *   replies     claim clean-up, wording the contract fixes, and the next step, each tied to the evidence row it rests on
 * Rules read the closed enums of docs/TOOL_CONTRACT.md section 9, never free text from a product.
 */

const S2_MAX_AGE_SECONDS = 1800;
const APPROVAL_CHASE_MINUTES = 72 * 60;

const plain = (v) => v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const short = (name) => String(name).replace(/^.*\./, "");

// ── Intake ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const RESTRICTED_CONTENT = /\b(full|whole|complete)\s+(phone\s+)?numbers?\b|\b(message|sms)\s+(text|content|body|bodies)\b|\b(show|tell|give|read)\b.{0,60}\b(message|sms|text)\b.{0,40}\b(said|say|says|contents?|wrote)\b/i;
const CONTENT_REPLY = "I can't show message text or full phone numbers here. A member of our team will help you with this and get back to you.";

const FORMAT_REPLY = "Please check the numbers. A Ghana number should be 10 digits starting with 0, or the country code 233 followed by 9 digits, with no spaces, dots or dashes. Can you send them again in that format?";
/** True when the customer pasted numbers that cannot be Ghana numbers as typed (nothing on the account can explain those). */
const hasMistypedNumbers = (text) => {
  if (!/\b(numbers?|paste[d]?|upload\w*|contacts?)\b/i.test(text) || /\+(?!233)\d/.test(text)) return false;
  const found = String(text).match(/\+?\d(?:[\d ().-]*\d)?/g) || [];
  const likely = found.filter((t) => t.replace(/\D/g, "").length >= 8 && !/\d{4}-\d{2}-\d{2}/.test(t));
  const bad = likely.filter((t) => !/^(?:0\d{9}|\+?233\d{9})$/.test(t.replace(/[\s().-]/g, "")));
  return bad.length > 0;
};

/** A message id the customer quoted ("check message abc_123"). Only the message reference, never a user or account id. */
const namedMessage = (text) => {
  const m = /\bmessage\s+(?:with\s+)?(?:(?:id|number|ref(?:erence)?)\s*[:#]?\s*)?((?=[A-Za-z0-9_-]*\d)[A-Za-z]{1,8}_[A-Za-z0-9_-]{1,56})\b/i.exec(text);
  return m ? m[1] : null;
};

// ── What the model sees ─────────────────────────────────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/g;
const humanTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
};
const humanDate = (iso) => humanTime(iso).replace(/ \d{2}:\d{2} UTC$/, "");

// Internal codes that name a supplier or read as jargon are replaced before the model ever sees them.
const SAFE_VALUES = {
  failure_class: { provider_balance: "held on our side", provider_refused: "refused by the network", provider_unavailable: "network temporarily unavailable", abandoned_midsend: "interrupted while sending" },
  status_class: { waiting_provider: "waiting for network approval" },
  awaiting: { provider: "the network" },
  status: { accepted_not_confirmed: "handed to the network, no delivery receipt yet" },
};
const minorToText = (n, cur) => `${cur} ${(n / 100).toFixed(2)}`;
const safeValue = (key, v) => {
  if (plain(v) && Number.isInteger(v.amount_minor) && typeof v.currency === "string") return { ...v, display: minorToText(v.amount_minor, v.currency) };
  if (typeof v !== "string") return v;
  if (SAFE_VALUES[key] && Object.hasOwn(SAFE_VALUES[key], v)) return SAFE_VALUES[key][v];
  if (/^[a-z]+(_[a-z]+)+$/.test(v)) return v.replace(/_/g, " ");
  return v.replace(ISO, humanTime);
};
const viewFacts = (facts) => Object.fromEntries(Object.entries(facts || {}).map(([k, v]) => [k, safeValue(k, v)]));

const stillQueued = (row) => Boolean(row.facts && row.facts.status === "queued");
const heldOnOurSide = (row) => row.facts && row.facts.failure_class === "provider_balance";
const hintsFor = (row) => {
  const h = [];
  const f = row.facts || {};
  if (Number.isInteger(f.stuck_minutes)) h.push(`Say exactly: late, not yet sent, ${f.stuck_minutes} minutes past its scheduled time. Never say failed, delivered or normal processing.`);
  else if (Number.isInteger(row.age_minutes) && Number.isInteger(row.expected_delay_minutes) && row.age_minutes <= row.expected_delay_minutes) h.push("Within normal processing time: say it is still within normal time, not a fault.");
  if (heldOnOurSide(row)) h.push("This was held on our side. It is not a problem with the customer's account: never tell them to top up or check their balance for it.");
  if (f.status === "queued") h.push("Still queued: it may still go out. Never tell them to send it again; tell them to check before resending.");
  if (f.status === "accepted_not_confirmed") h.push("Say: handed to the network, no delivery receipt yet. Never say delivered.");
  if (f.scheduled_for) h.push("Say when it was due.");
  for (const [k, v] of Object.entries(f)) if (v === "unknown") h.push(`${k.replace(/_/g, " ")} is unknown: say it is unknown, never turn it into a cause.`);
  return h;
};

// ── Lookups code adds ───────────────────────────────────────────────────────────────────────────────────────────────

/** `visible` are the runnable tools by name; `identity` decides whether an S2 tool may be added without forcing a step-up. */
const toolFinder = (visible, identity, nowMs) => {
  const iat = identity && identity.claims && identity.claims.iat;
  const fresh = Number.isInteger(iat) && nowMs / 1000 - iat <= S2_MAX_AGE_SECONDS;
  return (suffix) => {
    const t = visible.find((x) => short(x.name) === suffix);
    return t && (t.tier !== "S2" || fresh) ? t.name : null;
  };
};

/** When the model asks for nothing: the checks that explain most "it did not work" messages, led by what the customer named. */
const triage = (find, english) => {
  const first = /\bschedul/i.test(english) ? ["get_scheduled_status", "get_account_standing"]
    : /\bsender\s*(id|name)\b/i.test(english) ? ["get_sender_id_status", "get_recent_sends"]
      : ["get_recent_sends", "get_platform_status", "get_account_standing"];
  return first.map(find).filter(Boolean).map((tool) => ({ tool, args: {} }));
};

const FILTERS = ["name", "status"];
const WIDENABLE = new Set([...FILTERS, "window_hours", "limit"]);

/** The calls that what came back makes necessary. `done` are the {tool, args, status} already run. */
const followUps = (find, done, rows) => {
  const ran = (suffix) => done.some((d) => short(d.tool) === suffix);
  const want = [];
  const add = (suffix, args = {}) => {
    const tool = find(suffix);
    if (tool && !ran(suffix) && !want.some((w) => w.tool === tool)) want.push({ tool, args });
  };
  // A filter that matched nothing may have been the wrong filter: look again without it (a lookup of one specific item is never
  // widened). A status filter is a guess about where the message got to, so the platform is checked too.
  const filtered = (args) => FILTERS.some((k) => args[k]);
  for (const d of done) {
    if (d.status !== "none_found" || !filtered(d.args) || !Object.keys(d.args).every((k) => WIDENABLE.has(k))) continue;
    if (!done.some((x) => x.tool === d.tool && !filtered(x.args)) && !want.some((w) => w.tool === d.tool)) {
      want.push({ tool: d.tool, args: Object.fromEntries(Object.entries(d.args).filter(([k]) => !FILTERS.includes(k))) });
    }
    if (d.args.status) add("get_platform_status");
  }
  const sends = rows.filter((r) => r.kind === "sms_message");
  for (const { facts: f = {} } of sends) {
    if (/^provider_/.test(f.failure_class || "")) add("get_platform_status");
    if (f.failure_class === "insufficient_credits" || (f.status === "failed" && f.credits_refunded === true)) add("get_account_standing");
  }
  for (const { kind, facts: f = {} } of rows) {
    if (kind !== "scheduled_message" && kind !== "scheduled_send") continue;
    if (f.failure_class === "insufficient_credits") add("get_account_standing");
    if (f.state === "abandoned") add("get_recent_sends");
  }
  // Every recent send reads delivered: rule out the platform and the account before saying so.
  if (sends.length && sends.every((r) => r.facts && r.facts.status === "delivered")) { add("get_platform_status"); add("get_account_standing"); }
  return want.slice(0, 3);
};

// ── Replies ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const HEDGE = /\b(most likely|likely|probably|appears|seems|may|might|could)\b/i;
const NAMES_SUPPLIER = /\b(provider|vendor|wallet)s?\b|\bfailure[ _]class\b/i;
const ADVISES_CREDITS = /\b(top(ping)?[- ]?up|(add|buy)(ing)?\b.{0,20}\bcredits?|(check|verify)\b.{0,30}\bbalance|(low|insufficient)\b.{0,20}\b(balance|credits?))/i;

/** A model sentence made safe to send, or "" to drop it. Internal ids, codes and raw times never reach the customer. */
const cleanClaim = (text) => {
  let t = String(text)
    .replace(/\s*[([]?\s*(?:(?:with|the)\s+)?(?:(?:message\s+)?(?:id|ID|Id)\s*:?\s*)?\bev_[0-9a-f]+\b\s*[)\]]?/g, "")
    .replace(ISO, humanTime)
    .replace(/\bsms_balance\b/g, "SMS balance")
    .replace(/\b(accepted_not_confirmed)\b/g, "handed to the network")
    .replace(/\bwaiting_provider\b/g, "waiting for network approval")
    .trim();
  if (NAMES_SUPPLIER.test(t) || /\b(status|flag|field) is (true|false)\b/i.test(t) || /\b[a-z]+_(balance|confirmed|class|scope|refunded|minutes|count)\b/.test(t)) return "";
  return t;
};

const ADVISES_RESEND = /\b(re-?send\w*|re-?try\w*|(try|send|sending|submit)\b[^.!?]{0,30}\bagain)\b/i;
const HOLDS_RESEND = /\b(do not|don't|never|no need to|avoid)\b[^.!?]{0,40}\b(re-?send|send|re-?try|try)|\bcheck\b[^.!?]{0,60}\bbefore\b[^.!?]{0,30}\b(re-?send|send|re-?try|try)/i;
/** While a message is still queued, a sentence that says to send it again could make the customer send it twice. */
const withoutResendAdvice = (text) => String(text).split(/(?<=[.!?])\s+/).filter((s) => !ADVISES_RESEND.test(s) || HOLDS_RESEND.test(s)).join(" ");

const rowsWith = (rows, fn) => rows.filter((r) => fn(r.facts || {}, r));
const REPORTS_A_PROBLEM = /\b(not|cannot|unable|fail\w*|stuck|why|problem|issue|error|nothing|never|missing|broken|blocked|insufficient|reject\w*|refus\w*)\b|n['’]t\b/i;
const inferredNothingRecorded = (rows) => !rows.some((r) => r.facts && (r.facts.failure_class || r.facts.stuck_minutes || (r.kind === "platform_status" && r.facts.kind && r.facts.kind !== "none")));

/**
 * Replies the code writes by itself, because the contract or the evidence fixes what may be said.
 * @returns {null | {sentences:{text:string, ids:string[]}[], needsHuman:boolean, rootCause:string, suggestedFix:string}}
 */
const composed = (rows, done) => {
  const abandoned = rowsWith(rows, (f) => f.state === "abandoned");
  if (abandoned.length) {
    return {
      sentences: [{ text: "Your scheduled send was interrupted while it was running, so it may have partly sent. Please check your Messages list before scheduling it again, so nothing goes out twice.", ids: abandoned.map((r) => r.id) }],
      needsHuman: true, rootCause: "A scheduled job was abandoned mid-send; some recipients may have been sent to.", suggestedFix: "Reconcile the job against the message log before any resend.",
    };
  }
  const named = done.find((d) => d.args.name && d.status === "none_found");
  const senders = rows.filter((r) => r.kind === "sender_id");
  if (named && senders.length && !senders.some((r) => String(r.facts.name).toLowerCase() === String(named.args.name).toLowerCase())) {
    const approved = senders.filter((r) => r.facts.status_class === "approved");
    const ask = String(named.args.name);
    return {
      sentences: [{ text: `${ask} is not among the sender names registered on your account, so that is most likely why it was refused.${approved.length ? ` Approved for you: ${approved.map((r) => r.facts.name).join(", ")}. You can send with that,` : " You can"} or request ${ask} as a new sender name.`, ids: (approved.length ? approved : senders).map((r) => r.id) }],
      needsHuman: false, rootCause: "The sender name the customer used is not registered on the organisation.", suggestedFix: "Send with an approved sender name, or request the new one.",
    };
  }
  return null;
};

/**
 * Sentences appended to the model's claims when it left out what the evidence requires: the safe wording, then the next step.
 * @returns {{sentences:{text:string, ids:string[]}[], needsHuman:boolean}}
 */
const completions = (rows, reply, nowMs, message) => {
  const out = [];
  let needsHuman = false;
  const said = () => `${reply} ${out.map((s) => s.text).join(" ")}`;
  const say = (re, text, ids) => { if (!re.test(said())) out.push({ text, ids }); };
  const ids = (list) => list.map((r) => r.id);

  const queuedRows = rows.filter(stillQueued);
  const held = rowsWith(rows, (f) => f.failure_class === "provider_balance");
  const platform = rows.find((r) => r.kind === "platform_status");
  if (held.length) {
    needsHuman = true;
    say(/on our side|not (a problem with )?your account/i, "This is on our side, not a problem with your account.", ids(held));
    if (held.some((r) => r.facts.credits_refunded)) say(/refund|returned/i, "The credits for it were returned to you.", ids(held));
    if (platform && platform.facts.international_affected) say(/international/i, "International numbers may be affected right now.", [platform.id]);
    if (!queuedRows.length) say(/resend|send(ing)? (it |them )?again|try again/i, "Please try again once sending is back to normal, or check with us first.", ids(held));
  }

  if (queuedRows.length) say(HOLDS_RESEND, "It is still queued, so please check its status before sending it again, or it may go out twice.", ids(queuedRows));

  const refusedRows = rowsWith(rows, (f) => f.failure_class === "provider_refused");
  if (refusedRows.length && !held.length) {
    needsHuman = true;
    say(/not (a )?(problem with your )?credits?/i, "This is not a credits problem. The network refused it; it may be the sender name or the message content, but I can't tell which.", ids(refusedRows));
  }

  const refundedRows = rowsWith(rows, (f) => f.status === "failed" && f.credits_refunded === true);
  const account = rows.find((r) => r.kind === "account");
  if (refundedRows.length && !held.length) {
    say(/\bcredits?\b.{0,60}\b(refunded|returned)|\b(refunded|returned)\b.{0,40}\bcredits?\b/i, "The credits for it were returned to you.", ids(refundedRows));
    if (account && Number.isInteger(account.facts.sms_balance)) say(new RegExp(`\\b${account.facts.sms_balance}\\b`), `Your balance is now ${account.facts.sms_balance} credits.`, [account.id]);
  }
  const resolved = rowsWith(rows, (f) => f.resolution_status === "completed");
  if (resolved.length) say(/already/i, "A refund or resend has already been completed for it.", ids(resolved));

  const partial = rowsWith(rows, (f) => f.status === "partial" && f.failed_count > 0);
  if (partial.length) {
    const f = partial[0].facts;
    if (Number.isInteger(f.recipient_count) && Number.isInteger(f.delivered_count)) say(/\b\d+ (out )?of \d+\b/i, `${f.delivered_count} of ${f.recipient_count} recipients received it and ${f.failed_count} failed.`, [partial[0].id]);
    say(/resend|send(ing)? (it |them )?again|refund/i, "You can resend to the ones that failed.", [partial[0].id]);
  }

  const unverified = rowsWith(rows, (f) => f.email_verified === false);
  if (unverified.length) say(/spam|inbox|resend|new (verification )?(link|email)|request a new/i, "Open the verification email (check your spam folder too), or ask for a new verification link.", ids(unverified));

  const late = rowsWith(rows, (f) => Number.isInteger(f.stuck_minutes));
  if (late.length) say(/twice|schedule it again|reschedul/i, "It has not been sent yet, so please do not schedule it again for now, or it may go out twice.", ids(late));

  const short_ = rowsWith(rows, (f, r) => r.kind.startsWith("scheduled") && f.failure_class === "insufficient_credits");
  if (short_.length) {
    const at = short_[0].facts.scheduled_for;
    if (at) say(/\bdue\b|tried|attempt/i, `It was due at ${humanTime(at)}.`, [short_[0].id]);
    if (account && Number.isInteger(account.facts.sms_balance)) say(new RegExp(`\\b${account.facts.sms_balance}\\b`), `Your balance is now ${account.facts.sms_balance} credits.`, [account.id]);
    say(/too low|insufficient|not enough/i, "Your balance was too low to send it.", [short_[0].id]);
    say(/reschedul/i, "Top up your credits, then reschedule the message.", ids(short_));
  }

  const waiting = rowsWith(rows, (f) => f.status_class === "waiting_provider");
  if (waiting.length) {
    const w = waiting[0];
    const since = w.facts.since || w.observed_at;
    if (w.facts.name) say(new RegExp(`\\b${String(w.facts.name).replace(/[^A-Za-z0-9 ]/g, "")}\\b`, "i"), `Your sender name ${w.facts.name} is still waiting for approval.`, [w.id]);
    if (since) say(new RegExp(`${humanDate(since)}|${String(since).slice(0, 10)}`, "i"), `It was requested on ${humanDate(since)}.`, [w.id]);
    if (nowMs - Date.parse(since) >= APPROVAL_CHASE_MINUTES * 60_000) {
      needsHuman = true;
      say(/can't say how long|can't promise/i, "I can't say how long approval will take, so a person needs to chase it.", [w.id]);
    }
  }

  // Nothing wrong anywhere: say what was checked and ask which message, never guess a problem.
  const sends = rows.filter((r) => r.kind === "sms_message");
  const quiet = rows.every((r) => (r.kind === "sms_message" && r.facts.status === "delivered" && !r.facts.failure_class)
    || (r.kind === "account" && r.facts.account_state === "active" && r.facts.email_verified !== false && r.facts.low_balance !== true)
    || (r.kind === "platform_status" && r.facts.sms_sending === "normal" && r.facts.international_affected !== true));
  if (sends.length && quiet) {
    say(/(checked|looked at|reviewed).{0,40}(last|recent|\d)/i, `I checked your last ${sends.length === 1 ? "message and it was" : `${sends.length} messages and they were all`} delivered.`, ids(sends));
    say(/which (message|one)/i, "Which message do you mean? Tell me the time it was sent or the last four digits of the number.", ids(sends));
  }

  // A cause read from how the account or message stands now, not recorded on a failed item, is worded as "most likely".
  const unconfirmed = rowsWith(rows, (f) => f.status === "accepted_not_confirmed");
  if (unconfirmed.length && !rowsWith(rows, (f) => f.status === "failed").length && inferredNothingRecorded(rows)) {
    say(HEDGE, "This is most likely a delay on the network, or the phone being off or out of coverage; without a receipt we cannot tell.", ids(unconfirmed));
  }
  const low = rowsWith(rows, (f) => f.low_balance === true);
  if (low.length && inferredNothingRecorded(rows)) {
    const bal = low[0].facts.sms_balance;
    if (Number.isInteger(bal)) say(new RegExp(`\\b${bal}\\b`), `Your SMS balance is ${bal} credits.`, ids(low));
    // A reason is only offered when something went wrong: someone asking for their balance gets the balance.
    if (REPORTS_A_PROBLEM.test(message)) {
      say(HEDGE, "A low balance is the most likely reason, though no failed message records it.", ids(low));
      say(/top[- ]?up/i, "Top up your credits before sending again.", ids(low));
    }
  }
  return { sentences: out, needsHuman };
};

module.exports = {
  RESTRICTED_CONTENT, CONTENT_REPLY, FORMAT_REPLY, hasMistypedNumbers, namedMessage,
  viewFacts, hintsFor, humanTime, toolFinder, triage, followUps,
  cleanClaim, composed, completions, heldOnOurSide, stillQueued, withoutResendAdvice, ADVISES_CREDITS,
};
