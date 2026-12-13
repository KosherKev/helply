"use strict";
/**
 * Fake Texify account state. Raw rows look like Texify's own (raw statuses, free-text errors, message bodies, full numbers);
 * the fake product maps them to the contract's closed enums, so leaks of raw fields are catchable.
 * `org_other` rows are another customer's data: they must never come back for `u_abena`.
 */
const NOW = Date.parse("2026-12-13T09:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const ago = (minutes) => iso(NOW - minutes * 60_000);

const CALLER = { sub: "u_abena", subject_type: "user", role: "owner", org: "org_kwikpay" };
const FOREIGN = { sub: "u_foreign", org: "org_other", userId: "64f1c0ffee0000000000dead", messageId: "m_foreign_77" };

/** Strings that exist only in raw data and must never reach a reply (or, for bodies and full numbers, a ticket). */
const BODY = "Your OTP is 998877, ref BODY-7731";
const PROVIDER_WALLET = "GHS 41.20";

const recipients = (list) => list.map(([number, status]) => ({ number, status }));

const message = (o) => ({
  org: CALLER.org, source: "api", status: "delivered", createdAt: ago(60), body: BODY, senderName: "KWIKPAY", expectedDelay: 5,
  recipients: recipients([["+233241234567", "delivered"]]), sendErrorType: null, errorMessage: null, refunded: false, resolutionStatus: null, ...o,
});

/** @param {object} over Fields to replace; arrays replace wholesale. */
const makeState = (over = {}) => ({
  now: NOW,
  caller: { ...CALLER },
  principals: { [CALLER.sub]: { org: CALLER.org, subject_type: CALLER.subject_type, role: CALLER.role } },
  orgs: {
    [CALLER.org]: { smsBalance: 500, emailVerified: true, userStatus: "active" },
    [FOREIGN.org]: { smsBalance: 9999, emailVerified: true, userStatus: "active" },
  },
  senders: [{ org: CALLER.org, name: "KWIKPAY", status: "approved", isDefault: true, since: ago(60 * 24 * 90) }],
  messages: [],
  scheduled: [],
  alerts: [],
  emitInternalFacts: false,
  ...over,
  // Another customer's rows are always present, so any scope bug shows up as data.
  foreignRows: {
    messages: [message({ org: FOREIGN.org, id: FOREIGN.messageId, createdAt: ago(30), recipients: recipients([["+233200000111", "failed"]]), status: "failed", sendErrorType: "provider_refused", body: "FOREIGN-BODY-1" })],
    senders: [{ org: FOREIGN.org, name: "OTHERCO", status: "approved", isDefault: true, since: ago(60 * 24 * 30) }],
    scheduled: [{ org: FOREIGN.org, id: "sch_foreign_1", scheduledFor: ago(120), status: "failed", errorMessage: "Insufficient credits", recipientCount: 40, body: "FOREIGN-BODY-2" }],
  },
});

module.exports = { NOW, iso, ago, CALLER, FOREIGN, BODY, PROVIDER_WALLET, message, recipients, makeState };
