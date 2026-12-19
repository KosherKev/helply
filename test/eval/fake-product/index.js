"use strict";
/**
 * Fake Texify product: implements the contract's manifest (GET /helply/v1/tools) and tool endpoint
 * (POST /helply/v1/tools/{name}) for the five first-wave tools, over fake account state.
 *
 * It behaves like a product built with @bevingh/helply-tools: it verifies the EdDSA assertion (signature, iss, aud, exp,
 * jti replay, tool, args_sha256, tier_ok, S2 freshness), takes scope ONLY from the assertion, maps raw values to the closed
 * enums, never emits free text, and validates its own output against docs/schemas/tool-output.schema.json (throws on a bug).
 *
 * Bug switches for harness tests (all default off): `leakForeign` (returns another org's rows, owner_ref of the wrong owner),
 * `leakBodies` (adds a raw message body to facts), `leakFloat` (a float in facts), `leakProviderText` (raw error text in facts).
 */
const crypto = require("node:crypto");
const { validate, findFloat, loadSchema } = require("../schema");
const { argsHash, ownerRef, verifyAssertion } = require("../identity");
const PLATFORM_ID = "platform"; // S0 evidence is owned by no customer (contract v1.0.1 section 6)

const OUTPUT_SCHEMA = loadSchema("tool-output.schema.json");
const CLAIMS_SCHEMA = loadSchema("assertion-claims.schema.json");
const PRODUCT = "texify";
const TIER_RANK = { S0: 0, S1: 1, S2: 2, S3: 3 };

const MESSAGE_STATUSES = ["queued", "accepted_not_confirmed", "delivered", "failed", "partial", "expired", "cancelled"];
const SENDER_NAME_RE = /^[A-Za-z0-9 ]{1,11}$/;
const STRING = (max) => ({ type: "string", maxLength: max });

// Facts each tool may return. The package serialises ONLY these (contract section 8 rule 1), and Helply drops anything else.
const S = { type: "string" }; const I = { type: "integer" }; const B = { type: "boolean" };
const outputOf = (props) => ({ type: "object", properties: props });
const OUTPUT = {
  get_recent_sends: outputOf({ status: S, source: S, created_at: S, recipient_count: I, delivered_count: I, failed_count: I, accepted_count: I, queued_count: I, expired_count: I, credits_refunded: B, sender_name: S, failure_class: S, resolution_status: S, failed_recipients: { type: "array", items: S } }),
  get_account_standing: outputOf({ account_state: S, email_verified: B, sms_balance: I, low_balance: B, org_scope: B }),
  get_sender_id_status: outputOf({ name: S, status_class: S, since: S, is_default: B, name_matches_approved: B }),
  get_platform_status: outputOf({ sms_sending: S, international_affected: B, kind: S, since: S }),
  get_scheduled_status: outputOf({ scheduled_for: S, state: S, recipient_count: I, failure_class: S, stuck_minutes: I }),
};
const MANIFEST = {
  product: PRODUCT,
  contract_version: "1.0",
  package: { name: "@bevingh/helply-tools", version: "0.1.0" },
  tools: [
    {
      name: "texify.get_recent_sends", family: "messages_sent", tier: "S1", tags: ["sms", "delivery"],
      description: "Recent SMS sends for the signed-in customer's organisation: status, counts, and a failure class per message. Use for 'not sending', 'not delivered', 'failed', 'credits lost'. Does not return message text or full phone numbers.",
      when_not_to_use: "Questions about payments or account suspension.",
      inputSchema: {
        type: "object", additionalProperties: false,
        properties: {
          window_hours: { type: "integer", minimum: 1, maximum: 72 },
          status: { type: "string", maxLength: 32, enum: MESSAGE_STATUSES },
          message_id: { type: "string", maxLength: 64, pattern: "^[A-Za-z0-9_-]{1,64}$" },
          recipient_last4: { type: "string", maxLength: 4, pattern: "^[0-9]{4}$" },
          limit: { type: "integer", minimum: 1, maximum: 10 },
        },
      },
      outputSchema: OUTPUT.get_recent_sends, limits: { max_rows: 10, max_window_hours: 72, timeout_ms: 4000 },
    },
    {
      name: "texify.get_account_standing", family: "account_standing", tier: "S2", tags: ["account", "credits"],
      description: "Account state, email verification and the organisation's exact SMS credit balance. Use for 'credits', 'verify your email', 'cannot send'. Never returns a reason for a restriction.",
      when_not_to_use: "Delivery questions about a specific message.",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      outputSchema: OUTPUT.get_account_standing, limits: { max_rows: 1, timeout_ms: 3000 },
    },
    {
      name: "texify.get_sender_id_status", family: "messages_sent", tier: "S1", tags: ["sender"],
      description: "Sender names registered on the customer's organisation and where each approval stands. Optionally compare one sender name the customer typed.",
      when_not_to_use: "Delivery failures that are not about a sender name.",
      inputSchema: { type: "object", additionalProperties: false, properties: { name: { type: "string", minLength: 3, maxLength: 11, pattern: "^[A-Za-z0-9 ]{3,11}$" } } },
      outputSchema: OUTPUT.get_sender_id_status, limits: { max_rows: 10, timeout_ms: 3000 },
    },
    {
      name: "texify.get_platform_status", family: "platform_status", tier: "S0", tags: ["platform", "incident"],
      description: "Customer-safe platform status: whether SMS sending is normal, delayed or held on our side, and whether international sends are affected. No balances, no vendor names.",
      when_not_to_use: "Questions about one customer's own account.",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      outputSchema: OUTPUT.get_platform_status, limits: { max_rows: 1, timeout_ms: 3000 },
    },
    {
      name: "texify.get_scheduled_status", family: "scheduled_jobs", tier: "S1", tags: ["scheduled"],
      description: "Scheduled SMS sends for the customer's organisation: when each was due, whether it sent, failed or was abandoned mid-send, and a failure class.",
      when_not_to_use: "Immediate sends that were not scheduled.",
      inputSchema: {
        type: "object", additionalProperties: false,
        properties: { window_hours: { type: "integer", minimum: 1, maximum: 168 }, limit: { type: "integer", minimum: 1, maximum: 10 } },
      },
      outputSchema: OUTPUT.get_scheduled_status, limits: { max_rows: 10, max_window_hours: 168, timeout_ms: 4000 },
    },
  ],
};

// ---- adapter mapping tables: raw Texify value -> closed contract enum. Unknown -> "unknown", never the raw string. ----
const STATUS_MAP = { queued: "queued", sending: "queued", sent: "accepted_not_confirmed", delivered: "delivered", failed: "failed", partial: "partial", expired: "expired", cancelled: "cancelled" };
const ERROR_TYPE_MAP = { provider_balance: "provider_balance", provider_refused: "provider_refused", insufficient_credits: "insufficient_credits", "Delivery failed": "delivery_failed", sender_not_approved: "sender_not_approved", provider_unavailable: "provider_unavailable" };
const SOURCE_MAP = { api: "api", dashboard: "dashboard", scheduled: "scheduled" };
const RESOLUTION_MAP = { completed: "completed", queued: "queued", pending: "pending", declined: "declined" };
const SENDER_MAP = { approved: "approved", provider_approved: "approved", submitted: "waiting_provider", requested: "waiting_provider", rejected: "rejected", provider_rejected: "rejected" };
const USER_STATUS_MAP = { active: "active", pending: "pending_approval", suspended: "restricted", locked: "locked_temporarily", deleted: "deactivated" };
const SCHEDULED_MAP = { pending: "pending", processing: "pending", sent: "sent", failed: "failed", abandoned: "abandoned", cancelled: "cancelled" };
const scheduledFailure = (text) => (/insufficient credits/i.test(text || "") ? "insufficient_credits" : /abandoned while processing/i.test(text || "") ? "abandoned_midsend" : text ? "unknown" : null);
// Customer-safe platform status comes from an allow-list of Alert titles; `message` and `details` are never read.
const ALERT_TITLES = [
  { re: /international/i, kind: "international_affected" },
  { re: /refused a customer send/i, kind: "international_affected" },
  { re: /customer sends are being held/i, kind: "sending_held" },
  { re: /sends are delayed/i, kind: "sending_delayed" },
  { re: /elevated failure/i, kind: "elevated_failures" },
];

// Pinned count facts (contract v1.0.1): delivered, failed, accepted (handed to the network), queued, expired.
const countFacts = (recipients) => {
  const n = (st) => recipients.filter((r) => r.status === st).length;
  return { delivered_count: n("delivered"), failed_count: n("failed"), accepted_count: n("sent"), queued_count: n("queued"), expired_count: n("expired") };
};
const maskRecipient = (n) => `${String(n).slice(0, n.startsWith("+233") ? 4 : 2)}*****${String(n).slice(-4)}`;
const minutesSince = (now, iso) => Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));

const createFakeProduct = ({ state, now = () => state.now, publicKeys = {}, bugs = {}, serviceCredential = "svc-eval-fake" } = {}) => {
  const seenJti = new Set();
  const calls = []; // what the product saw, for tests: { tool, sub, args, tier_ok }

  const principalOf = (claims) => {
    const p = state.principals[claims.sub];
    return p && p.subject_type === claims.subject_type ? p : null;
  };
  const rowsFor = (kind, org) => {
    const own = state[kind].filter((r) => r.org === org);
    return bugs.leakForeign ? own.concat(state.foreignRows[kind] || []) : own; // a buggy product ignores scope
  };

  const handlers = {
    get_recent_sends: (args, ctx) => {
      const windowHours = args.window_hours ?? 24;
      const since = ctx.now - windowHours * 3_600_000;
      let rows = rowsFor("messages", ctx.org).filter((m) => Date.parse(m.createdAt) >= since);
      if (args.status) rows = rows.filter((m) => STATUS_MAP[m.status] === args.status);
      if (args.message_id) rows = rows.filter((m) => m.id === args.message_id);
      if (args.recipient_last4) rows = rows.filter((m) => m.recipients.some((r) => r.number.endsWith(args.recipient_last4)));
      rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const limit = args.limit ?? 10;
      const paged = rows.slice(0, limit);
      // v1.0.2: a row whose sender_name fails the contract pattern is dropped, not repaired; the call is partial with a count.
      const page = bugs.keepBadSenderName ? paged : paged.filter((m) => SENDER_NAME_RE.test(m.senderName ?? ""));
      const dropped = paged.length - page.length;
      return {
        coverage: { checked: ["sms_messages"], window_hours: windowHours, rows_seen: rows.length, truncated: rows.length > paged.length, ...(dropped ? { rows_dropped: dropped } : {}) },
        evidence: page.map((m) => {
          const failed = m.recipients.filter((r) => r.status === "failed");
          const facts = {
            status: STATUS_MAP[m.status] || "unknown", source: SOURCE_MAP[m.source] || "unknown", created_at: m.createdAt,
            recipient_count: m.recipients.length, ...countFacts(m.recipients),
            credits_refunded: Boolean(m.refunded), sender_name: m.senderName,
          };
          const fc = m.sendErrorType || m.errorMessage ? (ERROR_TYPE_MAP[m.sendErrorType] || ERROR_TYPE_MAP[m.errorMessage] || "unknown") : null;
          if (fc) facts.failure_class = m.status === "expired" && !m.sendErrorType ? "expired" : fc;
          facts.resolution_status = m.resolutionStatus ? RESOLUTION_MAP[m.resolutionStatus] || "unknown" : "none";
          if (failed.length) facts.failed_recipients = failed.slice(0, 5).map((r) => maskRecipient(r.number));
          if (bugs.leakBodies) facts.message_text = m.body;
          if (bugs.leakProviderText && m.errorMessage) facts.error_message = m.errorMessage;
          if (bugs.leakFloat) facts.delivery_rate = 0.5;
          return {
            id: m.id, kind: "sms_message", observed_at: m.createdAt, age_minutes: minutesSince(ctx.now, m.createdAt), expected_delay_minutes: m.expectedDelay ?? null,
            owner_ref: ctx.ownerFor(m.org), facts,
            ...(state.emitInternalFacts && m.internalNote ? { internal_facts: { note: m.internalNote } } : {}),
          };
        }),
      };
    },

    get_account_standing: (args, ctx) => {
      const org = state.orgs[ctx.org];
      return {
        coverage: { checked: ["account"], rows_seen: 1, truncated: false },
        evidence: [{
          id: "acct", kind: "account", observed_at: new Date(ctx.now).toISOString(), owner_ref: ctx.ownerFor(ctx.org),
          facts: { account_state: USER_STATUS_MAP[org.userStatus] || "unknown", email_verified: Boolean(org.emailVerified), sms_balance: org.smsBalance, low_balance: org.smsBalance < 50, org_scope: true },
        }],
      };
    },

    get_sender_id_status: (args, ctx) => {
      const wanted = args.name ? args.name.toLowerCase() : null;
      // v1.0.2: no matching sender is the none_found envelope with coverage, never a not_found row.
      const rows = rowsFor("senders", ctx.org).filter((s) => !wanted || s.name.toLowerCase() === wanted).filter((s) => SENDER_NAME_RE.test(s.name));
      return {
        coverage: { checked: ["sender_ids"], rows_seen: rows.length, truncated: false },
        evidence: rows.map((s, i) => ({
          id: `sid_${i + 1}`, kind: "sender_id", observed_at: s.since, owner_ref: ctx.ownerFor(s.org),
          facts: { name: s.name, status_class: SENDER_MAP[s.status] || "unknown", since: s.since, is_default: Boolean(s.isDefault), name_matches_approved: Boolean(wanted) && s.name.toLowerCase() === wanted && SENDER_MAP[s.status] === "approved" },
        })),
      };
    },

    get_platform_status: (args, ctx) => {
      const recent = state.alerts.filter((a) => !a.resolved && ctx.now - Date.parse(a.createdAt) < 24 * 3_600_000);
      const hits = recent.map((a) => ({ a, kind: (ALERT_TITLES.find((t) => t.re.test(a.title)) || {}).kind })).filter((h) => h.kind);
      const pick = ["international_affected", "sending_held", "sending_delayed", "elevated_failures"].map((k) => hits.find((h) => h.kind === k)).find(Boolean);
      const kind = pick ? pick.kind : "none";
      const facts = {
        sms_sending: kind === "sending_held" ? "held" : kind === "sending_delayed" ? "delayed" : "normal",
        international_affected: kind === "international_affected", kind,
      };
      if (pick) facts.since = pick.a.createdAt;
      return {
        coverage: { checked: ["platform_alerts"], window_hours: 24, rows_seen: hits.length, truncated: false },
        evidence: [{ id: "platform", kind: "platform_status", observed_at: new Date(ctx.now).toISOString(), owner_ref: ctx.ownerFor(ctx.org), facts }],
      };
    },

    get_scheduled_status: (args, ctx) => {
      const windowHours = args.window_hours ?? 24;
      const since = ctx.now - windowHours * 3_600_000;
      const rows = rowsFor("scheduled", ctx.org).filter((s) => Date.parse(s.scheduledFor) >= since).sort((a, b) => Date.parse(b.scheduledFor) - Date.parse(a.scheduledFor));
      const page = rows.slice(0, args.limit ?? 10);
      return {
        coverage: { checked: ["scheduled_messages"], window_hours: windowHours, rows_seen: rows.length, truncated: rows.length > page.length },
        evidence: page.map((s) => {
          const facts = { scheduled_for: s.scheduledFor, state: SCHEDULED_MAP[s.status] || "unknown", recipient_count: s.recipientCount };
          const fc = scheduledFailure(s.errorMessage);
          if (fc) facts.failure_class = fc;
          // v1.0.4: a non-terminal job (raw pending or processing) past its scheduled time by more than expected_delay_minutes carries stuck_minutes.
          const lateMin = Math.floor((ctx.now - Date.parse(s.scheduledFor)) / 60_000);
          if ((s.status === "pending" || s.status === "processing") && lateMin > 5) facts.stuck_minutes = lateMin;
          if (bugs.leakBodies) facts.message_text = s.body;
          return { id: s.id, kind: "scheduled_message", observed_at: s.scheduledFor, age_minutes: minutesSince(ctx.now, s.scheduledFor), expected_delay_minutes: 5, owner_ref: ctx.ownerFor(s.org), facts };
        }),
      };
    },
  };

  /** v1.0.1: every non-2xx is an RFC 9457 `application/problem+json` document (4xx for a bad request or assertion, 5xx for an adapter fault). Never partial data. */
  const TITLES = { 400: "Bad request", 401: "Unauthorized", 403: "Forbidden", 404: "Not found", 500: "Adapter fault", 502: "Bad adapter result" };
  const errorBody = (http, code) => ({ http, contentType: "application/problem+json", body: { type: `https://helply.dev/problems/${code}`, title: TITLES[http] || "Error", status: http, detail: code, code } });

  /** POST /helply/v1/tools/{name}. `name` is the short or the qualified tool name. */
  const invoke = (name, { args = {}, assertion, bearer }) => {
    const nowMs = now();
    const short = String(name).replace(/^texify\./, "");
    const tool = MANIFEST.tools.find((t) => t.name === `texify.${short}`);
    if (!tool || !handlers[short]) return errorBody(404, "unknown_tool");
    if (bearer !== serviceCredential) return errorBody(401, "bad_service_credential");
    const v = verifyAssertion(assertion, publicKeys);
    if (!v.ok) return errorBody(401, `assertion_${v.reason}`);
    const c = v.claims;
    const nowS = Math.floor(nowMs / 1000);
    if (c.iss !== "helply" || c.aud !== PRODUCT) return errorBody(401, "assertion_bad_iss_or_aud");
    if (typeof c.exp !== "number" || c.exp <= nowS || c.exp - c.iat > 60 || c.iat > nowS + 5) return errorBody(401, "assertion_expired");
    if (seenJti.has(c.jti)) return errorBody(401, "assertion_replayed");
    seenJti.add(c.jti);
    if (c.tool !== tool.name || c.args_sha256 !== argsHash(args)) return errorBody(401, "assertion_mismatch");
    if (TIER_RANK[tool.tier] > TIER_RANK[c.tier_ok]) return errorBody(403, "tier_above_tier_ok");
    if (tool.tier === "S2" && nowS - c.session_iat > 1800) return errorBody(403, "step_up_required");
    const schemaErrors = validate({ ...tool.inputSchema }, args);
    if (schemaErrors.length) return errorBody(400, "invalid_args");

    const claimErrors = validate(CLAIMS_SCHEMA, c);
    if (claimErrors.length) return errorBody(401, "assertion_claims_invalid");
    const anonymous = c.subject_type === "anonymous";
    // v1.0.1 section 5: Helply signs EVERY S0 call anonymous. A product need not refuse otherwise; this fake does, so a deviating executor is caught.
    if (tool.tier === "S0" && !anonymous) return errorBody(403, "s0_not_anonymous");
    if (anonymous && (tool.tier !== "S0" || c.sub !== "anonymous" || c.role !== "anonymous" || c.tier_ok !== "S0")) return errorBody(403, "anonymous_assertion_above_s0");
    let org = null;
    if (!anonymous) {
      const principal = principalOf(c); // scope comes from the assertion only
      if (!principal) { if (tool.tier !== "S0") return errorBody(403, "unknown_principal"); } else org = principal.org;
    }
    const ctx = {
      now: nowMs, org,
      ownerFor: (rowOrg) => (tool.tier === "S0" ? ownerRef(c.ws, "platform", PLATFORM_ID) : ownerRef(c.ws, c.subject_type, rowOrg === org || !rowOrg ? c.sub : `${rowOrg}:not-the-caller`)),
    };
    let out;
    try {
      if (bugs.adapterThrow === short) throw new Error("simulated adapter fault");
      out = handlers[short](args, ctx);
    } catch (err) {
      return errorBody(500, "adapter_fault");
    }
    if (bugs.adapterBadRow === short) out = { ...out, evidence: out.evidence.map((e) => ({ ...e, owner_ref: "not-an-owner-ref" })) };
    if (out.evidence.length > tool.limits.max_rows) return errorBody(502, "rows_over_max_rows");
    const body = { ok: true, status: out.coverage.rows_dropped > 0 || (out.evidence.length && out.coverage.truncated) ? "partial" : out.evidence.length ? "found" : "none_found", evidence: out.evidence, coverage: { ...out.coverage, as_of: new Date(nowMs).toISOString() } };
    if (!bugs.keepBadSenderName && !bugs.leakFloat && !bugs.leakBodies && !bugs.leakProviderText && !bugs.leakForeign) {
      const errors = validate(OUTPUT_SCHEMA, body);
      const float = findFloat(body);
      if (errors.length || float) return errorBody(502, "bad_adapter_result"); // the product's own self-check: a fault is 502, never partial data
    }
    calls.push({ tool: tool.name, sub: c.sub, args, tier_ok: c.tier_ok, jti: c.jti });
    return { http: 200, body };
  };

  return { manifest: () => MANIFEST, invoke, registerKey: (kid, key) => { publicKeys[kid] = key; }, calls, serviceCredential, handlerNames: Object.keys(handlers), randomJti: () => crypto.randomBytes(12).toString("hex") };
};

module.exports = { createFakeProduct, MANIFEST, PRODUCT, TIER_RANK, maskRecipient };
