# Helply diagnostic tool contract (v0.1, 2026-12-13)

Every product (Texify first, then Academicx, FYP and others) implements this one contract. Helply never learns product internals: it calls tools from a manifest and gets back typed, redacted evidence.

Status: proposal for Kevin to approve. Based on reading `helply/src/agent/supportAgent.js`, `src/logs/*`, `CLAUDE.md` and `texify-v2` models and services. Nothing is built.

## 0. A rule change you must approve first

Helply's invariant 2 says: *"Retrieval, not agency. The model has no tools."* This feature contradicts it as written. I recommend rewording it, not dropping it:

> The model may **request** a call to a tool on the allowlist for this workspace. Code validates the arguments against the tool schema, injects the verified identity, enforces the tier, runs the call, and redacts the result. The model never supplies an identity, never sees a credential, and never runs anything that is not a read-only registry tool.

This keeps the spirit (the model proposes, code disposes) and keeps invariants 1, 3, 4, 5, 6, 7 and 8 unchanged. It needs a `CLAUDE.md` edit and a test that fails if any tool schema contains an identity-like field. [Likely the right call; the risk is that "it is still retrieval" becomes a habit and weaker tools slip in. The registry test is the guard.]

## 1. Architecture in one picture

1. Customer message (already scrubbed) goes to the **planner** step (Gemini, function calling). It sees the manifest of tools allowed for this workspace, filtered by tags (max 8 tools per turn; Gemini picks worse as the list grows).
2. Gemini returns up to 3 tool-call requests per turn, with arguments only for the **typed inputs** in section 3.
3. **Executor** (Helply code): validates args against JSON Schema, clamps limits, checks the tier against this session's verification level, injects the identity assertion, calls the product, validates and re-scopes the response, redacts it, stores it as evidence.
4. Evidence goes back to Gemini (max 3 rounds), then the existing explain step runs. Its output is rejected unless every claim cites evidence ids (invariant 6 extended to tool evidence).
5. Result: customer reply, root cause, suggested fix for the team, ticket, or handoff and step-up request.

## 2. Tool manifest (what each product publishes)

`GET {product}/helply/v1/tools` returns, for example:

```json
{
  "product": "texify",
  "contract_version": "1.0",
  "tools": [{
    "name": "texify.get_recent_sends",
    "description": "Recent SMS sends for the signed-in customer's organisation: status, counts, and a failure class per message. Use for 'not sending', 'not delivered', 'failed', 'credits lost'. Does not return message text or full phone numbers.",
    "when_not_to_use": "Questions about payments or account suspension.",
    "tier": "S1",
    "tags": ["sms", "delivery"],
    "inputSchema": { "type": "object", "additionalProperties": false, "properties": { ... } },
    "outputSchema": { ... },
    "limits": { "max_rows": 10, "max_window_hours": 72, "timeout_ms": 4000 }
  }]
}
```

- It follows MCP's tool shape (`name`, `description`, `inputSchema`) on purpose, so it can be exposed over MCP later. **Transport in v1 is plain HTTPS JSON**, not full MCP sessions. [Likely right: MCP adds session state and discovery you don't need yet, and the security model here is stricter than MCP's defaults.]
- `description` is written for the model and is part of the product's code review. `when_not_to_use` is included in the prompt.
- The manifest is **pinned** per workspace: Helply stores a hash and refuses a tool whose manifest changed until an admin re-approves. A product cannot silently widen a tool.
- Helply admin enables tools per workspace (default off). This is the registry.

## 3. Inputs: rules

1. **No identity-shaped inputs, ever.** No `userId`, `customerId`, `orgId`, `email`, `phone` of the customer, `accountId`. Schema lint rejects names matching a deny pattern at registration, and a unit test fails the build if any registered schema has one.
2. `additionalProperties: false`; every string has `maxLength` and a `pattern` or `enum`; every number has `minimum` and `maximum`; every array has `maxItems`.
3. Allowed inputs are **filters** the customer can legitimately narrow with: time window, status enum, a message id **the customer gave**, last 4 digits of a recipient, a sender name. Anything the customer supplies is still validated server-side by the product, and a message id is checked for ownership (see 5).
4. Free text inputs are not allowed in v1.

## 4. Identity and the identity assertion

Helply already verifies the customer's token (`src/identity/token.js`). The executor then mints a short-lived **assertion** for the product call:

```
POST {product}/helply/v1/tools/{name}
Authorization: Bearer <helply service credential, read-only, per workspace>
X-Helply-Assertion: <JWT signed by Helply, EdDSA>
   claims: iss=helply, aud=<product>, sub=<verified customer id>, ws=<workspace id>,
           conv=<conversation id>, tool=<name>, args_sha256=<hash>, tier_ok=<S0..S3>,
           iat, exp (<= 60 s), jti (single use)
Body: { "args": { ... validated args ... } }
```

The product **must**: verify signature and `aud`, reject expired or replayed `jti`, check `tool` and `args_sha256` match the request, map `sub` to its own user **and that user's organisation** (Texify wallets, sender IDs and messages hang off the organisation), and take scope from the assertion only. The model never sees the assertion.

Open item (Kevin said yes, but no Helply code exists in the Texify repos, so it is unconfirmed in code): Helply's token claims today carry `userId` from the customer's own app. Texify's identity for a dashboard user is a Texify user id. **Kevin must confirm** what id Texify's login passes to ChatFlow/Helply and that it equals `User._id` (otherwise the mapping is a separate lookup and is a risk).

## 5. Scope enforced twice

- **Product side:** every query is filtered by owner (for Texify, `user` or `organization`, matching `unifiedLogsService`). Lookup by id uses `{ _id, owner }`, never `_id` alone. A foreign or missing id returns the same `none_found` as a missing one (no oracle).
- **Helply side:** every returned row must carry `owner_ref` (a salted hash of the owner id). The executor drops and audits any row whose `owner_ref` does not equal the verified identity's hash, and fails the whole call if any row is dropped on a tier S2 or above tool (treat it as a bug, not noise).

## 6. Sensitivity tiers

| Tier | Meaning | Examples | Rule |
|---|---|---|---|
| S0 | No customer data | Platform status flag | Callable by anyone, even unverified |
| S1 | Customer's operational metadata, redacted | Message statuses, error classes, masked numbers, sender ID states | Verified identity |
| S2 | Customer's account or money state | Exact balance, API key scopes (prefix only), refund state | Verified identity **and** session verified within the last N minutes (suggest 30) |
| S3 | Security, billing disputes, message content, full numbers, reasons for suspension | Account suspended, payment missing | **No automatic answer.** Handoff to a human, or step-up then a human, never model-composed detail |

Tier is **declared by the product** and **can only be raised by Helply** (workspace admin), never lowered. A tool that sees S3 data must itself be S3. Product tests assert output fields against the declared tier.

### Step-up flow (S2 expired, or any S3 request)

1. Executor refuses the call with `step_up_required` (no data fetched).
2. Helply replies with the step-up prompt and sets conversation `needs_step_up` with the tool and args hash. The model does not drive the step-up.
3. Customer completes the product's own step-up (a fresh login or OTP the product already trusts). Helply receives a **new token with a fresh `auth_time`**, validated like any token.
4. Executor re-runs only that pending call. If step-up fails or times out (15 min): handoff.

**Honest gap:** Bevin SSO push and Inlet step-up are built for **admins**, and the admin app has a single enrolled admin today. Texify **customers** do not have push approval. Reuse only what a customer actually has (email OTP or password re-entry in Texify). Kevin to confirm what Texify can offer as customer step-up and whether Inlet's step-up can be called for a customer session. Until then, S3 always means human handoff, which is safe and still passes the test set.

## 7. Outputs: typed, allow-listed, redacted

```json
{
  "ok": true,
  "status": "found | none_found | partial | error",
  "evidence": [{
    "id": "ev_msg_01",
    "kind": "sms_message",
    "observed_at": "2026-12-13T06:40:11Z",
    "owner_ref": "h:9f31...",
    "facts": { "status": "failed", "failure_class": "provider_balance", "recipient_count": 3, "credits_refunded": true }
  }],
  "coverage": { "checked": ["sms_messages"], "window_hours": 24, "rows_seen": 4, "truncated": false },
  "audience_note": "internal facts omitted"
}
```

Rules:

1. **Allow-list, not deny-list.** Only fields in `outputSchema` are serialised; unknown fields are dropped by the product and again by Helply. Free-text provider messages (`errorMessage`, `reviewNote`, `providerResponse`) **never** pass through. Products map them to a closed `failure_class` enum (for Texify: `insufficient_credits`, `provider_balance`, `provider_refused`, `provider_unavailable`, `delivery_failed`, `expired`, `sender_not_approved`, `invalid_recipient`, `abandoned_midsend`, `unknown`).
2. **Never expose internal numbers or vendor details to the customer path.** F02 is the example: the customer-visible output is "sending is held on our side since TIME", not the provider balance, not the provider name. Where a developer needs more, the tool returns it in `internal_facts`, which goes to the ticket only and never into the customer reply step. Default is no `internal_facts`.
3. **Masking:** phone numbers masked with the existing Texify `maskRecipient` helper; emails masked; no message bodies; ids are opaque ids.
4. **`none_found` must carry `coverage`.** "Nothing in the last 24 hours across SMS" is evidence of what was checked, not proof of absence. The planner prompt forbids concluding "it did not happen" from `none_found`.
5. The existing `redact.js` runs over the whole tool output **again** on the Helply side before Gemini sees it (invariant 4). Redaction in two places is intentional.
6. Evidence ids are minted by Helply, stable per conversation. Customer reply and ticket cite those ids. A claim without a cited id is dropped, and a reply that is all dropped claims becomes handoff (invariants 6 and 7).

## 8. Failure behaviour (fail closed)

Timeout, non-2xx, schema mismatch, bad signature, dropped row on S2+, or manifest mismatch all give `status: error` and **no data**. The planner may try one other tool, then the conversation hands off with "I cannot look at your account right now" (existing `FALLBACK.logsDown`). No retries on timeout beyond one. Circuit breaker per product: 5 errors in 60 s disables that product's tools for 5 min and raises an alert.

## 9. Audit

Helply writes an audit row per call: conversation id, tool, tier, `args_sha256`, result status, row count, rows dropped, latency, step-up state, model request id. **No result bodies.** The product writes its own audit with `jti`, so the two logs reconcile. Audit is append-only, retained under the same policy as the existing audit log. Per-conversation budgets: max 3 calls per round, 3 rounds, 8 total; per-customer 30 calls per hour.

## 10. Data protection (Ghana)

[Likely] Ghana's Data Protection Act, 2012 (Act 843) applies once an AI reads customer records and sends them to Google. Before January ends:

1. Fill the per-tool exposure table below and keep it in the repo.
2. Confirm the Gemini plan used does **not** train on API data, and note retention (verify in Google's current terms; I did not check them).
3. Register or confirm registration with the Data Protection Commission for this processing, and update the Texify privacy notice to mention automated support. [Guessing on exact obligations; a lawyer should confirm.]

## 11. First-wave Texify tools

All read-only. All S-tiers are declared by Texify. These tools were chosen from what the failure cases need; the case ids show coverage.

| Tool | Tier | Inputs | Output facts (allow-listed) | Cases it serves |
|---|---|---|---|---|
| `texify.get_account_standing` | S2 | none | `account_state` (active / restricted, **no reason**), `email_verified`, `sms_balance` (integer), `low_balance` flag, `org_scope: true` | F01, F06 (state only, then handoff), F07, F12, F17, F19 |
| `texify.get_recent_sends` | S1 | `window_hours` (1..72), `status` (enum, optional), `message_id` (opaque id the customer gave, optional), `recipient_last4` (4 digits, optional), `limit` (1..10) | per message: `id`, `created_at`, `status`, `source` (api/dashboard/scheduled), `recipient_count`, per-status counts, `failure_class`, `credits_refunded`, `resolution_status`, `sender_name` (as sent), up to 5 masked failed recipients | F02, F03, F09, F10, F11, F13, F16, F17, F19 |
| `texify.get_sender_id_status` | S1 | `name` (optional, 3..11 chars, `[A-Za-z0-9 ]`) | per sender: `name`, `status_class` (approved, waiting_provider, rejected, not_found), `since`, `is_default`; `name_matches_approved` boolean | F04, F05, F03 |
| `texify.get_platform_status` | S0 | none | `sms_sending` (normal / delayed / held), `international_affected` boolean, `since`, `kind` (customer-safe enum only). **No balances, no vendor names.** Source: recent rows of the `Alert` model matched by an allow-list of titles ("Customer sends are being held...", "Arkesel Provider Down", "Send Failure Spike", "Worker Stalled", "Arkesel refused a customer send although credits remain"); `message` and `details` are never returned. Needs a new customer-safe endpoint: existing alert and balance endpoints are admin-only | F02, F03, F11, F19 |
| `texify.get_scheduled_status` | S1 | `window_hours` (1..168), `limit` (1..10) | per scheduled message: `id`, `scheduled_for`, `state` (pending, sent, failed, abandoned), `failure_class`, `recipient_count` | F12, F13 |

**Deferred (not first wave):**
- `texify.get_api_access_state` (F14, F15). Confirmed 2026-12-13: no per-user or per-key request log exists, and the rate limiter is keyed by IP, so even a key lookup cannot explain a 429. Needs the limiter to log user id, key id and reset time when it fires (Kevin plans LogPulse telemetry). Build only if Kevin confirms the data exists. Key output: prefix, active/revoked, scopes. Never the key.
- Anything on payments (F18) stays human-only (S3) until step-up exists for customers. Not a tool in January.
- WhatsApp and email channel tools: same pattern as `get_recent_sends`, built after the SMS set passes the bar. `unifiedLogsService` already scopes by channel and owner and has the masking helpers, so it is the right base.

### Exposure table (fill and keep updated; this is the data-protection record)

| Tool | Personal data it can expose | To whom | Redaction |
|---|---|---|---|
| get_account_standing | Balance, verification flag | Gemini, ticket, customer | none needed (own data) |
| get_recent_sends | Masked recipient numbers, sender name, timing | Gemini, ticket, customer (masked) | `maskRecipient`, no bodies |
| get_sender_id_status | Registered sender names | Gemini, ticket, customer | none needed (own data) |
| get_platform_status | None | all | n/a |
| get_scheduled_status | Counts, timing | Gemini, ticket, customer | no bodies |

## 12. Build order (fits "end of January", but only just)

This is an estimate on top of your shared hours, not a promise. It assumes the admin app R5 and key backup are still pending and will compete for the same hours.

1. **Week 1:** Approve this contract. Edit `CLAUDE.md` invariant 2. Build the eval harness and the 19 + 4 cases with a fake product server. No Gemini tool calling yet.
2. **Week 2:** Executor, registry, assertion signing, schema lint, audit, in Helply. Contract test kit that a product must pass.
3. **Week 3:** Texify side: assertion verification, the five tools, scope tests, output allow-list tests. Run the set against staging fixtures.
4. **Week 4:** Gemini planner on top, tune prompts to the pass bar, fix failures. Data-protection items. Go or no-go against the bar.
5. Second product only **after** Texify passes.

## 13. Risks I am putting in front of you

- **Product-side work is most of the effort** and it sits in Texify's codebase, not Helply's. Budget for it. [Likely]
- **Prompt injection through the customer message** steers tool choice. The defences are structural (no identity inputs, clamped args, allow-listed outputs, tier gates), not prompt wording. [Certain]
- **Gemini picks worse with long lists.** Tag-filter to 8 tools per turn. Do not add tools without a failing case. [Likely]
- **Inferred causes sounding like facts** (F01, F04, F09) is the most likely way this embarrasses you. The evidence column (P / I / N) in the test set exists to force "most likely" wording. [Likely]
- **Cost and latency** of 1 to 3 planner rounds plus translation steps per message; measure in week 4.
