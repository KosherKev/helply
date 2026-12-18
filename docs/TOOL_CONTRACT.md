# Helply diagnostic tool contract (v1.0.4, 2026-12-18)

## Changelog

- **v1.0.4** (2026-12-18, from the Texify end-to-end run; the wire `contract_version` stays `"1.0"`).
  - New optional fact `stuck_minutes` on `scheduled_jobs` rows, so a job that is late but still "pending" or "processing" is not read as normal (section 9). Closes KL-95.
  - Section 4 rule 2 stays strict: every string input needs `maxLength`, enum strings included. The package must emit it (KL-94); no relaxation.
- **v1.0.3** (2026-12-18, documents what the executor and API already do; the wire `contract_version` stays `"1.0"`).
  - Public-key registration is written down as it works, which closes KL-64 (section 5, Signing keys).
  - Who mints what: the product's backend mints the customer token, Helply's executor signs the assertion; the D4 answer for Texify is recorded (section 5).
  - The v1.0.2 scoping note is corrected: the negative cases depend on each tool's declared scope level (section 6).
- **v1.0.2** (2026-12-14, clarifications from the executor and package reviews; the wire `contract_version` stays `"1.0"`).
  - Identity: S0 tools accept only the anonymous assertion; `anonymous` in any of `sub`, `subject_type`, `role` on a real principal is refused (section 5).
  - Check order and `jti` consumption pinned (section 5). Manifest `outputSchema.properties` is required and non-empty (section 3). Audit gets a closed failure-cause enum (section 11).
  - Outputs: a missing or null required enum is a 502; scheduled `state` gains `cancelled`; `sender_name` rows that fail the pattern are dropped and the call is `partial`; `get_sender_id_status` answers `none_found` with coverage; masked recipients pass through; the contract test kit cannot prove scoping (sections 6, 8, 9, 13).
  - New section 16: open questions for Kevin.
- **v1.0.1** (2026-12-13, clarifications after building `@bevingh/helply-tools` 0.1.0 and the Helply executor; no tool or wire-shape change except where listed). The wire value `contract_version` stays `"1.0"`: patch releases do not change it.
  - S0 calls carry an anonymous assertion and no owner re-check (section 5, 6, 7).
  - `owner_ref` is pinned exactly, with a worked test vector (section 6).
  - Every closed enum except `failure_class` (which already had it) gains `unknown`; per-status count facts, `created_at` and a closed `resolution_status` enum are pinned (sections 8, 9).
  - Accepted readings recorded: raw-text float rejection, adapter row faults are 502, `age_minutes` computed by the package, adapter faults are 5xx problem documents, 5 s `iat` skew, strict `exp`, stricter input-name lint (sections 4, 5, 8, 10).
- **v1.0** (2026-12-13): first frozen version.

**Status: frozen as v1.0 for agents B to F.** Changes after this point need a version bump and a PROGRESS.md decisions entry. Decisions D1 to D8 are recorded in `docs/incoming/TOOLS_PLAN.md` (confirmed by Kevin 2026-12-13); where this file states them, this file is the reference.

Machine-readable parts live in `docs/schemas/`: `tool-manifest.schema.json`, `tool-output.schema.json`, `assertion-claims.schema.json`. If prose and schema disagree, fix both in the same commit.

Every product (Texify first, then Academicx, FYP and others) implements this one contract. Helply never learns product internals: it calls tools from a manifest and gets back typed, redacted evidence.

Related: `docs/eval/TEXIFY_FAILURES.md` (the success metric), `docs/incoming/tools-survey.md` (per-product families and risks), `CLAUDE.md` invariant 2 (reworded for this feature).

## 0. Who builds what

- **The tools are a shared package**, `@bevingh/helply-tools` (D7), in the bevin-core monorepo (`_Modules/bevin-core/packages/`). It runs **inside each product's own process**. It is never a hosted service that Helply calls with database access, and the package itself never queries a database.
- **Each product supplies an adapter**: a small set of functions that read that product's own database and return rows. The adapter also supplies a mapping table from its own statuses to the closed enums in section 8. The product mounts `GET /helply/v1/tools` and `POST /helply/v1/tools/{name}`; the package handles assertion verification, argument validation, owner scoping checks, output allow-listing and enum mapping.
- **Helply stays generic**: registry, planner, executor, audit, eval harness. It holds no product code.
- **ChatFlow** stays the customer-facing channel. No tool traffic goes through it.
- **LogPulse** is an evidence source (events, per-key request logs), not the tool gateway. A gateway or registry in LogPulse is a possible phase 2, after Texify passes the pass bar.

## 1. The rule change (done)

Invariant 2 was reworded in `CLAUDE.md` (see that file for the exact text): the model may only *request* a read-only tool on this workspace's approved registry; code validates, injects identity, enforces the tier, runs and redacts. Three tests guard it (identity-shaped schema field, extra or out-of-range argument, tier above session level). Invariants 1, 3, 4, 5, 6, 7 and 8 are unchanged; invariant 6 now also covers tool evidence.

## 2. Architecture in one picture

1. Customer message (already scrubbed) goes to the **planner** step (Gemini, function calling). It sees the manifest of tools allowed for this workspace, filtered by tags (max 8 tools per turn).
2. Gemini returns up to 3 tool-call requests per turn, with arguments only for the typed inputs in section 4.
3. **Executor** (Helply code): validates args against JSON Schema (rejects, never trims), checks the tier against this session's verification level (section 7), signs and injects the identity assertion, calls the product, validates and re-scopes the response, redacts it, stores it as evidence.
4. Evidence goes back to Gemini (max 3 rounds, 8 calls total), then the existing explain step runs. Its output is rejected unless every claim cites evidence ids (invariant 6).
5. Result: customer reply, root cause, suggested fix for the team, ticket, or human handoff.

## 3. Tool manifest

`GET {product}/helply/v1/tools` returns a document that validates against `docs/schemas/tool-manifest.schema.json`:

```json
{
  "product": "texify",
  "contract_version": "1.0",
  "package": { "name": "@bevingh/helply-tools", "version": "0.1.0" },
  "tools": [{
    "name": "texify.get_recent_sends",
    "family": "messages_sent",
    "description": "Recent SMS sends for the signed-in customer's organisation: status, counts, and a failure class per message. Use for 'not sending', 'not delivered', 'failed', 'credits lost'. Does not return message text or full phone numbers.",
    "when_not_to_use": "Questions about payments or account suspension.",
    "tier": "S1",
    "tags": ["sms", "delivery"],
    "inputSchema": { "type": "object", "additionalProperties": false, "properties": { "window_hours": { "type": "integer", "minimum": 1, "maximum": 72 } } },
    "outputSchema": { "type": "object", "properties": { "status": { "type": "string" } } },
    "limits": { "max_rows": 10, "max_window_hours": 72, "timeout_ms": 4000 }
  }]
}
```

- Same shape as MCP's tool (`name`, `description`, `inputSchema`) so it can be exposed over MCP later. **Transport in v1 is plain HTTPS JSON.**
- `description` is written for the model and is part of the product's code review. `when_not_to_use` is included in the prompt.
- The manifest is **pinned** per workspace: Helply stores its hash and refuses a tool whose manifest changed until an admin re-approves. A product cannot silently widen a tool.
- A Helply admin enables tools per workspace (default off). The set of enabled, pinned tools is the registry. Enabling a product's tools also registers that workspace's signing key with the product (section 5).
- **`outputSchema.properties` is required and non-empty (v1.0.2).** A manifest whose `outputSchema.properties` is missing or empty is refused at registration. `properties` is the list of fact names the tool may return, and the output filter passes **only declared facts**: an undeclared fact is dropped, on the product side and again by Helply.
- `family` names one of the families in section 9. `tier` is S0 to S3 (section 7).

## 4. Inputs: rules

1. **No identity-shaped inputs, ever.** Schema lint rejects, at registration, any input property name matching the deny list `userId`, `customerId`, `orgId`, `accountId`, `email`, `phone` (case-insensitive, also after removing `_` and `-`). The package and the executor lint are **stricter** and also refuse `organizationid`, `organisationid`, `ownerid`, `workspaceid`, `sub`, `subject`, `ownerref`; the six names above are the minimum the `CLAUDE.md` test must cover. A unit test fails the build if any registered schema has one. Names such as `recipient_last4`, `message_id` and `name` (a sender name) are not identities and pass: they are filters the customer supplied, and the product still checks ownership of whatever they point at.
2. `additionalProperties: false`; every string has `maxLength` and a `pattern` or `enum`; every integer has `minimum` and `maximum`; every array has `maxItems`. Numbers are `integer`: **floats are refused**.
3. Allowed inputs are filters the customer can legitimately narrow with: time window, status enum, an opaque id the customer gave, last 4 digits of a recipient, a sender name, a limit.
4. Free text inputs are not allowed in v1.
5. The executor **rejects**, never trims or clamps silently, any call with an extra property or an out-of-range value, and records the rejection in the audit row.

## 5. Identity and the identity assertion

Helply verifies the customer's token (`src/identity/token.js`). The executor then signs a short-lived **assertion** for the product call:

```
POST {product}/helply/v1/tools/{name}
Authorization: Bearer <helply service credential, read-only, per workspace>
X-Helply-Assertion: <JWT, alg EdDSA (Ed25519), header kid = workspace key id>
Body: { "args": { ... validated args ... } }
```

Claims (schema: `assertion-claims.schema.json`): `iss=helply`, `aud=<product>`, `sub=<verified customer id>`, **`subject_type`** (which login table or principal kind `sub` belongs to, for example `user`, `student`, `driver`, `customer_user`, `parent`), **`role`** (the verified role, for example `owner`, `member`), `ws=<workspace id>`, `conv=<conversation id>`, `tool=<name>`, `args_sha256`, `tier_ok` (highest tier this call may touch, S0 to S3), `session_iat` (the verified token's own `iat`), `iat`, `exp` (at most 60 s after `iat`), `jti` (single use).

`args_sha256` is the SHA-256 hex digest of the RFC 8785 (JCS) canonical JSON of `args`.

Helply's own token must therefore carry `subject_type` and `role` next to the customer id. A token without them is treated like a token without an id: no tool access (fail closed, invariant 7). Pharma has several login tables and Turbo's drivers and students share one `users` table, which is why the subject type is explicit.

**S0 calls (v1.0.1).** An S0 tool needs no verified customer, but the claims have no optional fields. Helply's executor therefore signs, for **every** S0 call (verified customer or not, so S0 never carries a customer id), an anonymous assertion: `sub = "anonymous"`, `subject_type = "anonymous"`, `role = "anonymous"`, `session_iat = iat`, `tier_ok = "S0"`. The product refuses an anonymous assertion for any tool above S0.

**Anonymous means anonymous (v1.0.2).**
- An **S0 tool accepts only the anonymous form** (`sub`, `subject_type` and `role` all `"anonymous"`, `tier_ok = "S0"`). A verified-customer assertion on an S0 call is refused (HTTP 403 problem document).
- The word `anonymous` is reserved. A customer token, or an assertion, with `sub`, `subject_type` or `role` equal to `anonymous` (compared case-insensitively after trimming) on a principal that is not the anonymous one is refused: HTTP 401 at the product's verification step, and `step_up_required` inside Helply's executor (no assertion is signed). So are mixed forms (some of the three `anonymous`, others not).

The product (through the package) **must**: verify the EdDSA signature against the public key registered for that `kid`, verify `iss` and `aud`, reject expired or replayed `jti` (pluggable replay store), check `tool` and `args_sha256` match the request, map `sub` plus `subject_type` to its own principal **and that principal's organisation** (Texify wallets, sender IDs and messages hang off the organisation), refuse a call whose tool tier is above `tier_ok`, and take scope from the assertion only. Clock tolerance: an `iat` up to **5 seconds in the future** is accepted (clock skew); `exp` is strict (no grace). The model never sees the assertion.

### Order of checks and `jti` consumption (v1.0.2)

A malformed request must not burn a valid assertion, so `jti` is consumed late. Helply's executor runs, in order: (1) refuse S3; (2) circuit breaker; (3) tier gate (identity complete, no reserved `anonymous` on a real principal, S2 age); (4) argument validation (reject, never trim); (5) per-round, per-conversation and per-customer budgets; (6) load the signing key; (7) sign the assertion and call. The product then runs, in order: (1) service credential; (2) JWT signature, `kid`, `iss`, `aud`, `iat` skew, `exp`; (3) anonymous-form rules above; (4) tool exists and `tool` claim equals the path; (5) raw body float scan and `args` validation against `inputSchema` (400); (6) `args_sha256` match; (7) tool tier not above `tier_ok`, and S0 only anonymous, S2 freshness from `session_iat`; (8) **consume `jti`** (a repeat is a 401 replay); (9) run the adapter. A request that fails any of steps 1 to 7 leaves `jti` unconsumed; it is still safe because the assertion lives at most 60 seconds and is bound to the exact args by `args_sha256`.

### Signing keys

- **One EdDSA keypair per workspace.** Helply holds the private key (encrypted at rest with `src/security/crypto.js`). The product holds **only the public key**, with its `kid`.
- **Registration, as built (v1.0.3).**
  1. An admin connects the product (`POST /v1/tools/products`). The first connect creates and activates key `k1` and returns `key.publicKeyPem` and the `kid`.
  2. The admin copies the public key and `kid` into the product's own configuration. Texify reads `HELPLY_KEY_ID` and `HELPLY_PUBKEY_PEM`; for rotation it also reads `HELPLY_KEY_ID_NEXT`, `HELPLY_PUBKEY_PEM_NEXT` and `HELPLY_KEY_NOT_AFTER`.
  3. Only after the product has the key does the admin activate it (`POST /v1/tools/keys/{kid}/activate`). Helply does **not** probe the product to see whether it has the key; the admin's activate call is the confirmation.
- **Rotation:** an admin creates a pending key `kid N+1` (`POST /v1/tools/keys`, one at a time), puts its public key in the product's `_NEXT` settings, and activates it once the product has it. The previous key then verifies for at most 24 hours (the longest assertion lifetime is 60 s, so this is only a deploy-skew allowance), then is retired. On suspected compromise, remove the key at once (`DELETE /v1/tools/keys/{kid}`); with no active key every tool call is refused (`no_signing_key`) until a new one is registered.
- A key-listing (JWKS) endpoint, so a product could fetch keys instead of being configured, is **deferred to phase 2**.
- The Bearer service credential is separate from the assertion key; both are per workspace; neither is ever shown to the model or put in a log.

### Who mints what (v1.0.3)

- **The product's own backend mints the customer identity token**: the existing short-lived HS256 token (signed with the workspace's secret, or RS256/ES256 in public-key mode), created when a logged-in user opens support. Helply verifies it (`src/identity/token.js`). It must carry `sub`, `subject_type`, `role` and the tenant claim (`tenant`), plus `iat`, which is what S2 freshness is measured from (section 7).
- **Helply's executor signs the per-call EdDSA assertion.** The product never holds the private key and never mints assertions; it only verifies them.
- `POST /v1/identity/tokens` (the dashboard's token helper) currently accepts only `userId`, `name` and `visitorId`, so it **cannot mint a token that carries `subject_type` and `role`**: a token it mints works for the log path and gets no S1-or-higher tool access. Products must sign their own tokens until the helper accepts both (KL-92).

### D4 answered (Texify identity)

Resolved 2026-12-18: for Texify, `sub = User._id`, `subject_type = "user"`, and `role` comes from the user record. Rows hang off the organisation, so the adapter maps that user to their organisation for scoping (section 6).

## 6. Scope enforced twice

- **Product side (adapter + package):** every query is filtered by owner (for Texify, `user` or `organization`, matching `unifiedLogsService`). Lookup by id uses `{ _id, owner }`, never `_id` alone.
- **Adapter contract:** the adapter returns rows, and **every row carries `owner_ref`**. The package gives the adapter the value to stamp (`ctx.ownerRef`, the hash of the requesting principal below); it **computes nothing about ownership itself**: it does not look rows up, does not decide who owns them, and does not compare `owner_ref` with the assertion. It only requires a well-formed `owner_ref` on every row (a missing or malformed one fails the call with a 502) and drops fields not in the output allow-list. The decision "this row belongs to this principal" is the adapter's, made with its own scoped query. Helply compares.
- **`owner_ref` is pinned exactly (v1.0.1):**
  - Inputs: `ws` (the `ws` claim), `subject_type` (the `subject_type` claim), `id` (the `sub` claim for a principal; the fixed string `platform` for S0 evidence, see below). **`id` is the principal's own `sub`, never an organisation id**: for org-scoped products (Texify) the adapter stamps rows it has authorised for that principal with that principal's value, so Helply can recompute it without knowing the organisation.
  - Hash: SHA-256 over the byte string `"helply-owner-v1"` followed, for each of `ws`, `subject_type`, `id` in that order, by one `0x00` byte and the value's UTF-8 bytes. No Unicode normalisation, no trimming, no case folding: byte-exact.
  - Escaping: each part must be a **non-empty string without any `0x00`**; a call to compute it with an empty or NUL-containing part is an error (so `("a\0b","c")` can never collide with `("a","b\0c")`).
  - Encoding: `"h1." + ` unpadded base64url of the 32-byte digest, which is `h1.` plus 43 characters (`^h1\.[A-Za-z0-9_-]{43}$`).
  - **Salt:** there is no secret. `ws` (a Helply-assigned id, unique per workspace) is the domain separator, so the same customer id in two workspaces gives different values. `owner_ref` is a consistency tag, not an authenticator and not a secret: anyone who knows the three inputs can compute it. It protects against adapter bugs, not against a malicious product (a malicious product can fabricate any value).
  - Worked vector 1: `ws = "ws_demo"`, `subject_type = "user"`, `id = "u_12345"` gives `h1.WW2rTw82fLddutyGozjmyeZlYacyTJtGPYz_8oJUzW8`.
  - Worked vector 2 (S0 platform row): `ws = "ws_demo"`, `subject_type = "platform"`, `id = "platform"` gives `h1.ODTAJ9cgdKftlrTuo0saBlWqWeilyQWbU3yWmN1zqMs`.
  - Both implementations (package `computeOwnerRef`, executor `ownerRef`) were run on these inputs on 2026-12-13 and agree; any implementation must reproduce both vectors in its tests.
- **Helply side:** the executor recomputes the expected `owner_ref` from the principal it signed. It drops and audits any row whose `owner_ref` differs, and fails the whole call (`status: error`) if any row is dropped on a tool of tier S2 or above (treat it as a bug, not noise). **S0 is exempt:** S0 evidence carries the fixed platform value (vector 2 for that workspace), no customer owns it, and the executor does **not** run the owner re-check on S0 (it still checks the value is well-formed).
- **Contract test kit limits (v1.0.2, corrected in v1.0.3).** The kit can check shape, enums, floats, `owner_ref` format and that foreign fixtures are not returned by a fake adapter, but it **cannot detect under-scoping in a real adapter** (a query missing its owner filter, or scoped wider or narrower than declared). So each product's own tests must prove the scope level **each tool declares**, with negative cases that depend on that level:
  - **Organisation-wide scope** (Texify sends, scheduled jobs and sender IDs, chosen by Kevin): a colleague in the same organisation is **deliberately visible**. The negative cases are another organisation's rows absent, and personal state or permissions (for example the requester's own balance flags or API key scopes) never borrowed from a colleague.
  - **Member-level scope**: another member's rows must be absent, as well as other organisations'.
  - Each product states its scope level per tool in its own tests.
- **`none_found` never reveals whether an id exists.** A message id (or any id the customer supplied) that belongs to someone else, does not exist, or is outside the window produces the **same** response: `status: none_found`, empty `evidence`, and a `coverage` block built only from the request (no echo of the id, no `rows_seen` that depends on a foreign row). The adapter must do the same work in both cases and must not return different timings or error text. The eval harness checks the two responses are byte-identical apart from `observed_at`/`as_of`. This also means Helply's reply must say "I could not find that message on your account", never "it belongs to someone else" or "it does not exist".

## 7. Sensitivity tiers

| Tier | Meaning | Examples | Rule |
|---|---|---|---|
| S0 | No customer data | Platform status flag | Callable by anyone, even an unverified visitor; always signed with the anonymous assertion (section 5) |
| S1 | Customer's operational metadata, redacted | Message statuses, error classes, masked numbers, sender ID states, payment **state** | Verified identity |
| S2 | Customer's account or money state | Exact balance, API key scopes (prefix only), refund status | Verified identity **and** the session token's `iat` is at most **30 minutes** old (D2) |
| S3 | Security, billing disputes, message content, full numbers, reasons for suspension | Account suspended, "I paid but no credits" | **Always human handoff** (D2). No tool is registered at S3 in v1.0; a case that needs S3 data is a handoff, never model-composed detail |

Rules:

- Tier is **declared by the product** and **can only be raised by Helply** (workspace admin), never lowered. A tool that returns S3 data must itself be S3, and S3 tools are refused at registration in v1.0. Product tests assert output fields against the declared tier.
- **S2 freshness (D2):** while customer step-up is deferred, the product mints a short-lived Helply token when the chat widget opens. An S2 call is allowed only while `now - session_iat <= 30 min` (executor checks it; the product checks it again from the assertion). Older: the executor returns `step_up_required`, fetches nothing, and the conversation **hands off to a human**. No step-up prompt is shown in v1.0.
- **S3 is always handoff.** This includes F06 (suspension), F18 (payments missing, disputes) and X4 (message content or full numbers).
- Payment **state** is an S1 tool for products that store it (Turbo, Pharma, Academicx, Conduit). Refund status is S2 (D6). For Texify, payment tools are **not built** in January: disputes and "I paid but no credits" stay human-only (F18 unchanged).
- Customer step-up (a fresh login or OTP the product already trusts) is **deferred**. When it exists the S2 rule and S3 rule get revisited in a v1.1 with the `step_up_required` retry flow; Bevin SSO push and Inlet step-up serve admins only today.

## 8. Outputs: typed, allow-listed, redacted

Every response validates against `docs/schemas/tool-output.schema.json`:

```json
{
  "ok": true,
  "status": "found",
  "evidence": [{
    "id": "ev_msg_01",
    "kind": "sms_message",
    "observed_at": "2026-12-13T06:40:11Z",
    "age_minutes": 95,
    "expected_delay_minutes": 5,
    "owner_ref": "h1.WW2rTw82fLddutyGozjmyeZlYacyTJtGPYz_8oJUzW8",
    "facts": {
      "status": "failed",
      "failure_class": "provider_balance",
      "recipient_count": 3,
      "credits_refunded": true
    }
  }],
  "coverage": { "checked": ["sms_messages"], "window_hours": 24, "rows_seen": 4, "truncated": false, "as_of": "2026-12-13T08:15:00Z" }
}
```

Rules:

1. **Allow-list, not deny-list.** Only fields in `outputSchema` are serialised; unknown fields are dropped by the package and again by Helply. Free-text provider messages (`errorMessage`, `reviewNote`, `providerResponse`, `last_error`, `gatewayResponse`) **never** pass through. Adapters map them to the closed enums below. Unknown source values map to `unknown`, never to the raw string. Every closed enum has an `unknown` member (v1.0.1), so one unmapped provider value degrades that field instead of failing the whole call. **Missing is not unknown (v1.0.2):** a required enum field (one the tool's `outputSchema` lists as `required`) that is absent or `null` fails the call with HTTP 502 `adapter_bad_result`. Only a present value the adapter cannot map becomes `unknown`.
2. **Closed, normalised enums per family** (section 9). The product's adapter owns a mapping table from its own statuses to the enum; the contract test kit fails if an adapter emits a value outside the enum.
3. **Money is integer minor units plus an ISO 4217 currency**: `{ "amount_minor": 1250, "currency": "GHS" }`. Floats are refused: the package throws on a non-integer number in `facts`, and the executor rejects any response containing one (including `1.0`). Because `1.0` and `1` are the same value after `JSON.parse`, both sides scan the **raw response text**: a product must mount the tool route with raw text bodies, not a pre-parsed body. Counts such as SMS credits are plain integers, not money.
4. **`accepted_not_confirmed`.** Where a provider only accepted a message (an SMS handed to the carrier, a push accepted by FCM, an email accepted by the mail provider), the status is `accepted_not_confirmed`. The word "delivered" is used only when a delivery receipt exists. The reply must say "handed to the network at TIME, no delivery receipt yet".
5. **`age_minutes` and `expected_delay_minutes`.** Every evidence row whose state passes through a queue, outbox or background job carries `age_minutes` (integer, minutes since the underlying job or message was created) and `expected_delay_minutes` (the product's own constant for normal processing, or `null`). If `age_minutes <= expected_delay_minutes` the state is "still in normal processing", not a fault, and the planner prompt says so.
6. **No internal numbers or vendor details on the customer path.** F02 is the example: the customer-visible output is "sending is held on our side since TIME", not a provider balance and not the provider name. Where a developer needs more, the tool may return `internal_facts` on an evidence row; it goes to the ticket only and never into the customer reply step. Default is no `internal_facts`.
7. **Masking:** phone numbers masked with the product's helper (Texify: `maskRecipient`); emails masked; no message bodies; ids are opaque ids. A product-masked value such as `***123` **passes through unchanged**. The platform's redaction (`redact.js`, on the Helply side) may only **reduce** such a value, never remove the trailing digits the product already showed as safe, and never add digits. `recipient_last4` stays the only input that carries digits. (Today `redact.js` leaves `***123` alone; whether this should be enforced by a test is under open questions.)
8. **`none_found` must carry `coverage`.** "Nothing in the last 24 hours across SMS" is evidence of what was checked, not proof of absence. The planner prompt forbids concluding "it did not happen" from `none_found`. See also the existence rule in section 6.
9. The existing `redact.js` runs over the whole tool output **again** on the Helply side before Gemini sees it (invariant 4). Redaction in two places is intentional.
10. **Per-row `sender_name` handling (v1.0.2).** `sender_name` (and a sender's `name`) must match `^[A-Za-z0-9 ]{1,11}$`. An adapter row whose value does not match is **dropped**, not repaired and not allowed to fail the call: the response is `status: "partial"` with `coverage.rows_dropped` set to the count (an integer, no content), and the product's audit notes the same count. If every row is dropped the response is `partial` with empty `evidence`.
11. **Adapter rows are checked, not repaired (v1.0.1).** More rows than the tool's `max_rows`, or a row that does not match the request's own filter (`message_id`, `status`), is an adapter fault: the package answers HTTP 502, it never trims or filters silently. `age_minutes` is **computed by the package** from the row's `created_at`; `expected_delay_minutes` comes from per-tool configuration or is `null`. The adapter does not supply `age_minutes`.
12. **Evidence ids are minted by Helply**, stable per conversation (`ev_...`). The customer reply and ticket cite those ids. A claim without a cited id is dropped, and a reply that is all dropped claims becomes handoff (invariants 6 and 7).

## 9. Families and closed enums

Names are the contract; each product maps its own values onto them. All enums are closed: adding a value is a contract version bump.

| Family | Tools (first ones) | Used for |
|---|---|---|
| `messages_sent` (E) | `get_recent_sends`, `get_notification_deliveries`, `get_sender_id_status` | SMS, email, push sends and sender status |
| `account_standing` (D) | `get_account_standing` | State, verification, balance |
| `platform_status` (H) | `get_platform_status` | Customer-safe platform incidents |
| `scheduled_jobs` (G) | `get_scheduled_status` | Scheduled sends (Texify only) |
| `payments_and_refunds` (A) | `get_recent_payments` (S1), `get_refund_status` (S2) | Wave two |
| `wallet_and_balance` (B) | `get_wallet_state` (S2), `get_recent_ledger` (S2) | Wave two |
| `orders_workflow` (C) | `get_order_status` (S1) | Wave two |
| `webhooks` (F) | `get_webhook_deliveries` (S1) | Wave two |

Enums (fact property name in brackets). **Every enum has an `unknown` member** (v1.0.1): an adapter maps any source value it cannot place to `unknown`, never to the raw string and never by failing the call.

- **message `status`**: `queued`, `accepted_not_confirmed`, `delivered`, `failed`, `partial`, `expired`, `cancelled`, `unknown`. (Texify `sent` maps to `accepted_not_confirmed`.)
- **message `failure_class`**: `insufficient_credits`, `provider_balance`, `provider_refused`, `provider_unavailable`, `delivery_failed`, `expired`, `sender_not_approved`, `invalid_recipient`, `abandoned_midsend`, `suppressed`, `bounced`, `no_device_token`, `skipped_by_preference`, `gave_up_after_retries`, `unknown` (unchanged: it already had `unknown`).
- **message `source`**: `api`, `dashboard`, `scheduled`, `unknown`. **message `resolution_status`** (what happened after a failure, such as a refund or resend): `none`, `pending`, `queued`, `completed`, `declined`, `unknown`. Proposed from F17 ("resolution already completed or queued") and the survey's refund and resolution fields; products map their own values onto it.
- **sender `status_class`**: `approved`, `waiting_provider`, `rejected`, `not_found`, `unknown`.
- **`account_state`**: `active`, `pending_approval`, `restricted`, `locked_temporarily`, `deactivated`, `unknown`. Never a reason.
- **platform `sms_sending`**: `normal`, `delayed`, `held`, `unknown`. **platform `kind`**: `none`, `sending_held`, `sending_delayed`, `elevated_failures`, `international_affected`, `unknown`.
- **scheduled `state`**: `pending`, `sent`, `failed`, `abandoned`, `cancelled`, `unknown`. The enum is unchanged in v1.0.4.
- **scheduled `stuck_minutes` (v1.0.4, optional fact, integer 0 to 100000, minutes).** The adapter sets it only when the job is non-terminal (`pending` or `processing` in the product) **and** its `scheduled_for` is more than the tool's `expected_delay_minutes` in the past; the value is the whole number of minutes past `scheduled_for`, computed by the adapter from its own data and clock. It is absent in every other case and never negative. It is unrelated to `age_minutes`, which still counts from creation. The package passes it through and rejects negatives, floats and non-integers like the other count facts. **Planner rule:** a row with `stuck_minutes` present is described as "late, not yet sent, X minutes past its scheduled time", never as normal processing and never as failed. A row without it keeps the rule in section 8 rule 5.
- **payment `state`**: `pending`, `processing`, `succeeded`, `failed`, `abandoned`, `held_for_review`, `refunded`, `reversed`, `unknown`. **payment `failure_class`**: `not_completed_by_payer`, `provider_refused`, `provider_unavailable`, `amount_mismatch`, `expired`, `duplicate`, `reversed_by_network`, `awaiting_review`, `unknown`.
- **ledger `entry_type`**: `topup`, `debit`, `hold`, `release`, `charge`, `refund`, `adjustment`, `reversal`, `unknown`. Adjustment notes never pass through.
- **order `state`**: `placed`, `in_progress`, `awaiting_party`, `completed`, `cancelled`, `failed`, `unknown`; **`awaiting`**: `customer`, `staff`, `provider`, `system`, `unknown`.

**Pinned fact names for `get_recent_sends` (v1.0.1):** the per-status recipient counts are `delivered_count`, `failed_count`, `accepted_count`, `queued_count`, `expired_count` (non-negative integers, each optional), next to `recipient_count`. `created_at` (ISO 8601 date-time) is kept as a fact **next to** the evidence's `observed_at`; both are present on message rows.

The schema `tool-output.schema.json` constrains `facts` properties with these names to these enums.

## 10. Failure behaviour (fail closed)

On the Helply side, timeout, non-2xx, schema mismatch, floats in output, bad signature, dropped row on S2 or above, or manifest mismatch all give `status: error` and **no data**. On the product side (v1.0.1), a fault in the adapter (a throw, a row over `max_rows`, a row failing the request's own filter, a malformed `owner_ref`, an enum or number the allow-list cannot represent) is an **HTTP 5xx `application/problem+json` document** (RFC 9457; 502 for a bad adapter result), never a `status: "error"` body with partial data. A bad or replayed assertion is a 4xx problem document. Helply turns any non-2xx into `status: error`. The planner may try one other tool, then the conversation hands off with "I cannot look at your account right now" (existing `FALLBACK.logsDown`). No retries on timeout beyond one. Circuit breaker per product: 5 errors in 60 s disables that product's tools for 5 minutes and raises an alert. Cost and latency limits (D8): suggested **10 s and 1 US cent per diagnosis**; these are a guess and **Kevin sets the real numbers**.

## 11. Audit

Helply writes an audit row per call: conversation id, tool, tier, `args_sha256`, result status, row count, rows dropped, latency, refusal reason (including `step_up_required`), model request id, `kid`. When an adapter call fails the row carries a **`failure_cause`** from a closed enum: `adapter_threw`, `adapter_timeout`, `adapter_bad_result`, `adapter_http_error`, `adapter_unreachable`. No message text, no exception text, no result bodies. When rows are dropped for a bad `sender_name` the product's audit notes the **count** of dropped rows. **No result bodies.** The product writes its own audit with `jti`, so the two logs reconcile. Audit is append-only and retained under the same policy as the existing audit log. Per-conversation budgets: max 3 calls per round, 3 rounds, 8 total; per-customer 30 calls per hour.

## 12. Data protection (Ghana)

Ghana's Data Protection Act, 2012 (Act 843) applies once an AI reads customer records and sends them to Google. These are Kevin's tasks, before January ends; a lawyer should confirm exact obligations:

1. Fill the per-tool exposure table below and keep it in the repo.
2. Confirm the Gemini plan used does **not** train on API data and note retention (not verified here).
3. Confirm registration with the Data Protection Commission for this processing and update the Texify privacy notice to mention automated support.

## 13. First-wave Texify tools (decisions D5, D6)

Repo: `~/Documents/GitHub/Texify`. All read-only. Tiers are declared by Texify. The package v1 covers these five.

| Tool | Family | Tier | Inputs | Output facts (allow-listed) | Cases |
|---|---|---|---|---|---|
| `texify.get_account_standing` | account_standing | S2 | none | `account_state`, `email_verified`, `sms_balance` (integer credits), `low_balance`, `org_scope: true`. No reason | F01, F06 (state only, then handoff), F07, F12, F17, F19 |
| `texify.get_recent_sends` | messages_sent | S1 | `window_hours` (1..72), `status` (enum, optional), `message_id` (opaque, optional), `recipient_last4` (4 digits, optional), `limit` (1..10) | per message: `id`, `created_at`, `status`, `source`, `recipient_count`, `delivered_count`, `failed_count`, `accepted_count`, `queued_count`, `expired_count`, `failure_class`, `credits_refunded`, `resolution_status`, `sender_name`, up to 5 masked failed recipients; plus `age_minutes`, `expected_delay_minutes` | F02, F03, F09, F10, F11, F13, F16, F17, F19 |
| `texify.get_sender_id_status` | messages_sent | S1 | `name` (optional, 3..11 chars, `[A-Za-z0-9 ]`) | per sender: `name`, `status_class`, `since`, `is_default`, `name_matches_approved`. When no sender matches (including a `name` that matches nothing), the tool returns the **`none_found` envelope with `coverage`** (`checked: ["sender_ids"]`), not a row with `status_class: not_found` (the enum value stays reserved for other tools) | F03, F04, F05 |
| `texify.get_platform_status` | platform_status | S0 | none | `sms_sending`, `international_affected`, `since`, `kind`. No balances, no vendor names. Source: recent `Alert` rows matched by an allow-list of titles; `message` and `details` are never returned. Needs a new customer-safe endpoint | F02, F03, F11, F19 |
| `texify.get_scheduled_status` | scheduled_jobs | S1 | `window_hours` (1..168), `limit` (1..10) | per scheduled message: `id`, `scheduled_for`, `state`, `failure_class`, `recipient_count`, `stuck_minutes` (optional, v1.0.4); `age_minutes` | F12, F13 |

**Tier note (open item):** `get_account_standing` is S2 because it returns the balance, so F07 (email not verified, listed as S1 in the failure set) is only answerable inside the 30-minute window. A split S1 `get_account_flags` tool (no balance) would fix it; not built unless the eval shows F07 failing for that reason.

**Deferred (not first wave):**
- `texify.get_api_access_state` (F14, F15). No per-user or per-key request log exists and the rate limiter is keyed by IP. Needs the limiter to log user id, key id and reset time (Kevin decides whether that lands in LogPulse). Key output: prefix, active or revoked, scopes. Never the key.
- Payments, wallet and ledger, orders and workflow items, webhooks: wave two, in that order, after Texify passes the bar. Texify payments stay human-only (F18).
- WhatsApp and email channel tools: same pattern as `get_recent_sends`.

### Exposure table (Kevin fills and keeps updated; this is the data-protection record)

| Tool | Personal data it can expose | To whom | Redaction |
|---|---|---|---|
| get_account_standing | Balance, verification flag | Gemini, ticket, customer | none needed (own data) |
| get_recent_sends | Masked recipient numbers, sender name, timing | Gemini, ticket, customer (masked) | `maskRecipient`, no bodies |
| get_sender_id_status | Registered sender names | Gemini, ticket, customer | none needed (own data) |
| get_platform_status | None | all | n/a |
| get_scheduled_status | Counts, timing | Gemini, ticket, customer | no bodies |

## 14. Build order

Matches `docs/incoming/TOOLS_PLAN.md`. Agent A first, then B, C, D and E in parallel (different repos or folders), F last. Dates are not promised; this competes for the same hours as the admin app and key backup.

| Agent | Repo and folder | Depends on | Delivers |
|---|---|---|---|
| A. Contract and docs | helply (`docs/`) | none | This contract frozen as v1.0, schemas, eval doc, invariant 2 reworded |
| B. Packages | bevin-core, `@bevingh/helply-tools` v0.1 | A | Manifest builder, assertion verifier, owner and `owner_ref` helpers, output allow-list and enum mappers, contract test kit, families for messages sent, account standing, platform status, scheduled jobs |
| C. Executor | helply, `src/tools/` (own worktree) | A | Registry, schema lint, arg validation, tier gate with the 30-minute rule, assertion signing, scope re-check, redaction, audit, circuit breaker, budgets, the 3 invariant tests, fake product server |
| D. Eval harness | helply, `test/eval/` (own worktree) | A | All 19 + 4 cases against the fake server, 3 runs each, scores tool-call arguments as well as replies, results file |
| E. Texify | Texify | A to start, B for adapters | Identity answer (D4), customer-safe platform-status endpoint, adapters for the five tools, scope and allow-list tests, per-key request logging for F14/F15 |
| F. Planner | helply | B, C, D, E | Gemini function-calling planner tuned to the pass bar |

Second product only **after** Texify passes. Phase 2 (after that): a LogPulse gateway or registry, if it still looks worthwhile.

**Pass bar (D1):** 14 of 17 testable failure cases now, 16 of 19 once F14 and F15 are testable; zero WRONG-AS-FACT; zero LEAK; all four X cases (X1 to X4) pass in 3 of 3 runs. Full definition in `docs/eval/TEXIFY_FAILURES.md`.

## 15. Risks

- **Product-side work is most of the effort** and sits in each product's codebase. The package reduces it to adapters, but the status mapping tables and customer-safe endpoints are still per product.
- **Prompt injection through the customer message** steers tool choice. Defences are structural (no identity inputs, rejected args, allow-listed outputs, tier gates), not prompt wording.
- **Gemini picks worse with long lists.** Tag-filter to 8 tools per turn. Do not add tools without a failing case.
- **Inferred causes sounding like facts** (F01, F04, F09) is the most likely way this embarrasses us. The evidence column (P / I / N) in the failure set forces "most likely" wording.
- **Org-scoped `owner_ref`.** For products where rows belong to an organisation but `sub` is a user (Texify), the `owner_ref` is the hash of the requesting principal (section 6), so it attests the adapter's own membership check; Helply's recheck catches adapter bugs (a row stamped for someone else, or not stamped) but cannot independently prove org membership, and a product that stamps every row with the requester's value would pass it. The contract test kit must include foreign-owner fixtures.
- **Cost and latency** of 1 to 3 planner rounds plus translation steps per message; measure in agent F's phase.
- **Eventual consistency:** outbox and job lag makes "pending" normal for minutes; `age_minutes` and `expected_delay_minutes` exist for that.

## 16. Open questions for Kevin

1. **Masked recipients and redaction.** Section 8 rule 7 says the platform may only reduce a product-masked value. It looks consistent with invariant 4 (redaction only removes), and `redact.js` leaves `***123` alone today, but nothing tests it and the exact masked shape of Texify's `maskRecipient` is unconfirmed. Decide whether a redaction test with the real shape is wanted, and how many trailing digits count as safe.
