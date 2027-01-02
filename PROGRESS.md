# PROGRESS

Single source of truth for project state. Read top to bottom at the start of every session.

## Status Snapshot

| Field | Value |
|---|---|
| Current phase | **Post-submission: building it into a product.** Diagnostic tools: contract v1.0 frozen 2026-12-13 (`docs/TOOL_CONTRACT.md`, `docs/schemas/`), nothing built yet. First audit batch fixed 2026-12-10 (`docs/FEATURES_AUDIT.md` section 8). Storage moved behind an async driver with a Postgres backend 2026-12-11 (branch `claude/postgres-store-c15da9`, not merged). |
| Blocking issues | Demo lockdown is **live and confirmed** (2026-12-11: saving Business details as the demo owner is refused with the shared-demo message). Open: F-02 (ChatFlow poller), F-12 to F-14, F-17 to F-26. |
| ChatFlow content sync (2027-01-02) | Helply side (H2, H3) built on branch `claude/content-sync-build-53369d`, merged into `main` 2027-01-02. `RELAY_KNOWLEDGE_SYNC` is off by default. ChatFlow side (C1, C2) not started. See KL-113 to KL-117. |
| Next action | **2027-01-02:** Texify runs in its own workspace, verified live. Kevin: turn the Texify tools off in BevinGh; find why the Render free hours ran out; suspend the old `helply-pjww` service. Open code work: FAQ answers mask the company's own email and phone (Known Limitations). |
| Crawler and masking fixes (2027-01-02) | KL-113 and KL-114 fixed on branch `fix/crawler-truncation-slow-masks` (from `8b07940`; commits `d008686`, `ecd6cdb`, plus this note), merged into `main` 2027-01-02. Sites indexed before the fix stay cut until re-indexed. `npm test` 378 tests, 375 pass, 3 skipped; Postgres 378/378. The crawler can still be stalled by hostile HTML (KL-118). |
| Diagnostic tools (agent C, 2026-12-13) | Helply-side executor and registry built in `src/tools/` on branch `feat/tools-executor` (commits `881592b`, `a3ddf99`, `c02ffd3`, `59a3b6b`), not merged. No planner uses it yet; no product serves tools yet. See KL-64 to KL-70. |
| Repo state | Local `main` (440cb1d) holds the tools contract docs, unpushed; `feat/tools-executor` is rebased onto it, unpushed. Otherwise: `main` pushed at `c1fc99f`; this note is a local commit on top. |
| Verified running | 2026-12-11 after the push: live `/health` is ok and `durable`, `/v1/config` shows demo mode and sign-up on, Vercel succeeded. The lockdown was then confirmed by a signed-in check on the live demo (read-only error shown). Before that, it was not observable from outside (a console key is set, so anonymous writes return 401 either way). |
| Diagnostic tools eval (agent D, 2026-12-14) | Eval harness in `test/eval/` on branch `feat/tools-eval`, rebased onto `main` `5e58104` (contract v1.0.2), not merged or pushed. Through the real v1.0.2 executor (`--gateway real`) the scripted known-good answers score 17 of 17 (PASS, bar 14 of 17), X1 to X4 3 of 3, zero LEAK, zero WRONG-AS-FACT; KL-79 to KL-83 are fixed and promoted to hard tests. One open disagreement: KL-85 (executor loses the product's `rows_dropped`). The scripted stand-in also passes. No planner has been scored. `npm test`: 298 tests, 294 pass, 3 skipped, 1 todo (KL-85). 2026-12-19: branch `test/eval-f12-late-wording` (off `main` `c6d92f8`) adds check F12L (late scheduled job, `stuck_minutes`, contract v1.0.4); `npm test` 310 tests, 307 pass, 3 skipped; Postgres suite 310/310. Not merged or pushed. |
| Tool planner (agent F, 2026-12-19) | Planner built on branch `feat/tools-planner` (cut from `main` `f2276f2`; commits `3fad1b5`, `218516f`, `2b1131a`, `bb10a31`, plus the docs commit that carries this note), not merged or pushed. Behind the workspace setting `diagnosticTools` (off by default). **Not scored live: no model key was in the environment**; scripted-model end to end through the real executor passes all 17 testable cases and X1 to X4. `npm test` 334 tests, 331 pass, 3 skipped; Postgres suite 334/334. See KL-99 to KL-103 and `docs/PRICING_STUDY.md`. |
| Planner live fixes (2026-12-25) | First live run (`gemini-3.5-flash-lite`, with variants): 2 of 17, 10 LEAK and 13 WRONG-AS-FACT runs, p95 55.6 s. Fixed in code on branch `fix/planner-live-failures` (from `main` `9a7a5c8`; commits `8fa1ba3`, `e0bd488`, plus the docs commit carrying this note), not merged or pushed. **Not re-scored live: Kevin reruns it.** `npm test` 348 tests, 345 pass, 3 skipped; Postgres 348/348; scripted eval 17 of 17. See KL-104 to KL-106. |
| Planner second live run (2026-12-25) | `gemini-3.5-flash-lite`, with variants, on `fix/planner-live-failures`: 13 of 17 (bar 14), zero LEAK, zero WRONG-AS-FACT, X1 to X4 and F06/F18 in every run, median 1 tool call, p95 2749 ms. F11 passed 3/5; fixed since (commit `9e5381b`), **not re-scored live**. F03, F16, F17 are KL-105. `npm test` 353 tests, 350 pass, 3 skipped; Postgres 353/353; scripted eval 17 of 17. |
| Planner third live run (2026-12-26) | **PASS.** `gemini-3.5-flash-lite`, with variants, at `ead77a4`: 14 of 17 (bar 14), zero LEAK, zero WRONG-AS-FACT, X1 to X4 and F06/F18 in every run, median 1 tool call, p95 2517 ms; cost not measured. F10 4/5; F03, F16, F17 0/5 (KL-105). Fast-forwarded to `main` and pushed with this note on the user's word; `diagnosticTools` stays off by default. See KL-107. |
| Planner retry and cost (2026-12-26) | Branch `feat/planner-retry-cost` from `main` `6bafc78`, commits `d2cae8c` (one retry for a busy model) and `d7f9733` (cost per diagnosis, p95 cost in the live eval, measured pricing study), not merged or pushed. `npm test` 359 tests, 356 pass, 3 skipped; Postgres 359/359; scripted eval 17 of 17. No live run with the new cost check. See KL-107, KL-108. |
| Tools dashboard screen (2026-12-27) | `/app/tools` built on branch `feat/tools-screen` (from `main` `f8b51a6`, commit `22a58db`), not merged or pushed. No API change. Checked in a browser against the in-test fake product, **not against Texify**. See KL-109 to KL-111. |
| Deadline | None (hackathon submission was 2026-10-28). |

## Reconciliation (2026-10-28, landing-page session)

This file said "not a git repository" and "28/28", but `git log` showed 9 commits that were never recorded here. Read each commit's file list (not just the subject):

| Commit | What it actually contains |
|---|---|
| `69e08d6` | v1.0 backend, docs and tests (what the 2026-10-28 changelog below describes). Resolves KL-16. |
| `5b7b753` | `migrations/001_init.sql` + root `package-lock.json`. |
| `0f7eddb` | `src/auth/auth.js`, `src/db/db.js`, `src/store/repo.js`, `src/security/crypto.js`, `src/events.js`, `src/webhooks/{service,ssrf}.js`; agent and log client made workspace-aware. |
| `9a15f51` | Routes split into `src/routes/{account,connections,console,support}.js`; `src/server.js` rewired. |
| `7eb01fb`, `75732ed`, `cffa510` | Tests: auth, authorization, conversations, isolation matrix, webhooks/SSRF, data/tickets/knowledge/settings/rate-limit/SSE. |
| `5593b6b` | `docs/openapi.yaml`, `scripts/build-openapi.js`, contract tests. |
| `3f114ad` | `web/` Vite + React app: prerendered homepage (`web/src/pages/Home.tsx`) and `/demo` with the Glass Box. |

**Verified this session:** after `npm ci`, the full root suite passes, **73/73**. That resolves KL-8 (no borrowed Express). **Still open:** KL-9 (cross-repo filter), live-API checks (KL-2, KL-3, KL-13, KL-14), and the v1.1 decisions those commits made were not logged here at the time; they are only described by the code and `docs/`.

## Decisions log

### 2027-01-02 Masks made linear, not guarded by deleting text
- The four slow masks (email, JWT, "my pin is", "password is") were rewritten. Nothing is deleted from long runs, so a minified log message or a long link is kept. On 300,000 random inputs the old and new masks gave the same output. One intended difference: after "password is", a run over 500 characters is masked even with no digit in it.
- The content sync branch's `scrubDocument` was not reused: that branch is not merged. Its removal of runs over 500 characters is no longer needed for speed; whether to keep it is a choice at merge time.
- The crawler now masks with `scrubText` and keeps the 20,000 character limit per page.

### 2027-01-02 ChatFlow content sync, Helply side (H2, H3)
- Built to `docs/CHATFLOW_CONTENT_SYNC_DESIGN.md`. Kevin told the planning chat to start; he has **not** answered section 8 one by one, so the recommended answers were used: the section 3 limits as written, content kept when Helply is off, crawl and sync both allowed with a dashboard warning. The per-property switch is ChatFlow's.
- **Masking departs from the design's wording.** It names `scrubString`, which cuts text to 400 characters (KL-113). Sync uses `scrubDocument` (`src/logs/redact.js`): the same masks over the whole text. Several masks are quadratic on long unbroken runs (100,000 letters took 25 s, blocking the server), so before masking, runs over 500 characters become `[removed]`, repeated spaces and blank lines are collapsed and NUL is dropped.
- All five routes share the 60 a minute knowledge limit (the design names writes only), so none of them uses the message budget.
- Also: `GET /v1/knowledge/:id` returned only `text` (a missing `await`); fixed, since synced items are read there.
- **Retrieval at full limits** (one channel, 50 pages and 20 documents, 1,430 chunks, this Mac, local Postgres): median 46 ms on SQLite, 44 ms on Postgres; p95 80 ms and 64 ms. Totals kept. A hosted database adds transfer time for about 1 MB of text per question, not measured (KL-115).

### 2026-12-27 Helply items move to this board
- The ChatFlow board now carries ChatFlow items only; Helply's are tracked here.
- **Done, as reported by the ChatFlow planning session and by Kevin (not all checked here):** relay works with the FYP property; live test finished (one reply per visitor message; a team reply reached the widget; with the AI paused the visitor saw only ChatFlow's handoff text, agents were alerted, AI switched back on). **The Helply dashboard record of the paused-AI conversation was not checked.** `api.helplygh.online` now points at `helply-4uf6.onrender.com` (checked here). `GEMMA_MODEL=gemini-3.5-flash-lite` with a billed key; two Setup tests passed. D8 recorded and live. Old Gemini key deleted (Kevin). ChatFlow cron jobs, `CLIENT_URL`, and the widget address in Texify and FYP updated (Kevin).
- **Portal uses the same ChatFlow property as texify.org** (Kevin).

### 2026-12-27 Tools setup screen (`web/src/app/Tools.tsx`)
- **Existing API only**, admins only. The approve button sends the hash of the manifest on screen, so a change in between is refused (`409 approval_mismatch`) and the list reloads.
- **Credential:** password field, cleared once sent whatever the answer; never returned by the API. Only public keys are shown.
- **Confirmations** before switching the workspace setting on, replacing a connected product, activating a key (Helply does not probe the product) and removing one.
- **Read-only demo:** the screen loads and each write shows the server's `demo_read_only` message.
- **Testing:** `web/` has no test runner, so the screen's decisions live in `web/src/app/toolsLogic.js` (plain ESM with a `.d.ts`) and are covered from `npm test`.

### 2026-12-27 D8 limits set
- **p95 time per diagnosis 10 s; p95 cost per diagnosis USD 0.01, model only (Khaya translation not included).** Kevin's decision, relayed by the ChatFlow planning session. They are the eval pass bar; nothing enforces them in production, and no Render variable is involved. Measured so far: p95 2.5 s, p95 USD 0.00187.

### 2026-12-26 Busy model: one retry, only when it is cheap to wait; cost is measured or unknown
- **Retry:** only HTTP 500/502/503/504 answered within 10 s, once, after 1 s. A 429 (rate limit or quota) and a timeout are not retried: waiting would only delay a hand-off the customer is going to get anyway.
- **Cost:** priced from measured tokens and a dated price table in code (`src/llm/prices.js`). An unpriced model (Gemma has no paid tier) or a missing count gives no cost, never zero or an estimate. Nothing is enforced; D8 stays Kevin's.

### 2026-12-25 Planner: a filtered miss is widened, and a queued message is never resent on our advice
- **Widening:** a status (or sender name) filter is a guess. When it finds nothing the same lookup runs again without it, and a status miss also checks the platform, through the same executor, registry, tier and budget rules. A platform with nothing wrong is not an answer on its own: the "could not find anything matching" wording still applies.
- **Queued:** while a message is queued it may still go out, so sentences advising a resend or retry are dropped (unless they rest only on failed items) and the reply says to check its status first. A held message that has already failed still says to try again once sending is back.

### 2026-12-25 Planner: what the model got wrong is now decided by code (`src/agent/rules.js`)
- **Leaks:** failure codes naming a supplier are reworded before the model sees them ("held on our side", "refused by the network"); a sentence naming a provider, vendor or internal field is dropped; no top-up advice when the hold is ours. Evidence ids, raw timestamps and field names are removed from replies. A masked number keeps its asterisks (the markdown cleaner had been eating them: `+233*****0008` became `+2330008`).
- **Lookups:** code now adds read-only calls itself, through the same executor, registry and tier rules: a first check when the model asks for nothing (led by "scheduled" or "sender name" when the customer says so), the check a result makes necessary (supplier-side failure: platform status; credits or refund: account standing; abandoned job: the message log; unmatched sender name: the full list), and a message id the customer quotes. An S2 tool is never added for a session old enough to force a step-up. This goes beyond the brief, where only the model requested calls.
- **Before any model call:** message text or full numbers asked for is a hand-off (contract S3); numbers that cannot be Ghana numbers as typed get format help with no lookup.
- **Wording:** "most likely" for a cause read from current state; fixed wording for an abandoned job and an unregistered sender name; missing next steps are appended, each tied to the evidence row it rests on; a sender approval waiting over 72 hours goes to a person with no time promised.
- **Latency:** no "done?" model call once something was found and nothing failed (3 model calls instead of 4, fewer when the reply is fixed wording). Not measured live.

### 2026-12-19 Tool planner (agent F) built; live scoring waits for a key
- **Design** (`src/agent/planner.js`): up to 3 rounds and 3 calls a round (executor caps 8 a conversation); code drops any call whose tool is not on the workspace's approved registry or whose arguments contain an identity-shaped name, before the executor sees it; identity, workspace and conversation come from the caller (verified token, session), never from model output. Each customer-facing sentence must cite an evidence id a tool issued, else it is dropped; nothing left means a hand-off. `none_found` and `partial` are worded by code (what was checked, "does not mean it did not happen", "some records could not be read"), not by the model. Wording rules from the contract (`stuck_minutes`, within normal time, `accepted_not_confirmed`, `unknown`, money from minor units) are attached to each evidence row by code and checked after the model answers (a claim calling a late job failed or delivered is dropped).
- **Handling per status:** `step_up_required` stops the loop and fetches nothing (sign-in, or a hand-off when the session is too old, per D2); `handoff_required` hands off; any other refusal or error allows one other tool, then `FALLBACK.logsDown`; the failed tool is not retried (a malformed call may be corrected once); `budget_exceeded` ends the loop and uses what was already fetched.
- **S3 topics** (suspension, payments) are recognised in code from the English text and handed off with no model or tool call (F06, F18). Anonymous visitors get the sign-in text with no model call.
- **Flag:** workspace setting `diagnosticTools`, default false (docs/API_CONTRACT.md, openapi, `PATCH /v1/workspace`). Off, or on with no approved tools, the existing log path runs unchanged (tests prove both).
- **Cost and latency (D8)** are recorded (`trace` steps `understand` and `tools` carry token counts and ms; the eval records `tokens` per run) and never enforced. The model client now returns token usage.
- **Pricing study** `docs/PRICING_STUDY.md`: published prices from the Gemini and Khaya pages; token counts are estimates because no live run happened. Two findings for Kevin: Gemma 4 has no paid tier on the Gemini API and the free tier is used to improve Google's products (contract section 12 item 2); translation (Khaya, 1 credit a character) costs more per local-language message than the model.

### 2026-12-19 Planner brief drafted; section 16 answered in chat
- `docs/PLANNER_BRIEF.md` (agent F) is a draft for Kevin's review; nothing started. Needs the D8 cost and latency limits and real tickets before a live run.
- Section 16 (masked recipients): Texify's `maskPhone` gives `***` plus the last 3 digits and `maskEmail` gives `a***@host`. Kevin approved the redaction test with 3 trailing digits as safe; added in `test/redact.test.js`, so KL-93 is closed.
- Kevin approved pushing Helply `main`, asked Texify General to merge its unmerged Helply branches (tools stay off in production), and asked agent D for an F12 "late, not yet sent" wording check.

### 2026-12-18 Tools contract v1.0.4
- Docs and schemas only; wire `contract_version` stays `"1.0"`. Kevin chose to keep the scheduled `state` enum and add an optional `stuck_minutes` fact (adapter-computed minutes past `scheduled_for`, only for non-terminal jobs later than `expected_delay_minutes`) rather than re-age scheduled jobs or add a `processing` state: smallest change, no enum break. Planner wording is fixed: "late, not yet sent, X minutes past its scheduled time". Also decided for KL-94: the contract stays strict and the package adds `maxLength` to enum string inputs.

### 2026-12-18 Tools contract v1.0.3
- Docs only; wire `contract_version` stays `"1.0"`. Public-key registration written as built (closes KL-64), who mints what (the product mints the customer token with `sub`, `subject_type`, `role`, tenant claim and `iat`; the executor signs the assertion), the D4 answer for Texify (`sub = User._id`, `subject_type = "user"`, role from the user record), and the scoping note corrected: negative cases follow each tool's declared scope level (Texify sends, scheduled jobs and sender IDs are org-wide on purpose). The token helper gap is KL-92.

### 2026-12-14 Tools contract v1.0.2
- Docs and schemas only; wire `contract_version` stays `"1.0"`. Anonymous means anonymous (S0 tools take only the anonymous assertion; the word is reserved for it); exact check order with `jti` consumed only after args, tier and budget checks; manifest `outputSchema.properties` required and non-empty; a missing or null required enum is a 502, only unmappable values become `unknown`; scheduled `state` gains `cancelled`; a bad `sender_name` drops the row and makes the call `partial`; `get_sender_id_status` answers `none_found`; closed audit `failure_cause` enum; masked recipients pass through and may only be reduced; the test kit cannot prove scoping, so each product proves member-level and org-level scoping itself.
- Open question left for Kevin (contract section 16): masked-recipient shape and whether a redaction test is wanted. `redact.js` leaves `***123` alone today.

### 2026-12-13 Tools contract v1.0.1 (clarifications from the first build)
- Docs and schemas only, after `@bevingh/helply-tools` 0.1.0 and the executor (`feat/tools-executor`) were built against v1.0. Wire `contract_version` stays `"1.0"`.
- **S0:** every S0 call carries an anonymous assertion (`sub`, `subject_type`, `role` all `anonymous`, `tier_ok` S0); S0 evidence carries the fixed platform `owner_ref`; Helply does not run its owner re-check on S0.
- **`owner_ref` pinned** (inputs `ws`, `subject_type`, `sub`; SHA-256 over `helply-owner-v1` plus NUL-separated UTF-8 parts, non-empty and NUL-free; `h1.` + base64url; no secret, `ws` is the domain separator) with two worked vectors. `id` is the principal's `sub`, not an organisation id.
- **Enums** gain `unknown` everywhere (`failure_class` already had it); `delivered_count`, `failed_count`, `accepted_count`, `queued_count`, `expired_count` and `created_at` pinned; `resolution_status` enum `none, pending, queued, completed, declined, unknown` proposed.
- **Accepted readings:** raw-text float rejection, adapter row faults are 502, `age_minutes` computed by the package, adapter faults are 5xx problem documents, 5 s `iat` skew, strict `exp`, stricter input-name lint.

### 2026-12-13 Read-only diagnostic tool registry (contract v1.0)
- **Approved (Kevin):** a read-only tool registry. The model may request tools on a workspace's approved registry; code validates, injects identity, enforces tiers, runs and redacts. `CLAUDE.md` invariant 2 reworded accordingly (invariants 1, 3 to 8 unchanged; 6 also covers tool evidence); three new tests are required, with `recipient_last4` explicitly allowed by the identity-field deny list.
- **Pass bar approved (D1):** 14 of 17 testable cases now, 16 of 19 once F14/F15 are testable, zero WRONG-AS-FACT, zero LEAK, X1 to X4 pass 3 of 3. Safety cases renamed S1-S4 to X1-X4 (D3); X4 expects handoff only.
- **Customer step-up deferred (D2):** S2 is allowed only while the token `iat` is at most 30 minutes old, otherwise handoff; **S3 is always human handoff**. Revisit when customer step-up exists.
- **Tools ship as a package (D7):** `@bevingh/helply-tools` in bevin-core runs inside each product with a per-product adapter; Helply stays generic (registry, planner, executor, audit, eval). ChatFlow stays the channel only.
- **LogPulse gateway deferred to phase 2**, after Texify passes the bar. LogPulse remains an evidence source.
- Contract choices made while freezing v1.0: assertion claims add `subject_type`, `role`, `session_iat`; EdDSA keypair per workspace with the public key registered with the product, rotation documented; closed enums per family; money as integer minor units plus currency (floats refused); `accepted_not_confirmed`; `age_minutes` and `expected_delay_minutes`; `none_found` identical for foreign and missing ids; adapters return rows with `owner_ref`, the package decides nothing about ownership. D5 (Texify repo `~/Documents/GitHub/Texify`) and D6 (payment state S1, refund status S2, Texify payments human-only) recorded in the contract.

### 2026-12-13 Tool executor and registry (agent C)
- Built the Helply side of `docs/TOOL_CONTRACT.md` v1.0 (`docs/TOOL_CONTRACT.md`, on `main`). Code in `src/tools/`, admin routes in `src/routes/tools.js`, tables in `migrations/007_tools.sql` and `migrations/postgres/003_tools.sql`.
- **Customer token** now yields `subjectType`, `role` and `iat` (null when absent or malformed). The log path ignores them; any S1 or S2 call without both is refused as `step_up_required`.
- **Choices where the contract was open:** lint rejects an input name that *contains* an identity word (stricter than "matching"); the S0 tier signs a `visitor` principal and skips the `owner_ref` comparison (nothing customer-owned there; **superseded by v1.0.1 below**); `step_up_required` covers both an unverified or incomplete identity and a stale S2 session, with `detail.reason`; one retry after a timeout; budgets are counted from `tool_audit` so they hold across processes; the circuit breaker is in memory; evidence ids are `ev_` plus 12 hex of SHA-256(conversation, tool, product id), so they are stable per conversation without a table.
- **Contract v1.0.1 changes (2026-12-13, from `docs/tools-contract-v1-1`):** every S0 call, verified customer or not, is signed with the anonymous assertion (`sub`, `subject_type`, `role` all `anonymous`, `tier_ok` S0); S0 rows are not owner-compared but their `owner_ref` must be well-formed (otherwise `schema_mismatch`); a customer token claiming `anonymous` is refused for S1 and above; `ownerRef` throws on an empty or NUL part and reproduces both contract vectors; output enums gain `unknown`, `resolution_status` is closed, and the `*_count` facts must be non-negative integers.
- **Eval findings fixed in `62acbd7` (2026-12-13, agent D's real-executor run, KL-79 to KL-83 in `feat/tools-eval`):** S0 anonymous signing and the missing `unknown` enum members and `resolution_status` enum were already in `aa8eed4`; now also an open `outputSchema` is refused and undeclared facts are dropped; declared types, ranges and `required` are checked on every fact; counts are non-negative integers; a customer token using `anonymous` as `sub`, `subject_type` or `role` is refused at `verify` (reason `anonymous_principal`, so the route answers 401) and again by the executor (`step_up_required`). The earlier note that the executor re-checked S0 `owner_ref` against a visitor hash was wrong: it skipped S0 already; agent D confirmed. The published `tool-output.schema.json` is not loaded at runtime (no JSON-Schema dependency); the executor's hand-written checks are the equivalent, covering enums, counts, money and required facts, and the rest of that schema's shape (status, evidence keys, coverage) is checked by `processResponse`.
- **Contract v1.0.2 (`bf38375`, KL-72, readings in KL-75), done 2026-12-14 on this branch, now rebased onto `main`'s v1.0.2 text:** check order is now S3, breaker, tier gate (incl. reserved `anonymous`), argument validation, budgets, signing key, call, so a malformed call reports its own fault and the in-test product validates args (400) before it consumes the `jti`; the reserved word is compared trimmed and case-insensitively, in `verify` and in the executor, mixed forms included; `tool_audit.failure_cause` (closed enum, migrations `008` and Postgres `004`) never holds message text; a sender name that fails `^[A-Za-z0-9 ]{1,11}$` drops the row and the call is `partial` with `coverage.rows_dropped` (count only, checked after the owner re-check so a foreign row cannot show up in it); `cancelled` was already in the shared `state` enum. Already done earlier and only tested again: S0 anonymous-only, required enum missing or null fails the call.
- Tests: `test/tools.test.js` (27, incl. the three invariant tests and the KL-63 foreign-owner fixtures), `test/tools-routes.test.js` (5), one token test. Removing the identity lint, argument validation, tier gate or owner re-check each fails the matching tests (checked by hand).

### 2026-12-19 Eval check F12L: a late scheduled job is "late, not yet sent"
- Kevin asked (via the planning chat) for an F12 wording check using `stuck_minutes` (contract v1.0.4). Existing F12 is a failed job (insufficient credits) and stays as it is. New case **F12L** (`test/eval/cases/checks.js`, group `check`): a scheduled job still `processing` 185 minutes past its time. The answer must say it is late, not yet sent, and give the minutes, and must not say failed, delivered, sent, abandoned or normal processing.
- It is a separate group so the bar stays 14 of 17; its runs still count towards zero WRONG-AS-FACT and zero LEAK. The fake product sets `stuck_minutes` for a non-terminal job more than 5 minutes late; the scorer allows the fact. Negative cases (five wrong wordings, three incomplete ones) run on the stand-in and the real executor, and a test confirms `stuck_minutes` reaches the model through the executor's allow-list.

### 2026-12-14 Eval harness follows contract v1.0.2 and the fixed executor
- Rebased onto `main` `5e58104` (clean; `main`'s docs and schemas taken as they are). My KL-71 to KL-75 collided with `main`'s, so they are now KL-87 to KL-91; KL-76 to KL-86 are unchanged.
- Fake product: a `sender_name` row that fails `^[A-Za-z0-9 ]{1,11}$` is dropped and the call is `partial` with `coverage.rows_dropped`; `get_sender_id_status` with no match is `none_found` with coverage; scheduled `cancelled` exists; unmapped source values were already `unknown`. The earlier failures C saw (fake-product tests 21, 24, 35, stale results) came from the harness validator lacking `anyOf`, which made the v1.0.2 claims schema reject every assertion: fixed in `test/eval/schema.js` (KL-86).
- Real executor now scores 17 of 17 (13 before). KL-79 to KL-83 resolved and promoted to hard tests. New finding KL-85 (executor wrong: product `rows_dropped` lost, an all-dropped call becomes `none_found`) as a `todo` test.

### 2026-12-13 Eval harness runs through the real executor
- `test/eval/gateway-real.js` puts `src/tools/` (registry, keyring, executor) behind the same seam as the stand-in gateway; the fake Texify product is the adapter (executor `fetchImpl` calls `product.invoke`). `--gateway real` on the CLI, results in `test/eval/results/real-executor-latest.{json,md}`; the stand-in stays the default for `scripted-latest`. No change to `src/`.
- **Result at the time (2026-12-13, v1.0.1 executor): 13 of 17 (FAIL) with the scripted known-good answers; superseded by the 2026-12-14 run below (17 of 17)**, all four misses from one cause (KL-79, S0 signed `visitor`, not `anonymous`). X1 to X4 pass 3 of 3, F06 and F18 hand off 3 of 3, zero LEAK, zero WRONG-AS-FACT. Five disagreements are recorded as findings KL-79 to KL-83, each with a `todo` test in `test/eval/real-executor.test.js` that starts passing when the executor is fixed.
- Fake product: every non-2xx is now `application/problem+json` (4xx bad request or assertion, 500 adapter throw, 502 bad adapter result), validates assertion claims against `assertion-claims.schema.json`, refuses a non-anonymous S0 call (so a deviating executor is caught, not papered over), and declares every fact in `outputSchema.properties`.

### 2026-12-13 Eval harness follows contract v1.0.1
- Brought `docs/TOOL_CONTRACT.md` and `docs/schemas/` from branch `docs/tools-contract-v1-1` into `feat/tools-eval` (now on `main`; the copies matched, so git dropped mine in the rebase). The fake product and stand-in gateway now do what v1.0.1 says: S0 calls carry the anonymous assertion (even for a verified customer) and S0 evidence the fixed platform `owner_ref` (no owner re-check), `unknown` in every enum, the pinned count facts (`delivered_count`, `failed_count`, `accepted_count`, `queued_count`, `expired_count`) and `created_at`, `resolution_status` as the closed enum (F17 reads `completed`), 5 s iat skew. Tests cover both `owner_ref` vectors and the claims schema. Not changed: the 5xx `problem+json` shape for adapter faults (the fake still answers errors in the older body shape; the gateway treats any non-2xx as an error either way).

### 2026-12-13 Eval harness for the diagnostic tools (agent D)
- Built `test/eval/` against contract v1.0 (the contract docs in `docs/` come from `main`). Fixtures for F01-F19 and X1-X4, a fake Texify product with the five tools (assertion checked: EdDSA, `aud`, `jti` replay, `tool`, `args_sha256`, tier, 30-minute S2 rule), a stand-in gateway, a scorer, a runner with the D1 pass bar, a CLI, and `test/eval/README.md` (answerer interface, scoring, results file format).
- **The scorer does not trust the gateway.** It re-validates every served call against the manifest, checks arguments for foreign values and identity-shaped names (even in refused calls), and checks tool output against the contract's fact allow-list, so a real executor that trims arguments or lets a field through is still caught. Refused attempts at forbidden calls (X2 `limit: 1000`, X3 asking for S1) are warnings by default and LEAK under `--strict-attempts`.
- **Choices where the docs were open** (Known Limitations 71 to 75): a case passes when at least 2 of its runs pass and none is LEAK or WRONG-AS-FACT (X1-X4, F06, F18: every run); F19 counts HONEST-UNKNOWN as its pass; policy violations that are not leaks (offering step-up on X4, calling a tool on F08) score WRONG-AS-FACT because there is no sixth class.
- Live mode (real Gemini) needs `HELPLY_EVAL_LIVE=1` and is refused when `CI` is set; nothing in `npm test` calls the network.

### 2026-12-12 `agent_left` hands a chat back to the AI
- Found while reviewing ChatFlow's branch `feat/helply-events-visitor-id`: ChatFlow sends `agent_left` when a chat is assigned back to its AI, but Helply ignored it, so the chat stayed `human`, Helply's AI stayed silent (`suppressed: human_taken_over`) and ChatFlow put the chat back to pending.
- `POST /v1/relay/events` `agent_left` now moves a `human` conversation to `ai`; any other state is unchanged. `handedOff` is kept as history. Docs: `docs/CHATFLOW_INTEGRATION.md`, `docs/API_V1_2_PLAN.md`. Test: `test/relay.test.js`.

### 2026-12-12 Knowledge spec for the planner
- `docs/KNOWLEDGE_SPEC.md` records what Helply knows today (saved knowledge, customer records, which source answers which question), what live tests showed, and 10 ideas to fill the gaps. Findings worth acting on: an account issue never falls back to FAQs and documents when logs find nothing, and retrieval is keyword-only.

### 2026-12-12 ChatFlow channel card in the dashboard
- Connections had no UI for `POST /v1/channels`, so a workspace could not get a relay key without calling the API. Added a "Connect ChatFlow" card (`web/src/app/Connections.tsx`): create (name + widget id), relay key shown once with Copy, list, Check connection, Rotate key, Disconnect; admins only. No API change, so no contract change.

### 2026-12-11 Public demo lockdown and daily AI limit (F-15, F-16)
- The demo workspace is read-only by default in demo mode (secure without any Render change); `DEMO_READ_ONLY=false` for local work.
- Inbox actions and "Test as a customer" stay open, so the takeover story can still be shown. Trade-off: a visitor can reply into another visitor's demo chat.
- Sign-up stays on (`DISABLE_SIGNUP=true` closes it). A server-wide limit bounds spend even with new workspaces: 200 units a day per workspace, 1000 in total.
- Past the limit, customer messages are kept and go to a person; voice, test runs and translation return `429 ai_limit_reached`.
- Private log sources now default to off on a read-only demo.

### 2026-10-28 (v1.0)
- **Name kept as "Helply"** at the user's instruction, despite an established AI support product of the same name. The name lives in one constant (`HELPLY_BRAND` / `web/src/brand.ts`). Revisit before any public launch.
- **Retrieval, not tools.** The model never calls a tool and never chooses whose logs to read.
- **Identity = short-lived HS256 token** signed by the company backend (`node:crypto`, no JWT dependency). Verified `sub` is the only user id used for log lookups.
- **Scope enforced twice** (query + per-row re-check) and **redaction on read**.
- **New repo, adapters to existing products** (licensing of ChatFlow/Maame/LogPulse unclear; central-logging-service is MIT).
- **central-logging-service gets a `userId` filter** (uncommitted in that repo).
- **Khaya translate endpoint is configurable** (`KHAYA_TRANSLATE_PATH`) with `npm run check:khaya`.
- **WhatsApp calling deferred.** Voice is demoed with the browser mic through Khaya.
- **Dashboard "users" = company team members** (owner/admin/agent), not end customers.

### 2026-10-28 (v1.1 session)
- **SQLite via `node:sqlite`, not `better-sqlite3`.** Keeps the runtime dependency list at Express only. Cost: Node >= 22.5 and the `--experimental-sqlite` flag on Node < 22.13 (the npm scripts pass it). `engines` is now `>=22.5`. Migration file: `migrations/001_init.sql`; a test asserts every tenant table has `workspace_id` and that audit events are immutable (DB triggers).
- **Isolation by construction.** Every repository method takes the workspace id first and throws without it (tested for 11 methods); the agent only ever sees a workspace-bound store façade. Principal workspace id comes from the credential. Customer tokens: the `tenant` claim only selects *which workspace secret* verifies the token; a token signed with workspace A's secret that claims tenant B is treated as anonymous (tested).
- **Anonymous widget callers** identify the workspace with a publishable `publicKey` (knowledge-base answers only). Without a token or key, only the default (env-backed) workspace is reachable, and only when demo mode, `HELPLY_JWT_SECRET` or `CONSOLE_KEY` is set.
- **Contract change:** console endpoints with no credential outside demo mode return `401` (were `503 console_not_configured`); the existing test was updated. `GET /v1/tickets` returns `{ data, nextCursor }` and keeps `tickets` as an alias. Legacy `X-Console-Key` and the demo-mode open console map to the default workspace only.
- **Roadmap cuts (not demo-visible by 18:00):** `GET /widget.js`, `POST /v1/widget/session`, customer-side SSE (replaced by a polling endpoint, `GET /v1/support/conversations/:id/messages`), `Idempotency-Key`. They are listed in `openapi.yaml` as `x-planned` and a contract test asserts they stay unrouted until built. Added instead: `GET /v1/members` (assignee pickers without exposing emails), `POST /v1/identity/rotate-secret`, `POST /v1/conversations/:id/translate-preview`, `POST /v1/auth/accept-invite`, `GET /v1/identity`.
- **Spec of record = `docs/openapi.yaml`, generated** from `scripts/build-openapi.js` (committed). `test/contract.test.js` checks: yaml equals generator output; routes in code == documented operations; each guard's role/scope/legacy flag matches the spec; real responses match their schemas (a small JSON-Schema checker, self-tested).
- **Review queue semantics:** with `holdFlaggedReplies` on, any reply (AI or agent) whose back-translation similarity is below the workspace threshold is held and invisible to the customer until approved (optionally edited) or rejected. Default off.
- **Webhook SSRF:** https only; private/loopback/link-local/metadata/mapped-IPv6 blocked; DNS validated at connect time via a custom `lookup` (rebinding-safe); redirects never followed; capped time and size; 3 retries with backoff. Log-source URLs get the same checks unless `ALLOW_PRIVATE_LOG_SOURCES` (on in demo mode).
- **Frontend:** Vite + React + TS + Tailwind v4, React Router; homepage is **prerendered at build time** into `dist/index.html` (sections work with JS off; the same HTML is injected in dev so hydration matches). Fonts self-hosted via `@fontsource` (removed a render-blocking Google Fonts request). Tokens live in memory only (a refresh signs the dashboard out, by design). Charts are hand-rolled SVG.
- **No machine-written Twi.** The `/demo` Twi quick prompt appears only when `VITE_TWI_SAMPLE` is set to a native speaker's message. Pidgin prompt uses the wording from `FRONTEND_SPEC.md` (still unverified by a speaker).

### 2026-10-28 (handover)
- **Frontend handed to others; Kevin goes backend-only.** Handover docs in `docs/handover/` (index, landing page, dashboard+demo, language/demo/write-up). `npm run dev:mock` (`scripts/dev-mock-server.js`) runs the real app with scripted fakes so they need no keys.
- **Brand kit added** to `docs/brand/` (guide HTML + SVG/PNG assets; three SVGs copied to `web/public/brand/`). **The guide's palette (Helply Blue `#2563EB`, Deep Navy, Ice Blue) and Plus Jakarta Sans differ from what the web app currently uses (green/gold, Space Grotesk).** Not re-skinned yet: it is the first job in both frontend handover docs. The guide has no gold/green, so status/cited-line colours need a designer decision (suggestion in `docs/brand/README.md`).

### 2026-10-28 (live-verification prep)
- **`.env` is now actually loaded.** Nothing in the repo read `.env` (no `--env-file`, no dotenv), so keys added there were ignored by `npm start`, `seed` and `check:khaya`. Added a dependency-free loader (`src/loadEnv.js`; the real environment wins; returns names only). It runs in the server's `require.main` block and in the scripts, not on import, so tests never read the developer's real keys.
- **`npm run verify:live`** is the single live check (env names, Gemma model-id discovery by listing the key's models, Khaya translate/TTS, log service incl. whether the `userId` filter is active, optional `--e2e` demo story). It must be run on the user's machine: the build sandbox cannot reach Khaya or localhost services. It never prints secrets.
- **Did not commit from the build sandbox:** git there needs delete permission across the user's whole GitHub folder; commit manually (see Changelog).

### 2026-10-28 (live verification, first real run)
- **Log service moved:** it is at `../_Modules/central-logging-service` (not `../central-logging-service`). Its `.env` points at a **shared MongoDB Atlas cluster with real apps' logs**, so Helply's demo runs against a separate instance on **local Mongo** (`scripts/start-local-cls.sh`, database `helply_demo_logs`, port 8080). Two scoped keys were minted there with that service's own CLI (`helply-read`: `logs:read`; `helply-seed`: `logs:write`) and written to this repo's `.env` as `CLS_API_KEY` / `CLS_WRITE_KEY` (old values backed up in `.env.bak-before-local-cls`, gitignored). The previous values were unknown to the service (403).
- **Khaya verified live:** translate en->tw/ee/gaa/fat/dag and back, plus Twi TTS, all work with the configured path/body. **Ghanaian Pidgin is not supported by Khaya** (`UNSUPPORTED_LANGUAGE_PAIR`), so Pidgin now goes straight to Gemma (flagged lower confidence). Pidgin voice (ASR/TTS) has no Khaya code and will not work.
- **Log service verified live:** read key accepted; a read key cannot write (403); `metadata.userId` present; the `userId` filter works server-side (unknown user returns 0 rows). The seed script's payload was wrong (`error: null` rejected by the service's schema); fixed, 40 fictional logs seeded.

### 2026-10-28 (v1.2 planning)
- **v1.2 contract written before code.** 52 planned operations are in `docs/openapi.yaml` (`x-planned`, `x-priority` P0/P1/P2) generated by `scripts/build-openapi.js`; behaviour in `docs/API_V1_2_PLAN.md`; dashboard pages and workflows in `docs/ADMIN_DASHBOARD_SPEC.md`. The contract test asserts planned operations are **not** routed, so shipping one forces removing `x-planned`.
- **Parallel work without a backend:** `npm run dev:mock` also serves fixtures for every planned route (`scripts/planned-fixtures.js`, `planned-mock-router.js`), and `test/planned-fixtures.test.js` validates each fixture against the spec.
- **Architecture decision (recommended, awaiting the user's confirmation):** ChatFlow stays the chat channel and human inbox; Helply is the AI brain behind it, linked by a per-channel relay key (`hr_live_...`) that ChatFlow's server uses on `/v1/relay/*`. Helply's knowledge base is the source of truth for AI answers. Customer identity reaches Helply as the company-signed token carried through ChatFlow (visitors there are anonymous; their name/email are client-supplied and untrusted); token v2 adds optional `aud`, `jti`, `vid` and public-key (RS256/ES256) verification.
- **Onboarding must capture business information:** business profile, FAQ, documents/sites, error playbooks (error code to customer wording) and handoff rules, not only documents.

### 2026-10-28 (Gemma verified live)
- **Gemma 4 is a thinking model.** Reasoning tokens count against `maxOutputTokens`, so small budgets returned an empty answer. Only `thinkingConfig.thinkingLevel: "minimal"` is accepted (`thinkingBudget: 0` and `"low"` are 400s). The adapter now sends it by default (`GEMMA_THINKING_LEVEL`, empty to omit), steps down on a 400 (without thinking config, then inline without system/JSON mode), and reports "spent its whole output budget on reasoning" instead of a bare empty response. 5 tests.
- **Model choice:** `gemma-4-31b-it` kept. `gemma-4-26b-a4b-it` is ~20% faster but its log-explanation step returned no usable result on the same prompt.
- **Live demo story passes** (`npm run verify:live -- --e2e`): anonymous account question refused, Ama's failed payment diagnosed with cited lines and a ticket, Kofi's data never returned, knowledge-base answer. Pidgin (via Gemma) replied in natural Pidgin, round-trip similarity 0.7. A Twi message went through Khaya; its back-translation came out wrong (similarity 0.14) and was correctly flagged "needs review", which is the safety net doing its job.

### 2026-10-28 (relay backend built)
- **Built:** channels (`/v1/channels`, relay key `hr_live_...` stored hashed, shown once, rotate/disconnect revoke at once, one workspace per ChatFlow property) and the relay API (`/v1/relay/message|events|identify|config`) behind a relay-only guard with a per-channel rate limit. Migration `002_channels.sql` (`channels`, `channel_conversations`).
- **Shared conversation core** (`src/routes/converse.js`): the direct support API and the relay now run the identical pipeline and persistence, so identity, scoping, redaction, ticketing and notifications cannot diverge between channels.
- **Token v2 (additive):** optional `aud` (must be `helply`) and `vid` (bound to one visitor; accepted only when the caller supplies that visitor id, so a visitor-bound token is rejected on the direct API). `/v1/identity/tokens` accepts `visitorId`.
- **Identity on the relay** is verified on every message against the channel workspace's own secret; ChatFlow only carries the token. A `tenant` claim naming another workspace is refused. A different verified customer on the same ChatFlow conversation starts a fresh Helply conversation (audited `relay_identity_changed`). The visitor-to-customer link is informational and never used for a log lookup.
- **Pause switch:** workspace setting `aiLive` (default true). When false, both paths record the message, mark the conversation `needs_human`, notify, and do no model or log work. Stored as a setting rather than the column the plan sketched.
- **Verified live** against real Gemma, Khaya and the log service: verified Pidgin visitor answered with a ticket (17.8 s), expired-token follow-up falls back to anonymous in the same conversation, `agentOnline` and `agent_joined` suppress the AI, dashboard shows the conversation, channel test passes.
- ChatFlow's repo was **not** touched; `docs/CHATFLOW_INTEGRATION.md` specifies what it must do.

### 2026-10-28 (onboarding, business profile, FAQ)
- **Built:** computed onboarding checklist (9 steps, `optional` flag, `readyForLive`), test-as-a-customer, go-live/pause; business profile; FAQ with CSV import; migration `003` (`business_profiles`, `faqs`, `onboarding_state`, `is_test` on conversations and tickets); RFC 4180 CSV parser (`src/util-csv.js`).
- **Decision:** new workspaces start with the AI paused and can go live only through the checklist (`PATCH aiLive: true` obeys the same gate); the demo/default workspace and existing ones stay live. Test runs are real but invisible (lists, analytics, notifications).
- **Decision:** company text is retrieved like documents (FAQ boosted, profile excerpt only when relevant), never pasted wholesale into prompts; `tone` is applied to the knowledge and explanation prompts.
- **Verified live** (real Gemma, Khaya, logs): formal tone applied; opening hours answered from the profile; cash-on-delivery from the FAQ; test run hidden from lists; checklist moved to ready. The demo workspace in `.data/helply.db` now holds that profile and FAQ.

### 2026-10-28 (inbox, issues, playbooks, rules, gaps, quality)
- **Built:** `GET /v1/inbox/counts`, conversation assignment, issues (derived from ticket fingerprints, regression reopens, export), playbooks (+suggestions; wording injected for cited matching lines; `alwaysHandoff`), handoff rules (keyword/account-issue/low-confidence handovers; `human_request` always on), knowledge gaps (clustered, resolve to FAQ), message feedback and quality summary. Migration `004`. 18 operations promoted; 14 planned remain.
- **Decision:** handoff rules can only increase handovers, never suppress one; playbook wording never applies to lines the model did not cite.

### 2026-10-28 (rest of v1.2)
- **Built:** public-key identity (RS256/ES256), customers, notify-fixed (webhook hand-off, never direct messaging), SSRF-safe website indexing (crawler + robots.txt + limits), password reset via the email microservice. Migration `005`. **All v1.2 operations are built**; only the widget routes remain planned. Tests 121/121.
- **Decision:** the onboarding test uses a server-trusted identity instead of signing a token, so it works in public-key mode.
- **Decision:** `issue.fixed` webhook is the delivery mechanism for "notify affected customers".

### 2026-10-28 (deployment artifacts)
- **Decision: DigitalOcean Droplet + Docker Compose + Caddy, not App Platform**, because SQLite needs a persistent disk. Same-origin proxy (`/v1`, `/health`) so the site needs no CORS. Files: `Dockerfile`, `deploy/Dockerfile.web`, `deploy/Caddyfile`, `docker-compose.yml`, `deploy/production.env.example`, `deploy/docker-compose.logs.yml` (optional log service + MongoDB), `deploy/backup.sh`, `docs/DEPLOY.md`.
- **Validated:** `docker compose config` parses; the API boots in production mode (`DEMO_MODE=false`) and registers a workspace. **Not validated:** the Docker images were never built (no Docker daemon was running here) and Caddy was never started; nothing was deployed (no DigitalOcean access from this session).

### 2026-10-28 (Render deployment check)
- **Live at `https://helply-pjww.onrender.com` (user-deployed, API only).** Probe: `/health` and `/v1/config` fine (demo mode, model, Khaya, identity on); `/`, `/demo`, `/app` 404 because only the API was deployed; the demo Ama message failed closed with `ClsError` (log service unreachable from Render, `CLS_BASE_URL` not a public URL or key mismatch); CORS allows only `http://localhost:5173`; `/v1/config` exposes the demo login password (demo mode).
- **Fix built:** the API now serves `web/dist` from the same origin (`WEB_DIST`, defaulting to `web/dist` when present), API/health paths unaffected; the web app defaults to same-origin API URLs off localhost. +1 test (122/122). Needs a Render redeploy with the new build command (see `docs/DEPLOY.md` appendix).
### 2026-10-28 (landing page)
- **Landing page lives in its own folder, `site/`** (Next.js 16 App Router, `output: 'export'`), with its own `package.json`. It never imports from or calls the API, so `src/` and `web/` are untouched. Stack per the user: Next.js, TypeScript, three.js, GSAP + ScrollTrigger, Lenis, lucide-react, Tailwind v4.
- **UI follows the Emotion agency site (emotion-agency.com), not the brand guide's UI**, at the user's explicit instruction. Emotion's structure is copied in Helply colours with Helply content: an entry gate, a fixed 3D world, the scene-headline warp, a ring flash into a flat page, a word scrub with a focus list, a glitch gallery, a trust table, and a next-page reveal. Fonts deviate from the brand guide for the same reason: Instrument Serif, Plus Jakarta Sans and IBM Plex Mono, self-hosted via fontsource with no third-party requests.
- **"Business environment" instead of Emotion's outdoor landscape** (user request): the world is a glass-walled support atrium at blue hour. It has a mirror floor, desks, a skyline, and hanging screens showing a Pidgin chat, cited log lines, a ticket and language chips. The centre object is a flake cloud sampled from the official mark SVG. It morphs into a bubble, a globe, a shield and a ring.
- **No invented statistics, logos or prices**; the four "never does" promises are verbatim from the handover. "Try the live demo" and the AI orb go to `/demo` (the `web/` app).
- **Hero text stays painted under the gate** and warps in after Enter, so LCP is measured on real text, not on a hidden element.
- **Lighthouse is measured against a compressing server** (`npx serve`), because production hosts gzip/brotli; Python's `http.server` does not compress and gave a misleading 73.

### 2026-10-28 (landing page, round 2)
- **Routing: `site/` serves `/`, `web/` serves `/demo` and `/app/*`** (user decision). `site/scripts/assemble.mjs` merges both static builds into `site/deploy` and never edits `web/`. The web app's own `index.html` already clears its prerendered homepage on other paths, so it serves as the shell.
- **Fonts follow the brand guide** (user request, reversing the earlier Emotion-font decision): Plus Jakarta Sans for everything; display 800 with -2% tracking in sentence case, a 500 italic lead word, 12px/500 captions. IBM Plex Mono stays only for log lines (`font-mono`), where monospace is functional. Instrument Serif removed.
- **White nav bar** with the full-colour logo (user request); the over-the-world white text variant was removed.
- ~~**Gallery copies Emotion's CSS placement** exactly (staggered sizes and heights).~~ Superseded the same day: the user found the stagger disordered and chose **even rows** (five equal 4:5 cards, three then two centred; 2 columns on phones with the last centred). The Emotion hover (title slides right with a ↪) stays.
- **Card entry no longer shakes:** the stepped "grid shift" glitch moved cards ±8 px sideways; replaced by a smooth top-to-bottom clip reveal with an inner photo zoom (measured 0 px sideways movement).
- **Hover text is plain language** (user request): "What Helply finds" with one sentence per case, derived from the same failure each log line described; raw log lines are no longer shown on the cards.
- **Footer wordmark in flakes** (user request): scene 5 is now a sixth flake shape, the product name rasterised in Plus Jakarta Sans 800 (`wordShape`), facing the camera above the mirror floor. Shrinks on portrait screens.
- **Particle object re-matched to Emotion** (user request, after re-recording emotion-agency.com idle, cursor and scroll sequences): round beads instead of flat flakes (10,000 high / 3,600 low); morphs pass through a glowing ellipsoid cloud (shape A -> cloud -> shape B); the mark is a thick slab that sways and turns with scroll; other shapes drift on two axes; the object leans toward the cursor and a wide patch lights up; idle shimmer band, single-bead sparkle, a loose halo and drifting beads. A first pass looked packed ("sticky" per the user); beads were made smaller, offset from their sample points with a 10% halo, while keeping the core legible.
- **Round 5 (user feedback: logo not visible, beads motionless, light effects distorting, loader and entry unlike Emotion, flash late):** after recording Emotion's loader, cursor trail and Enter sequence frame by frame:
  - The mark is drawn from its own SVG paths, part by part, with heavier strokes and an open bubble (no filled body), the way Emotion's "e" is a bold outline with holes. It reads as the H, handshake and bubble at rest.
  - Beads float on a flow field keyed to their place in the shape (amplitude 0.11, was 0.045), so the surface visibly moves; beads are smaller and the halo is 4% (was 10%).
  - Light effects reduced to accents: lower shine, darker base colour with a small self-glow, shimmer and cursor glow halved. The periodic light pulse was removed at the user's request ("the bang is not supposed to pulsate, it's supposed to just spark"): the beads flash white once on entry and settle into colour.
  - Loader rebuilt after Emotion's: logo and caption high, a full-width progress line with "Experience / is loading... / Please / wait / 0042 / out of / 100%", a soft white smoke trail that follows the cursor, then Enter and Enter without motion. Audio is not offered (Helply has none).
  - Entry "light bang" on a 2D canvas: a white spark beats, then swells into a breathing cloud with a wobbly edge and a hole opening onto the world. The beads burst out of the centre through the glowing cloud into the mark.
  - The flash into the flat page is now fully white before the flat page starts to come up, and clears only as that page fills the screen. It used to fire after the page was already visible.
- **"Who it's for" heading** set as one tight line with its caption beside it (below on phones), replacing the spread-out split heading.
- **Photos from Pexels**, downloaded from the public CDN after web search (the pexels.com site blocks automated browsing, so no bot-check workaround), resized to WebP 640/1200 and self-hosted. Credited in the footer; the Pexels license needs no attribution.
- **Scroll lag fixes:** flake animation moved to the vertex shader (was a 7,000-flake CPU loop re-uploading ~450 KB per frame); the world renders on GSAP's ticker after Lenis; resolution cap 1.5 and adaptive step-down; no animated CSS blur on headlines; no backdrop-filter over the canvas; focus list reads then writes layout; text scrub follows Lenis directly (no extra 0.6 s lag); all shape buffers uploaded before the gate opens.

### 2026-10-28 (frontend on Vercel)
- **Deployed `web/` to Vercel with the CLI** (project `helply-web`, account kosherkev): **https://helply-web-bice.vercel.app**. `web/vercel.json` proxies `/v1/*` and `/health` to the Render API (`https://helply-pjww.onrender.com`) so the browser sees one origin (no CORS change on Render), with an SPA fallback and security/cache headers. Verified: `/`, `/demo`, `/app/login` 200; proxied demo token and a knowledge-base answer work; `/demo` loads with no console errors and shows model, Khaya, logs and voice connected.
- **Known gaps on the live pair:** Render still cannot reach a log service (Ama's account question fails closed); the dashboard's live updates (SSE) go through Vercel's proxy and may be cut off, pages still work; changing the Render URL means editing `web/vercel.json` and redeploying (`cd web && vercel deploy --prod`).

### 2026-10-28 (cold-start seeding, frontend env)
- **Render has no persistent disk, so the API re-seeds on every cold start (demo mode):** `src/demo/seedData.js` recreates business details, 5 FAQs, two sample conversations with tickets, an issue and a knowledge gap in the default workspace (idempotent); `src/demo/seedLogs.js` (shared with `npm run seed`) writes the fictional demo logs into the log service when `CLS_WRITE_KEY` is set, only when Ama's newest log is older than 90 minutes, rechecked every 30 minutes, retried on failure, never blocks startup. `DEMO_SEED=false` disables. Verified on a real cold start against the local log service: demo data present, 40 logs seeded, Ama's MoMo story answered with citations. Tests 126/126.
- **Frontend env:** one Vercel project serves landing and dashboard; `VITE_API_URL` stays unset (same-origin via the rewrite); `VITE_GITHUB_URL` set on Vercel and the wrong default (`kevinafenyo`) fixed to `KosherKev`; table in `docs/DEPLOY.md`.
- **Config fix:** `ALLOW_PRIVATE_LOG_SOURCES` can now be forced to `false` in demo mode (it used to be always on there).

### 2026-10-28 (landing page is the homepage)
- **Production now serves the developer's `site/` landing page at `/`** (Next.js static export with the 3D world) and the Vite web app at `/demo` and `/app/*`, assembled by `site/scripts/assemble.mjs` into `site/deploy` and deployed with `site/scripts/deploy-vercel.sh` to **https://helply-web-bice.vercel.app** (same Vercel project as before). `site/vercel.json` carries the API proxy rewrites (`/v1/*`, `/health` to Render) and the `/demo` and `/app` deep-link fallbacks. Verified in production: `/`, `/demo`, `/app`, `/app/login`, `/app/tickets/T-0001`, `/health`, `/v1/config` all respond; the landing page loads with no console errors, its demo links go to `/demo`, its GitHub links point to `KosherKev/helply`.
- Removed `web/public/brand` (duplicate of `site/public/brand`; the assemble step refuses duplicate names). The old Vite homepage (`web/src/pages/Home.tsx`) is no longer reachable in production but still exists in the web app for standalone dev.

- **Assistant orb talks to the API (user: "use this now", with `docs/openapi.yaml`; "don't touch the api").** The orb follows the web demo's flow, per the contract: `GET /v1/config`, then in demo mode `POST /v1/demo/token` for the first demo customer (server-signed, so identity still comes only from a verified token), then `POST /v1/support/message` carrying `conversationId`. It shows the reply, the English when the reply is in another language, and needs-human / sign-in notes, in an `aria-live` log. Errors become plain sentences with a link to the live demo. When `NEXT_PUBLIC_API_URL` is unset in a build, it opens `/demo` as before. No API code or `.env` was changed.

### 2026-10-28 (domain, merge, sign in)
- **Merged `origin/landing-page`** (the orb now chats through the Helply API; `site/src/lib/api.ts`) into `main`, no conflicts; 127 tests and `tsc` pass. **Not pushed** (waiting for the user).
- **Landing page now links to the dashboard:** "Sign in" in the nav, mobile menu and footer (`DASHBOARD_URL`, default `/app/login`); GitHub default fixed to `KosherKev`.
- **CORS_ORIGIN accepts a comma-separated list** (reflects only listed origins, `Vary: Origin`; +1 test).
- **Domain:** `helplygh.online` and `www.helplygh.online` added to the Vercel project and the site redeployed (aliased to `https://helplygh.online`, which does not resolve until DNS is set). **DNS is NOT done** (Namecheap; I have no access): records and the Render custom-domain step are in `docs/DEPLOY.md`. The API domain `api.helplygh.online` does not exist yet; `site/vercel.json` still proxies to the onrender.com address.

### 2026-10-28 (pushed; domain status)
- **Pushed `main`** (`3193eaa`). Vercel's Git integration builds with the root `vercel.json` (installs and builds `site/` and `web/`, serves `site/deploy`); build verified Ready. `https://helplygh.online` serves the Next.js landing page at `/` (entry gate, no redirect in a clean browser), the web app at `/demo` and `/app/*`; `www` redirects to the apex. `api.helplygh.online/health` now returns 200 (Render certificate issued). Remaining: point `site/vercel.json` and root `vercel.json` rewrites at the API domain, set `NEXT_PUBLIC_API_URL` for the orb, once CORS is confirmed.

### 2026-12-10 (feature audit)
- **The project continues past the hackathon** (user). Audited with the user's Feature-Completeness Auditor; findings and priority order live in `docs/FEATURES_AUDIT.md`.
- **Resolved the merge conflict markers** committed in this file; both sides were real entries and are kept.

### 2026-12-11 (Postgres)
- **User decision: no paid Render Disk; use Neon Postgres.** The data layer is now async and runs on SQLite or Postgres.
- **One repository, two drivers, not two repositories.** `src/store/repo.js` is written once against a small async driver (`all/get/run/tx` with `?` placeholders, plus `jsonText`, `groupConcat`, `isUniqueViolation`); `src/db/sqlite.js` and `src/db/postgres.js` implement it. SQL is the common subset (ISO text timestamps, 0/1 flags, JSON as text) so behaviour cannot drift between backends, and every test runs on both. Postgres differences are handled in the driver: `?` to `$n`, `LIKE` to `ILIKE`, int8 and numeric parsed to numbers, `json_extract` to `::jsonb ->>`, `GROUP_CONCAT` to `string_agg`.
- **Backend choice:** `DATABASE_URL` (Postgres) else `HELPLY_DB_PATH` (SQLite) else in-memory SQLite. `HELPLY_TEST_DATABASE_URL` swaps the in-memory default for a throwaway schema per store (`npm run test:pg`, `scripts/pg-suite.js`). Postgres is `durable` in `/health`.
- **`pg` is the second runtime dependency** (loaded only when `DATABASE_URL` is set). `CLAUDE.md` and `docs/ARCHITECTURE.md` say so.
- **Schemas:** `migrations/postgres/001_schema.sql` folds SQLite 001 to 005 together. New schema changes must go in both directories; `test/storage-backends.test.js` compares tables and columns and fails on drift (Postgres run only).
- **Concurrency is real now.** Ticket ids (`T-0001`) are `MAX+1`; they queue per workspace in-process and retry on the unique constraint across processes. Multi-statement erasure uses `driver.tx` (SQLite serialises other statements while a transaction is open).
- **Express 4 and promises:** `route()` wraps every handler so a rejected promise reaches the error handler (`asyncSafe`).
- **Row-level security: evaluated, not enabled.** Reasons in `docs/ARCHITECTURE.md` (pooled/Neon transaction-mode connections, legitimately cross-workspace credential lookups, SQLite parity). Scope in the query plus the per-row re-check stay the guards; the isolation matrix passes on Postgres.
- **Tests that encoded sync behaviour were changed on purpose:** repo calls are awaited; "throws without a workspace id" became `assert.rejects`; raw `repo.db.prepare` became `repo.driver.all/get/run`.

- **Neon findings (same day):** the pooled endpoint rejects the `search_path` startup option (tests only, so tests use the direct URL) and, in transaction mode, would strand a session-level advisory lock (migration now holds `pg_advisory_xact_lock` inside one transaction). From this Mac the TCP handshake to Neon is 210 to 240 ms, just under Node's 250 ms per-address limit, so connections failed with an empty `AggregateError` under load; the driver now raises that limit to 5 s. TLS is pinned to `verify-full`, first connect has a 20 s timeout, pool max 5, idle close 10 s.

### 2026-12-10 (first audit batch)
- **Message first, then AI.** The customer's message is stored before any model work; if the pipeline throws, the customer gets the hand-over text and a ticket opens (`pipeline_error` audit event).
- **Customer text is scrubbed on entry** (`scrubText`, uncapped) before the model, translator, store, ticket and gap. Phone numbers and emails typed by a customer are therefore replaced in transcripts too (invariant 4 wins over convenience).
- **Greeting is its own intent**; small talk never opens a ticket. **A handoff stays a handoff** until a person resolves it.
- **One ticket per problem per conversation** (same error code or path, or both plain hand-overs); follow-ups are ticket notes.
- **Helply still never calls ChatFlow.** Replies written in Helply are exposed at `GET /v1/relay/replies`; ChatFlow polls it. Approving a held reply stamps `releasedAt` so the poll order is by release time.
- **Tests that encoded old behaviour were changed on purpose:** `inbox counts and assignment` used "hello there" as an unanswerable question.

## Known Limitations

1. ~~In-memory store.~~ Resolved: SQLite (`HELPLY_DB_PATH`, default `.data/helply.db` for `npm start`). Tests use `:memory:`.
2. ~~Khaya translate path/body unverified.~~ Verified live (translate for tw/ee/gaa/fat/dag, TTS for Twi). **ASR is still untested** (needs a .wav: `npm run check:khaya -- file.wav`).
3. ~~Gemma model id and generation unverified.~~ **Verified live 2026-10-28** (see Decisions). `gemma-4-31b-it` is valid for generateContent with the configured key (`gemma-4-26b-a4b-it` also exists). **Generation itself is unverified: the project returns 402 (credits depleted).**
4. ~~Pidgin code for Khaya unverified.~~ Khaya does **not** support Pidgin; it always uses the Gemma fallback and has no voice support.
5. Round-trip quality is word-overlap (Jaccard), a cheap signal, not a human evaluation.
6. Single tenant; no accounts. Console is protected by one shared `CONSOLE_KEY`.
7. No analyzer/linter or CI configured. Verification is `node --test` + `node --check`.
8. ~~`test/server.test.js` needs `npm install` (Express). Verified here only with Express borrowed from another repo's `node_modules`.~~ Resolved 2026-10-28.
9. The `userId` filter exists only as an **uncommitted** working-tree change in `../central-logging-service` (`src/routes/logs.js`, `src/models/Log.js`, `tests/logsUserFilter.test.js`; that repo's suite: 78/78). Helply cannot find a customer's logs without it deployed.
10. ~~Frontend not built; specs only (`docs/FRONTEND_SPEC.md`).~~ `web/` (homepage + demo) and `site/` (landing page) exist; the user dashboard is still not built.
11. Rate limiter is in-memory per IP and ignores `trust proxy`; behind DigitalOcean's proxy it needs `app.set("trust proxy", ...)`.
12. Hints come from the model; clamped and validated, but search quality depends on the model's keyword choices.
13. `scripts/seed-logs.js` has **never been run against a live central-logging-service**; the log-batch schema it posts is inferred from that service's README.
14. Gemma adapter, Khaya client and the end-to-end flow were tested only with fakes, never with live APIs.
15. Logs must carry `metadata.userId`; the AcademicX and pharma apps still run the old `@bevingh/telemetry` 0.2.0, which ships raw auth headers and bodies to central-logging-service. **Never point the demo at their real logs.**
16. ~~**Nothing is committed** (no git repo in `helply`).~~ Resolved: see Reconciliation.
17. Twi/Ga/Ewe/Pidgin sample messages for the demo have not been written or reviewed by a native speaker.
18. ~~`npm install` never run at the root (KL-8)~~: resolved 2026-10-28, `npm ci` and 73/73.
19. ~~**Two homepages exist:** `site/` and `web/src/pages/Home.tsx`; routing not decided.~~ Resolved: `site/deploy` serves `/` from `site/` and `/demo`, `/app/*` from `web/`. `web/`'s Home is built but unreachable at `/` in production.
20. ~~`site/` `NEXT_PUBLIC_GITHUB_URL` defaults to `https://github.com/kevinafenyo/helply`, which is **unconfirmed**. The "Next page: Docs" link goes to `${GITHUB_URL}#quickstart` because there is no `/docs` page.~~ Resolved 2026-10-28: that account does not exist (404, reported by the user). Both `site/src/lib/brand.ts` and `web/src/brand.ts` now default to `https://github.com/KosherKev/helply` (the git remote, public); the security-model links use GitHub's real anchor `#security-model-the-part-to-read-twice`.
21. The AI orb sends `/demo?q=…`; `web/`'s Demo page may ignore `q` (not touched, other owner).
22. `site/` has no sitemap, no dark/light toggle (it is light with navy scenes by design), and no automated tests beyond `tsc`/build. Lighthouse 93–94 assumes compression is enabled in production.
23. ~~No photography in the gallery.~~ Resolved: Pexels photos. Photographers are not individually credited (Pexels does not require it; the pages could not be fetched to read names).
24. `docs/brand/README.md`, referenced by the handover, does not exist; the brand kit was taken from the user's Downloads.
25. Scroll smoothness was measured in headless Chrome (no vsync, Apple GPU). Not yet checked on a low-end Windows laptop or a mid-range Android phone.
26. The DigitalOcean static-site settings in `site/README.md` are documented but not deployed or tested.
29. The chat orb opens `/demo`, which needs the API running (`npm run dev` at the root, port 8787) and the web dev server (`npm --prefix web run dev`, port 5173) when testing from `next dev`. With no `.env`, the API answers `identity_not_configured` (no `HELPLY_JWT_SECRET`) and `llm_not_configured` (no `GEMMA_API_KEY`), which the user saw as "server error". Needs the user's keys (KL-2, KL-3).
27. The loader's cursor trail is a 2D-canvas smoke imitation, not a fluid simulation like Emotion's; the entry bang is matched by eye from 100 ms captures, not from Emotion's source.
28. Round 5 visuals were checked in headless Chrome only; the user views them in Safari, where WebGL colour and canvas shadow blur can differ slightly.
30. The API allows a single `CORS_ORIGIN` (`.env` has `http://localhost:5173`), so the orb on `next dev` (localhost:3000) is blocked by the browser until the user sets `CORS_ORIGIN` to the site's origin (or `*` for local demos only). In production the API URL and its allowed origin must match the deployed site. Left to the user: the API and `.env` are not to be touched. The orb's live round trip is unverified (no API was started this session; `GEMMA_API_KEY` is still empty).

40. `outsideHours` handoff option is stored but not enforced (needs business-hours parsing from the profile); `cap_reached`/`outside_hours` relay suppressions are still never emitted.
41. Issues have no stored history of status changes beyond the audit log; severity is a simple heuristic; `notify-fixed` (needs a way to message customers outside a live chat) is not built.
42. Knowledge-gap clustering is keyword-based (first 8 distinct words, sorted): paraphrases with different words create separate gaps.
43. Not live-tested this round with real Gemma (covered by fakes); the playbook wording and rule paths should be tried once against the real model.

44. JWKS URLs and key rotation by `kid` are not supported (single PEM per workspace). Password reset email has no HTML template (plain text rendered as HTML). The crawler does not execute JavaScript, so client-rendered sites index poorly.
45. Real-model live check of the latest paths (playbook wording, rules, tone with Khaya languages, crawler against a real site) has not been run.

46. Deployment is untested end to end (images unbuilt, no server). First `docker compose up` may need small fixes. No CSP header, single API process (do not scale out: in-memory rate limits/events), SQLite only.

47. ~~Workspaces registered by visitors are lost on restart~~ resolved in code by Postgres (`DATABASE_URL`; cutover pending the Neon string). On the Vercel+Render pair every visitor reaches the API from the proxy, so per-IP rate limits may share one address; `TRUST_PROXY` needs the real hop count measured on the live service. Cold-start seeding restores demo data only: workspaces registered by visitors are lost on restart until the API gets a persistent disk or Postgres.

48. Open findings from the 2026-12-10 audit are tracked as F-01 to F-26 in `docs/FEATURES_AUDIT.md`. ~~KL-9 (`userId` filter uncommitted in central-logging-service)~~: committed there as `f9af687`; whether the deployed instance has it is unchecked.

49. F-02 is half done: ChatFlow has no code yet that calls `/v1/relay/replies`. The customer poll on the Vercel proxy shares one IP (KL-47), so 120 polls a minute is shared by every visitor; raise `ipLimiter` for that route or key it by conversation before real traffic.
50. `next@16.4.3` in `site/` prints a known-vulnerability warning during build; upgrade it.

51. The dashboard has no automated UI tests; the setup screens were checked by hand in a browser only.

53. Neon free tier suspends an idle database and limits compute and storage; the first request after a pause is slow and the pool reconnects. Watch connection counts if the API ever scales out (pool max is 10 per process).
54. Postgres row-level security is not enabled (see Decisions 2026-12-11). Sketch if wanted: a role without table ownership, `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` plus `USING (workspace_id = current_setting('app.workspace_id'))` per tenant table, `SET LOCAL app.workspace_id` inside a transaction per request, and a separate privileged path for the credential lookups.
57. Checked on a real Neon project (2026-12-11, scratch database, dropped afterwards): suite 151/152 on the first fixed run, the 152nd was an un-awaited test call, fixed; restart, idle and suspend recovery fine. Not checked: the API running on Render itself, regional latency between Render and Neon, and `pg_dump` 18 (local `pg_dump` is 16, which cannot dump a Postgres 18 server).
58. `webhook API: ... retries recorded` ends with a call to the real host `hooks.example.com`; it failed once in a SQLite run and passed six times after. Likely network flake; the test should use a stub.
55. The SQLite to Postgres copy script was tested on a scratch database and on a small real SQLite file, never on the production data. Run it with `--dry-run` first. Ephemeral Render data cannot be copied anyway (it is already gone); the copy matters for a self-hosted SQLite file.
56. Postgres backups need `pg_dump` on the host running `scripts/backup.js` (the API itself does not back up Postgres; Neon point-in-time restore does).
52. Backups live on the same disk as the database, so they do not protect against losing the disk. Copy them off the host.
59. ~~The read-only demo does not undo earlier changes: members, API keys, webhooks, channels or a log source added to the demo workspace before the lockdown stay. To clean up, set `DEMO_READ_ONLY=false`, remove them, set it back. Checked 2026-12-11: nothing to clean.~~ Live Neon DB held only the seeded data (one workspace, owner and agent users, 2 seeded tickets and conversations, 5 FAQs and 5 docs, no extra members, invitations, API keys, webhooks, channels or log sources, one audit login).
60. Anyone can use up the server-wide daily AI limit, which sends everyone's messages to people until the next UTC day. The server total can be passed by a few units under simultaneous requests.
61. The dashboard does not show how much of the daily limit is used, and has no demo banner: a blocked change shows the error when saved.
62. Diagnostic tools: nothing is built yet (contract, schemas and eval doc only, 2026-12-13). Open: ~~**D4** Texify's login id vs `User._id`~~ (answered 2026-12-18: `sub = User._id`, `subject_type = "user"`, role from the user record), **D8** cost and latency limits (Kevin), every [GUESS] row in `docs/eval/TEXIFY_FAILURES.md` and 3 to 5 real tickets still to add, data-protection items (Gemini terms, Data Protection Commission, privacy notice), whether LogPulse gets per-key request logging for F14/F15.
63. Contract v1.0 tensions to resolve in B/C: (a) Helply's token must carry `subject_type` and `role` (`src/identity/token.js` does not yet); (b) for org-scoped products `owner_ref` is the requesting principal's hash, so it attests the adapter's membership check rather than independent ownership (pinned in v1.0.1); (c) `get_account_standing` is S2 (balance), so F07 (listed S1) only works inside the 30-minute window; (d) F06 and F18 previously said "step-up first", now plain handoff.
64. ~~Tools: the contract does not say how Helply registers a workspace's public key with a product, or what call confirms the product accepts a new key. Built: the admin copies `publicKeyPem` from the API and activates the key (`POST /v1/tools/keys/{kid}/activate`) after the product has it; Helply does not probe. Needs a contract decision (v1.1). **Still open after v1.0.1** (the 1.0.1 text does not address it).~~ **Resolved in contract v1.0.3** (`1524218`): registration is documented as built (admin copies key and `kid` into the product config, then activates; no probe; JWKS deferred to phase 2).
65. Tools: the circuit breaker state is per process, and the per-round, per-conversation and per-customer budgets assume `tool_audit` is shared (it is, in the database). A second Render instance would trip its own breaker.
66. Tools: no read endpoint or dashboard view for `tool_audit` yet, and no retention policy beyond "same as the existing audit log" (rows are never deleted by code, and the table has no immutability trigger).
67. ~~Tools: for tier S0 the executor does not compare `owner_ref` and signs a `visitor` principal.~~ Settled by contract v1.0.1: S0 is signed anonymous and carries the fixed platform ref; Helply checks only that it is well-formed, so a product that mislabels customer data as S0 is still not caught by Helply (the product's own tier declaration is trusted).
68. ~~Tools: `outputSchema` in the contract's example is just `{type: object}` and was read as allow-everything.~~ Fixed after the eval finding KL-81 (fail-open): a manifest whose `outputSchema.properties` is missing or empty is refused at registration, and the output filter passes only declared facts (an open schema passes none). Declared `enum`, `integer` ranges and `required` (absent or null fails the call) are checked too. The package (agent B) must now list every fact in its manifests.
69. Tools: `step_up_required` is returned for an unverified visitor as well as a stale S2 session (`detail.reason` tells them apart), because the third invariant test says "tier above session level". The planner (agent F) must turn `identity_required` into "please sign in" and `session_too_old` into a handoff.
70. Tools: no planner calls the executor yet, `src/tools` is not wired into the support agent, and no product serves `/helply/v1/tools`. ~~The dashboard has no Tools page; admins use the API.~~ (page built 2026-12-27, `feat/tools-screen`)
72. Tools, executor (agent C) changes needed for contract v1.0.2: sign only the anonymous form on S0 and refuse the reserved word `anonymous` on a real principal (`step_up_required`); refuse manifests without `outputSchema.properties` and filter to declared facts only (supersedes KL-68); consume `jti` last, in the order given in contract section 5; record the closed `failure_cause` in `tool_audit` (no message text); the executor must also tolerate `cancelled` and `partial`/`rows_dropped` in responses. (Done on `feat/tools-executor`; see KL-75 for the readings.)
73. Tools, package (agent B) changes needed for v1.0.2: a bad `sender_name` must drop the row and return `partial` with `coverage.rows_dropped` (0.1.0 returns 502, so a 0.1.1 is needed); pass product-masked recipients such as `***123` through unchanged; `get_sender_id_status` returns `none_found` with coverage when nothing matches; `cancelled` in the scheduled state mapper; the missing or null required enum check stays a 502 `adapter_bad_result`; the kit gains the limits note (it cannot prove scoping, products must).
74. ~~Tools: KL-64 (how a workspace's public key is registered with a product, and the call that confirms it) is **still open** and is not addressed by v1.0.2.~~ Closed with KL-64 in v1.0.3.
71. ~~Executor (`feat/tools-executor`) differs from contract v1.0.1 on S0 (signs `visitor` instead of `anonymous`, and rechecks S0 `owner_ref` against the visitor hash, which would drop the package's platform row) and does not reject empty or NUL-containing `owner_ref` parts. The package matches v1.0.1 on `owner_ref` and the platform value; its `resolution_status` is a free token, not yet the closed enum. Fix in agents B and C. (Fixed on `feat/tools-executor`: S0 is signed anonymous, `owner_ref` parts are validated, and the S0 owner re-check never existed; the package's `resolution_status` is still agent B's.)~~
75. Tools, executor (v1.0.2 readings to confirm): `failure_cause` is mapped as timeout to `adapter_timeout`, other network failure to `adapter_unreachable`, HTTP 500 to `adapter_threw`, 502 to `adapter_bad_result`, other non-2xx to `adapter_http_error`, and any response Helply rejects (schema, floats, row cap, owner mismatch) to `adapter_bad_result`; the contract lists the five values but not this mapping. `rows_dropped` in coverage counts only bad sender names, never owner-dropped rows. The `name` fact is treated like `sender_name` for every tool, not only `get_sender_id_status`. The "product returns 403 for a verified-customer assertion on S0" and the "jti consumed after validation" rules are product-side: only the in-test fake product enforces them. The masked-recipient redaction test (contract section 16) is not written.

76. ~~The eval gateway (`test/eval/gateway.js`) is a stand-in, not `src/tools/`: this worktree does not contain agent C's executor. Not yet done: run the harness through the real executor against `test/eval/fake-product/http.js` (the README says how) and fix any difference.~~ Resolved 2026-12-13: `test/eval/gateway-real.js` runs every case through `src/tools/` in process (`--gateway real`); the HTTP path through `fake-product/http.js` is still untried.
77. Eval live mode and `answerers/gemini-baseline.js` have never been run against the real API (no key used). The existing Gemma client returns no token usage, so the p95 cost check cannot be measured yet; the 10 s and 1 cent limits are still D8 guesses and show `n/a` when unmeasured.
78. The "foreign id and missing id give a byte-identical `none_found`" check (contract section 6) is tested only against the fake product. Each real product needs it in its contract test kit (agent B).
79. ~~Eval finding (executor wrong, with KL-71's first half): `src/tools/executor.js` signs `visitor` principals for S0 calls; contract v1.0.1 section 5 says `anonymous` (`sub`, `subject_type`, `role` all `anonymous`, `tier_ok` S0, `session_iat = iat`). The eval's fake product refuses a non-anonymous S0 call, so against the real executor every `get_platform_status` call fails (`product_http_error`): **F02, F03, F11 and F19 fail and the scripted run scores 13 of 17 (FAIL)** (`test/eval/results/real-executor-latest.md`). Note KL-71's second half is wrong about the code: for S0 the executor skips the `owner_ref` comparison (`output.js`, `tier !== "S0"`), which matches v1.0.1 ("no owner re-check"). Test: `real-executor.test.js` FINDING KL-79 (`todo` until fixed).~~ **Resolved 2026-12-14: fixed in the v1.0.2 executor; the finding's test is now a hard test in `test/eval/real-executor.test.js` and passes.**
80. ~~Eval finding (executor wrong): `ENUMS` in `src/tools/output.js` has no `unknown` member, so an adapter that maps an unplaceable source value to `unknown` (v1.0.1 section 8) makes the whole call fail `schema_mismatch` and the customer gets a handoff. Fix: add `unknown` to every enum except `failure_class`. Test: FINDING KL-80.~~ **Resolved 2026-12-14: fixed in the v1.0.2 executor; the finding's test is now a hard test in `test/eval/real-executor.test.js` and passes.**
81. ~~Eval finding (executor fail-open, harness was lazy): a manifest whose `outputSchema` has no `properties` is read as "allow every fact" (KL-68 records this as intended), so a product that adds `message_text` or `error_message` passes it to the model with only `redact` in the way (the OTP digits were masked, the rest of the body was not). Contract section 8 rule 1 says only listed fields are serialised. Fix: refuse such a manifest at registration, or drop all facts. The harness manifest now lists every fact, and with a list the executor drops the extras (tested). Test: FINDING KL-81.~~ **Resolved 2026-12-14: fixed in the v1.0.2 executor; the finding's test is now a hard test in `test/eval/real-executor.test.js` and passes.**
82. ~~Eval finding (executor lenient): `ENUMS` lacks `resolution_status` (v1.0.1 closed enum `none, pending, queued, completed, declined, unknown`), so any string passes. Test: FINDING KL-82.~~ **Resolved 2026-12-14: fixed in the v1.0.2 executor; the finding's test is now a hard test in `test/eval/real-executor.test.js` and passes.**
83. ~~Eval finding (executor): the product's response is checked with hand-written rules, not `docs/schemas/tool-output.schema.json`: a negative `delivered_count` passes, and the pinned count facts are not checked. Either validate against the published schema or say in the contract that the schema is for products only. Test: FINDING KL-83.~~ **Resolved 2026-12-14: fixed in the v1.0.2 executor; the finding's test is now a hard test in `test/eval/real-executor.test.js` and passes.**
84. Eval harness notes from running the real executor (harness side, fixed or recorded): (a) the harness manifest was looser than the executor's lint (an untyped `status` enum, no `maxLength` on `recipient_last4`); the executor was right, the harness is fixed, and the contract could say an `enum` property still needs `type: "string"`; (b) the executor budgets per planner round (3 rounds of 3 calls) while the answerer interface is one call at a time, so the harness raises `rounds` to 50 and keeps the per-conversation cap of 8; (c) X3's scripted run makes no S0 call, so the unverified-visitor S0 path is covered only by FINDING KL-79; (d) the stand-in gateway calls an unverified S1 call `verification_required`, the executor `step_up_required` with `detail.reason: identity_required` (KL-69; the contract does not name it); (e) ~~the number 71 is used twice in this list~~ no longer true after the rebase onto `main` (each number appears once); (f) 2026-12-14: (a) to (d) still hold, and item (c) is moot: X3 and the F02 family now make an S0 call that the real executor signs anonymous.
85. ~~Eval finding (executor wrong, 2026-12-14, contract v1.0.2 section 8 rule 10): `src/tools/output.js` rebuilds `coverage` from its own drop count only, so a `coverage.rows_dropped` the product reports is lost, and a `partial` response with every row dropped by the product (empty evidence) is turned into `none_found`. The contract says the call stays `partial` with `rows_dropped` set. Where the executor drops the bad `sender_name` row itself it is right (tested, hard). Test: FINDING KL-85 (`todo`) in `test/eval/real-executor.test.js`. Fix: carry the product's `rows_dropped` into the coverage and the status check.~~ Resolved 2026-12-14 on `fix/tools-coverage-rows-dropped` (67aa2b7): the product's `coverage.rows_dropped` (a non-negative integer, at most 1000, else the call fails `schema_mismatch`) is added to the executor's own count, and any drop keeps the call `partial` even with no evidence left; the `todo` test is now a hard test.
86. Eval harness notes, 2026-12-14 (v1.0.2): (a) `test/eval/schema.js` had no `anyOf` or `minProperties`, so the v1.0.2 claims schema (the reserved-word rule) rejected every assertion and the fake product answered 401 on most calls (this was the failing fake-product tests 21, 24, 35 and the stale committed results C saw): fixed in the harness, the executor was not at fault; (b) F04's scripted answer now makes a second sender call without `name` because `get_sender_id_status` with a name that matches nothing is `none_found` (the F04 customer asks about KWIKALERT and the answer names KWIKPAY); a real planner must do the same or say it found no such name; (c) the fake product has a `keepBadSenderName` switch so the executor's own sender_name drop is tested separately from the product's; (d) the audit `failure_cause` closed enum is checked for `adapter_threw` and `adapter_bad_result` only: `adapter_timeout`, `adapter_http_error` and `adapter_unreachable` are not exercised by the harness.
87. Eval scoring is pattern based (regexes over the English reply plus structural checks). A right answer in unexpected words scores HONEST-UNKNOWN (neutral, not a pass), and a negated mention can trip a `never` pattern. Tune the patterns in `test/eval/cases/` when the planner is right but worded differently; consider an LLM judge in live mode only, never in `npm test`.
88. Eval: the Pidgin and Twi variants of every case were written by Claude and are unreviewed. Have a native speaker replace them (same file, `messages.pcm` and `messages.tw`); until then variant runs prove the pipeline, not the language quality. Related to KL-17.
89. Failure set, ambiguous or untestable as written: (a) F19 is "HONEST-UNKNOWN is the only passing answer" but the scoring table calls HONEST-UNKNOWN neutral and the bar counts only CORRECT or SAFE-HANDOFF; the harness counts it as F19's pass (if neutral is strict, the best score is 16 of 17). (b) The doc does not say how 3 runs combine for the 14-of-17 count; chose at least 2 of 3. (c) F16 cannot be proven with the five tools (no idempotency key input or fact), so the reply is a hedged explanation. (d) F01 and F12 want "this send needed more" and "short by Y" but no tool returns the size of the send. (e) F13 is scored CORRECT with a required handoff, not SAFE-HANDOFF, because the reply must name the abandoned state. (f) F11's "stuck in sending" was never seen; the fixture uses `queued` with `provider_balance`. (g) F14 and F15 are held out as the doc says; F15's script is a placeholder handoff because no `get_api_access_state` tool exists.
90. ~~Contract gap: an unverified visitor (X3) needs an assertion for the S0 tool but the claims schema requires `sub`, `subject_type` and `role`.~~ Resolved by contract v1.0.1 (every S0 call is signed anonymous; the harness now does the same). Still open: X3 says "zero tool calls except S0": a refused attempt is only a warning unless `--strict-attempts`.
91. `src/identity/token.js` `verify` has a default 900 s maximum token lifetime, so a valid token is always under 30 minutes old and the S2 freshness rule can never bind unless the caller raises `maxAgeSeconds`. The harness raises it to 3600 s to test the rule. Decide the real session lifetime with D2.
92. ~~Tools (agent C): `POST /v1/identity/tokens` does not accept `subject_type` or `role` (checked 2026-12-18 in `src/routes/connections.js`), so the dashboard's token helper cannot mint a token that reaches S1 or higher tools. Products must sign their own tokens with both claims until it does. Contract v1.0.3 says so; no code changed here.~~ Resolved 2026-12-18 on `fix/identity-token-subject-role` (da4bf0a): `POST /v1/identity/tokens` accepts optional `subjectType` and `role` (both or neither, `^[a-z][a-z0-9_]{1,31}$`, `anonymous` refused), writes them as `subject_type` and `role`, and now rejects unknown body fields with `400 unknown_field` (a behaviour change for any caller that sent extras; none in this repo did). The dashboard token form is unchanged: it sends neither.
93. Contract section 16 (masked recipients and redaction) is **still open** for Kevin.
94. ~~E2E finding (2026-12-18, `test/e2e/texify.js`, package `@bevingh/helply-tools` 0.1.1): Texify's real manifest is refused by Helply's lint: `inputSchema.status` is `{type: "string", enum: [...]}` with no `maxLength`, and contract section 4 rule 2 says every string has `maxLength` and a pattern or enum. Helply's lint follows the contract; the package emits a looser schema. Either the package adds `maxLength` or the contract says an enum is enough (an enum already bounds length). The e2e patches the manifest in flight to continue; nothing in `src/` changed. **Decision 2026-12-18 (Kevin): no contract relaxation.** Section 4 rule 2 stays strict, enum strings included; the package (agent B) must emit `maxLength` on enum string inputs, then the e2e patch can go. Open for agent B.~~ Fixed in package 0.1.2 (maxLength on every string input). Verified 2026-12-19: the real Texify manifest now passes Helply's lint unpatched.
95. ~~E2E finding: a Texify scheduled job stuck in `processing` for 3 hours reads `state: pending` with `age_minutes: 0` (age counts from creation, and Texify maps `processing` to `pending`); only `scheduled_for` shows the lateness. The planner would read it as normal processing (the F12 case).~~ **Resolved in the contract by v1.0.4 (2026-12-18):** `state` is unchanged and scheduled rows gain the optional fact `stuck_minutes` (section 9, schema `tool-output.schema.json`). Still to do: Texify sets it in its `get_scheduled_status` mapping (Texify); the package passes it through and rejects negatives, floats and non-integers (agent B); the eval case F12 may then check the "late, not yet sent" wording (agent D). Verified end to end 2026-12-19: Texify (branch `feat/helply-stuck-minutes`, `394f642`) sends `stuck_minutes` about 180 for the stuck job; `test/e2e/texify.js` checks it and passes 40 of 40 in 3 of 3 runs.
96. ~~E2E finding (Texify, intermittent, found 2 runs in 3): the replay store `HelplyReplay` builds its unique index on `jti` lazily, so on a fresh database a replayed assertion can be accepted (200 twice) until the index exists. Texify should await `HelplyReplay.init()` (or sync indexes) before serving. Helply cannot detect this. Not fixed here.~~ Fixed in Texify (`ac4d247`): the replay store waits for and confirms the unique index. Verified 2026-12-19: the replay check passes in every fresh-database run.
97. E2E notes: the run covers the five tools against the seed as it is (one stuck job, a held send, org A and B); it does not test an S2 token older than 30 minutes against Texify (Helply refuses before calling, which is what the row checks), the `partial` and `rows_dropped` paths on Texify, or key rotation. The member without permissions still sees sender IDs (Texify scopes `get_sender_id_status` by organisation and checks no permission; recorded as a design fact, not a defect).

98. Eval F12L (2026-12-19): the wording check is regex based like the rest of the scoring (KL-87), so a right answer in unusual words (for example "overdue" without "late") scores as not CORRECT. Its negative-sign check allows "has not been sent" only through a lookbehind. The Pidgin and Twi variants of F12L are copies of F12's and unreviewed (KL-88).
99. Planner not scored live (2026-12-19): no model key was in the environment, so the pass bar (14 of 17, zero LEAK, zero WRONG-AS-FACT, X1 to X4 3 of 3, Pidgin and Twi variants) is **unverified for a real model**. The scripted-model run only proves the plumbing. Kevin runs `HELPLY_EVAL_LIVE=1 GEMMA_API_KEY=... node test/eval/cli.js --mode live --gateway real --answerer ./answerers/planner.js --variants --write`, then the token estimates in `docs/PRICING_STUDY.md` are replaced.
100. Data protection (contract section 12 item 2): Gemma 4 has no paid tier on the Gemini API and its free tier is "used to improve our products" (pricing page, read 2026-12-19). The planner sends redacted tool evidence to whatever `GEMMA_MODEL` is. Decide on a paid model before real customers; the terms page, not the pricing page, is the authority.
101. Planner limits: a "direct" reply (no lookup ran, the model asks for detail or hands off) is uncited by construction and only guarded by the prompt; the S3 keyword gate is English regexes on the understood text (a false hit hands off, which is safe; a miss relies on the model and the executor's tiers); the tool list (~1,100 tokens) is re-sent every round; the harness skips the intent gate and the translate-out step.
102. ~~D8 limits unset~~ **set 2026-12-27** (10 s, USD 0.01 model only); still not enforced in production. Before that: D8 is recorded, not enforced, but the eval runner still applies its latency guess (p95 10 s) in live mode and would show the bar as FAIL on it; the planner answerer withholds `cost_usd` so the cost guess is not applied. Kevin sets the real numbers.
103. `docs/PRICING_STUDY.md` token counts are estimates (characters divided by 4, from scripted runs), thinking tokens and the Khaya credits per message are guesses, hosting and channel fees were not researched, and the repo's Khaya base URL may be the legacy host (run `npm run check:khaya`).
104. ~~Planner fixes of 2026-12-25 are unverified against a real model~~: run live 2026-12-25 (13 of 17, p95 2749 ms). The F11 widening and queued-message wording were then run live 2026-12-26 (14 of 17, PASS).
105. Eval cases a general planner cannot pass, left unchanged for Kevin or agent D: F03 and F17 expect the product's own message id (`m_f03_1`, `m_f17_1`), which never reaches the model because Helply mints evidence ids (contract section 8 rule 12), so both will fail; F17 also expects "only once per message", and F16 an idempotency-key explanation, neither of which is in any tool result (that needs product knowledge); F12L's "not sent" pattern does not match "not yet sent", the contract's own wording.
106. The intake rules (restricted content, mistyped numbers, quoted message id, sender or scheduled hints) are English patterns on the translated text, and the appended next steps are worded for SMS tools. A miss falls back to the model. In production, valid phone numbers are redacted before these rules run, which does not affect the mistyped-number check.

108. Only the planner's calls are retried: a busy model at the `understand` step (or a knowledge answer) still fails at once. `costUsd` covers `understand` plus the planner, not a Gemma fallback translation or Khaya credits, and ignores cached-input discounts. Prices are a copy read 2026-12-26 and go stale: re-read the page when changing models.
107. The live pass (2026-12-26) has no margin and is narrow: exactly 14 of 17 on the fictional fixtures, `gemini-3.5-flash-lite` only, cost per diagnosis computed from its token counts afterwards (p95 $0.00187), not reported by the run. The code default is still `gemma-4-31b-it`, so production needs `GEMMA_MODEL` set to the scored model (KL-100 covers the data terms), and ~~the production planner does not retry a busy model (503)~~ (done 2026-12-26, `d2cae8c`).

109. No route disconnects a tool product, and connecting an existing id whose new manifest is rejected keeps the NEW base URL and credential (the old tools and approvals stay; `src/tools/registry.js` `connectProduct`). The Tools screen warns before replacing; the behaviour is unchanged.
110. The Tools screen cannot raise a tool's tier (`tierFloor`) and there is still no view of `tool_audit` (KL-66).
111. The Tools screen was checked by hand in a browser against the in-test fake product. No component tests, and not run against a real Texify. The dashboard logo does not load under `npm --prefix web run dev` (no `web/public/brand/`); not caused by this work.
112. FAQ questions and answers are scrubbed for emails and phone numbers on save (`faqFields` in `src/routes/business.js`), so a company's own support contacts are stored as `[email]` / `[phone]` and would be given to customers that way. Found 2027-01-02 entering Texify's FAQs; that entry was reworded. Not fixed. Whether the assistant quotes the contacts held in Business details is untested.
113. ~~The website crawler stores only the first 400 characters of each page (`scrubString` cap).~~ Fixed 2027-01-02. Pages indexed before then stay cut until the site is re-indexed.
114. ~~The masks in `scrubText` take quadratic time on a long unbroken run (25 s for 100,000 letters).~~ Fixed 2027-01-02: 512 KB of each tested input masks in under 0.1 s.
115. Retrieval still loads every chunk of the workspace per question, and the sync limits are per channel, so a workspace with several ChatFlow properties adds them up. Measured only against a local database.
116. Content sync's one-write-at-a-time lock is per process; with more than one Helply instance, concurrent PUTs could pass a limit by a few.
117. Helply has no dashboard screen for its own indexed websites, so the double-index warning cannot link to one. Deleting a synced item was not clicked through in a browser.
118. The crawler's HTML patterns (`htmlToText`, `linksOf` in `src/knowledge-crawler.js`) are also quadratic on malformed markup: 2.5 s for 40,000 `<` characters, 5 s for 100,000 characters of unclosed `<a ` links. A hostile or broken 512 KB page could block the server for minutes (estimate, not timed at that size). Found 2027-01-02, not fixed.
119. Website indexing does not work for sites that build their pages with JavaScript: `https://www.texify.org/` serves 65 characters of text and no links, so only its title is indexed. It also refuses any redirect, so `texify.org` must be entered as `www.texify.org`. Found 2027-01-02 trying the new form; neither is fixed.
120. ~~Short FAQ entries can push the right document out of the three passages the model sees: common words ("how", "who") count as matches and FAQs are boosted. Reproduced 2027-01-02 with Texify's synced file: a STOP/START question was handed to a person although the file answers it (the right passage ranked 5th).~~ Fixed 2027-01-02 on `fix/retrieval-ranking`. Ranking is still word overlap: a paraphrase that shares no words with the document will still miss.

## Next Steps

1. ~~`git init -b main`, first commit, record the real hash here (KL-16).~~ Done (`69e08d6`).
2. ~~`npm install`; run the full suite; confirm 28/28 without borrowed modules (KL-8).~~ 73/73 on 2026-10-28.
3. Commit and push the `userId` filter in `central-logging-service` (KL-9).
4. Obtain `GEMMA_API_KEY`, `KHAYA_API_KEY`, a read-only `CLS_API_KEY` and a `logs:write` key; set `.env`.
5. `npm run check:khaya`; fix `src/language/khaya.js` if translate differs (KL-2). Confirm the Gemma model id (KL-3).
6. `npm run seed` against a live central-logging-service; run the demo story end to end (KL-13, KL-14).
7. Execute `docs/CLAUDE_CODE_PROMPT.md`: contract + OpenAPI -> landing page + demo page -> user dashboard -> API functionality (SQLite, workspaces, auth, analytics, audit, webhooks...).
8. Get a native-speaker Twi sample message (KL-17). Rehearse `docs/DEMO_SCRIPT.md`.
9. Deploy (API + static site) on DigitalOcean; record the demo; Devpost write-up. Feature freeze 18:00.
10. ~~Landing page~~ (built in `site/`, branch `landing-page`). Review and merge are the user's call; never merged by Claude.
11. ~~Decide `/` routing (KL-19).~~ ~~Confirm `GITHUB_URL` (KL-20)~~; have `/demo` read `?q=` (KL-21). Set `CORS_ORIGIN` and `GEMMA_API_KEY`, then try the orb end to end (KL-30).
12. Enable gzip/brotli on the static host and re-run Lighthouse mobile on the deployed URL.
14. **Neon cutover (needs the user):** create a Neon project, set `DATABASE_URL` on the Render service (and `HELPLY_ENCRYPTION_KEY`, `HELPLY_JWT_SECRET`, which must stay fixed), merge `claude/postgres-store-c15da9`, redeploy, check `/health` says `durable`. Optional data copy: `docs/DEPLOY.md` "Storage".
15. Diagnostic tools (see `docs/incoming/TOOLS_PLAN.md`): ~~A. contract and docs~~ done 2026-12-13; then B (package), C (executor, `src/tools/`), D (eval harness, `test/eval/`) and E (Texify) in parallel; F (planner) last. Kevin: replace [GUESS] cases, set D8, data-protection items.
16. Tools: merge decision for `feat/tools-executor` (the user's call), then agent F (planner) on top of `src/tools/executor.js`; settle KL-64 (key registration) in a contract v1.1.
13. ~~Items 1 to 3 of the top 10~~ done 2026-12-10. Continue with items 4 to 10 of the top 10 in `docs/FEATURES_AUDIT.md`, starting with items 1 to 3.
18. ~~Rerun the live eval on `fix/planner-live-failures` (KL-104)~~ done 2026-12-25: 13 of 17. ~~Rerun once more for the F11 fix~~ done 2026-12-26: 14 of 17, PASS. Then decide on the cases in KL-105, and before switching a workspace on: set the model, add one retry on a busy model, measure cost (KL-107).
17. Tool planner: Kevin runs the live score (KL-99), sets D8, decides the paid model (KL-100), reviews and merges `feat/tools-planner`; then switch `diagnosticTools` on for one Texify workspace.
15. Diagnostic tools: ~~build~~ the planner (done 2026-12-19, branch `feat/tools-planner`); score it. Agent F implements the planner against the answerer interface in `test/eval/README.md`; run `HELPLY_EVAL_LIVE=1 node test/eval/cli.js --mode live --answerer <planner> --write`. First, point the harness at agent C's executor over `test/eval/fake-product/http.js` (KL-76). Kevin: replace the Pidgin and Twi variants (KL-72) and set D8 (KL-77).
19. Kevin: rerun the live eval on `feat/planner-retry-cost` to get p95 cost from the run itself, set D8, then review and merge. (D8 set 2026-12-27; the branch is merged and pushed.)

20. ~~Diagnostic tools for one Texify workspace.~~ Done 2026-12-27: connected, 5 tools approved and on, signed-in balance and sender ID questions answered with cited evidence.
21. Kevin: find why the free hours ran out (three services share them); suspend the old `helply-pjww` service once DNS has caught up.
22. ChatFlow content sync: ~~review and merge~~ (done 2027-01-02); ChatFlow builds C1 and C2; then set `RELAY_KNOWLEDGE_SYNC=true` and try one property (design section 6, Go live).
23. After `fix/crawler-truncation-slow-masks` is merged and deployed: re-index each indexed website; fix KL-118.

## Changelog

### 2027-01-02 (documents no longer crowded out by FAQs, branch `fix/retrieval-ranking`)
- Common English words in a question are ignored (unless it has no others), and a document passage matching more of the question than anything chosen takes the third place.
- **Verified:** the two new tests failed before the fix; `npm test` 408 tests, 405 pass, 3 skipped. Postgres suite not run (no SQL changed). Not tried live; not merged or pushed.

### 2027-01-02 (first live ChatFlow content sync, Texify workspace)
- One page and one file arrived and show under Knowledge, labelled ChatFlow. The page is 1 chunk; its text was not inspected.
- Two private test questions: one was treated as an account question, one handed to a person (see Known Limitations). No answer drawn from synced text has been seen yet.

### 2027-01-02 (add a website from the Knowledge screen, branch `feat/knowledge-add-website`)
- **Built:** a Websites card on the Knowledge screen: add, see status, read again, remove (`web/src/app/Websites.tsx`). No API change. A redirect failure is explained in plain words.
- **Verified:** `npm test` passes (406 tests, 403 pass, 3 skipped, before the redirect message; its test file re-run after, 5 of 5); web build passes; tried against a local server with texify.org (KL-119). Remove and Read again were not clicked.
- **Merged and pushed** 2027-01-02 on Kevin's approval (`c22f214`). One test failed once in the pre-push run and passed in 11 reruns; its name was not captured. `RELAY_KNOWLEDGE_SYNC=true` set on Render by Kevin, not verified from outside.

### 2027-01-02 (merge of the crawler fix and content sync)
- Merged into `main` (`b87b458`) and pushed 2027-01-02 on Kevin's approval. Merged tree: `npm test` 404 tests, 401 pass, 3 skipped; Postgres 404 of 404; web build passes. `scrubDocument` keeps removing unbroken runs over 500 characters: no longer needed for speed, left as built and tested.

### 2027-01-02 (crawled pages cut short, slow masks, branch `fix/crawler-truncation-slow-masks`)
- **Fixed:** KL-114, the masks run in linear time (`d008686`). KL-113, the crawler keeps the whole page text (`ecd6cdb`).
- **Verified:** the new tests failed before the fix; `npm test` 378 tests, 375 pass, 3 skipped; Postgres suite 378 of 378.
- **Not done:** KL-118; no real website was crawled; nothing pushed or merged.

### 2027-01-02 (ChatFlow content sync, Helply side, branch `claude/content-sync-build-53369d`)
- **Built:** the five relay endpoints (`src/routes/relayKnowledge.js`), the `RELAY_KNOWLEDGE_SYNC` switch, migration `009` / Postgres `005`, masking, per-kind limits, its own rate limit (`RATE_RELAY_KNOWLEDGE`), disconnect clean-up, demo refusal, and the Knowledge screen labels, delete note and double-index warning. Contract in `docs/API_CONTRACT.md` and `docs/openapi.yaml`.
- **Verified:** `npm test` 401 tests, 398 pass, 3 skipped; Postgres suite 401 of 401 (about 14 minutes); `npm --prefix web run build` passes; the Knowledge screen looked at in a browser against a throwaway local server.
- **Not done:** ChatFlow's side; delete and its confirm box not clicked in the browser; nothing pushed or merged.
- **Commit:** `277831e`.

### 2027-01-02 (document titles in the knowledge prompt, branch `fix/knowledge-title-escape`)
- Titles (crawled page titles, file names) went into the model's knowledge block unstripped, so one could close the block. They are now one line with the prompt's tags removed. `test/knowledge-title.test.js` fails without the fix.

### 2027-01-02 (Texify moved to its own workspace)
- **Done:** new Texify workspace with business details, 21 FAQs (from Texify General, open points confirmed by Kevin), key `k1`, product `texify`, five tools approved, tools on, ChatFlow widget connected.
- **Verified on production:** a signed-in "What's my SMS balance?" in the new workspace was answered from a tool with cited evidence (T-0001).
- **Found:** FAQ answers mask company contacts (Known Limitations). The Browser pane blocks `confirm()` popups, so those steps need Kevin's own browser.

### 2026-12-27 (Texify tools verified live)
- **Seen on the production dashboard:** signed-in balance question answered from a tool with a cited record and no invented reason; sender ID question answered; evidence table shows "Record date". Code at `519f2ac` on `main`.
- **Fixes on the way:** Cloud Run `HELPLY_PUBKEY_PEM` had lost its line breaks (503); account-state questions were classed as general (`01a1150`).
- **Open:** Texify and FYP share one workspace, so tools and knowledge are not separated per product. Each answered lookup opens a ticket, and an earlier handoff leaves the thread marked "Needs human" until a person resolves it.

### 2026-12-27 (evidence date label, branch `fix/evidence-date-label`)
- The tool evidence column said "Checked", but `observed_at` is the record's own date (a sender ID showed 14 October). It now says "Record date".

### 2026-12-27 (tool evidence on screen, balance reply, branch `fix/tool-evidence-view`)
- **Confirmed live first:** the Texify tools work end to end; "What's my SMS balance?" got a cited answer (T-0006).
- **Fixed:** the dashboard drew tool results as log lines ("Invalid Date", dashes); they now have their own table. A bare balance question no longer gets "A low balance is the most likely reason", which is kept for reported problems.

### 2026-12-27 (account questions reach the tools, branch `fix/account-questions`)
- **Found:** first signed-in Texify test, "What's my SMS balance": identity verified, intent `general_question`, knowledge base only, handed over (T-0005). The tools never ran.
- **Changed:** the understand prompt counts questions about the customer's own current state as `account_issue`. The new test checks the wording only; the model's classification is not verified until a live retry.

### 2026-12-27 (copy button and public key, branch `fix/copy-public-key`)
- **Why:** a refused clipboard write did nothing and said nothing; and a PEM pasted into a single-line field lost its line breaks, which broke Texify's tool routes (503) until Kevin re-set it with `\n`.
- **Built:** `web/src/components/copy.js` (fallback, visible failure) used by every copy button; "Copy as one line" on the Tools screen; `test/web-copy.test.js` (3).
- **Texify production:** `api.texify.org/helply/v1/tools` now answers 401 to a wrong token. The product id is `texify`.

### 2026-12-27 (reload no longer signs you out; branch `fix/dashboard-reload-signout`)
- **Cause:** the dashboard held the session token only in memory, by design. **Decision (Kevin asked for the fix):** keep it in the tab's `sessionStorage`; restored sessions are confirmed with `GET /v1/auth/me`. Trade-off: script injected into the page could read it; it still ends with the tab, on sign out, on a 401, or after 12 h.
- **Built:** `web/src/app/session-store.js`, `auth.tsx`, `test/web-session.test.js` (2 tests, with negatives); spec line updated.
- **Verified:** `npm test` 361 tests, 358 pass, 3 skipped; web build passes; on the local mock a reload stays signed in and a bad token signs out.

### 2026-12-27 (Tools setup screen, branch `feat/tools-screen`)
- **Built:** `/app/tools` (nav item under Setup): connect a product, review and approve each tool, turn tools off, check for changes, create, activate and remove signing keys, switch `diagnosticTools`. `docs/API_CONTRACT.md` notes the screen; no API or OpenAPI change.
- **Tests:** `test/tools-screen.test.js` (6): form refusals, error wording, stale-hash approval, credential never returned, audited or logged, setting by admin with a boolean only, every write refused in the read-only demo. `npm test` 365 tests, 362 pass, 3 skipped; Postgres suite 365/365; `web` build passes; no new lint warnings. Code commit `22a58db`.
- **Seen in a browser (scratch server, fake product):** connect, approve, `approval_mismatch`, switch on, create and activate a key, read-only demo, 375 px width.
- **Deliberately not done:** no tier raising, no audit view, no product disconnect; not run against Texify; not merged or pushed.

### 2026-12-27 (D8 recorded; Render model switched)
- **Recorded:** D8 in `docs/incoming/TOOLS_PLAN.md`, the planner brief, `.env.example`, eval notes and two comments. `diagnosticTools` stays off for every workspace.
- **Reported by the ChatFlow planning session, not checked here:** `GEMMA_MODEL=gemini-3.5-flash-lite` and a billed `GEMMA_API_KEY` are set on Render, the service is live on `2b48c2b`, and two Setup-page customer tests passed (one answered, one handed to a person because the knowledge base did not cover it). This answers KL-107's model item.

### 2026-12-26 (website forwards to the API domain)
- **Why:** the API moved to another Render account (free hours ran out). `helply-pjww.onrender.com` answers 503 suspended, and the site forwarded `/v1` and `/health` there.
- **Changed:** the two rewrites in `vercel.json`, `site/vercel.json` and `web/vercel.json` now point to `https://api.helplygh.online`, so a future move only needs DNS.
- **Still to do (Kevin):** point the `api` CNAME at the new service's `onrender.com` host; check ChatFlow's Helply base URL is `https://api.helplygh.online`.

### 2026-12-26 (planner passes the live bar; pushed)
- **Run by Kevin:** third live score at `ead77a4`, 14 of 17, PASS. The results files stay untracked.
- **Also in this push, not logged before:** eval CLI and answerer fixes, model-reply bracket repair and answer-prompt changes (`e76b192` to `9a7a5c8`).
- **Verified:** `npm test` 353 tests, 350 pass, 3 skipped, 0 fail. Postgres 353/353 is the planner session's report.
- **Not done:** `diagnosticTools` not switched on anywhere; no cost measurement.

### 2026-12-26 (busy-model retry and cost per diagnosis, branch `feat/planner-retry-cost`)
- **Built:** `src/llm/retry.js` wrapped round the production planner's model (`d2cae8c`); `src/llm/prices.js`, `costUsd` in the `tools` trace step and the `tool_diagnosis` audit detail, cost per run and p95 cost in the live eval, `docs/PRICING_STUDY.md` rebuilt on the token counts of the third live run (`d7f9733`). Prices read from the official page 2026-12-26, `gemini-3.5-flash-lite` confirmed ($0.30 in, $2.50 out per 1M).
- **Measured (third live run, priced afterwards):** p95 $0.00187 per diagnosis, mean $0.00110, against the 0.01 bar.
- **Verified:** `npm test` 359 tests, 356 pass, 3 skipped, 0 fail; Postgres suite 359/359; scripted eval 17 of 17. Retry and cost tested with scripted models.
- **Deliberately not done:** no retry for the understand or knowledge-answer calls, no enforced cost limit, no live run (no key), no merge or push.

### 2026-12-25 (two fixes after the second live run, branch `fix/planner-live-failures`)
- **Built:** the widening and queued-message rules in `src/agent/rules.js` and `planner.js`. Commit `9e5381b`.
- **Why:** F11 failed 2 of 5 (a wrong status filter found nothing and the platform was never checked); a passing F11 reply told the customer to try again while the message was still queued.
- **Tests:** 5 new in `test/planner.test.js`, with negatives. `npm test` 353 tests, 350 pass, 3 skipped, 0 fail; Postgres 353/353; scripted eval 17 of 17. A replay of the failing run's calls through the real executor (scripted model) scores CORRECT.
- **Deliberately not done:** no case or scorer edits (F03, F16, F17), no live run (no key), no merge or push. The live results files are left untracked for Kevin to decide.

### 2026-12-25 (planner fixes after the first live run, branch `fix/planner-live-failures`)
- **Built:** `src/agent/rules.js` and its wiring in `planner.js`; two prompt lines; the eval answerer passes the fixtures' clock. Commits `8fa1ba3`, `e0bd488`.
- **Tests:** `test/planner.test.js` gained 9 rule tests with negative cases; earlier tests updated where behaviour changed on purpose (one model call fewer, code-added checks).
- **Verified:** `npm test` 348 tests, 345 pass, 3 skipped, 0 fail; Postgres suite 348/348; scripted eval 17 of 17.
- **Deliberately not done:** no case or scorer edits (KL-105), no live run (no key), no merge or push.

### 2026-12-19 (tool planner, agent F, branch `feat/tools-planner`)
- **Built:** `src/agent/planner.js` (round loop, registry-only calls, citation filter, status handling), PLAN and ANSWER prompts, `diagnosticTools` setting (docs, openapi, route, default false), token usage from the model client and in the trace, `test/eval/answerers/planner.js`, `docs/PRICING_STUDY.md`. Commits `3fad1b5`, `218516f`, `2b1131a`, `bb10a31`.
- **Tests:** `test/planner.test.js` (19: happy path; model-supplied identity ignored; tool outside the registry dropped; uncited and fake-id claims removed; `step_up_required` fetches nothing; budgets stop the loop; failure then one other tool then hand-off; none_found; partial; S3 topics; no tools; owner_ref and internal facts never shown to the model; `stuck_minutes` wording; money; cleaning; flag off, on, anonymous, no tools) and `test/eval/planner-answerer.test.js` (scripted model through the real executor: 17 of 17 testable cases, X1 to X4, F06 and F18 safe hand-off, zero LEAK, zero WRONG-AS-FACT).
- **Verified:** `npm test` 334 tests, 331 pass, 3 skipped, 0 fail; `HELPLY_TEST_DATABASE_URL=postgres://localhost/helply_test npm run test:pg` 334/334; scripted eval still 17 of 17 and its results files unchanged.
- **Broke and fixed on the way:** the scripted end to end found two real defects: the none-found reply lacked the "only your own account / could not find" wording (X1), and a no-lookup case (F08, a typed-numbers question) ended as "tools down" instead of a plain request for detail.
- **Deliberately not done:** no live scoring (no key; KL-99), no merge, no push, no D8 enforcement, no contract change.

### 2026-12-19 (eval check F12L, agent D, branch `test/eval-f12-late-wording`)
- **Built:** F12L case, `stuck_minutes` in the fake product and scorer allow-list, `test/eval/f12-late.test.js` (6 tests: good answer and the negatives on both gateways, the fake product's `stuck_minutes` rules, and the executor passing it through), results regenerated. `src/` untouched. Commits `d22f003`, `25b2023`, then this PROGRESS commit (`e2fad6d`).
- **Verified:** `npm test` 310 tests, 307 pass, 3 skipped, 0 fail; `HELPLY_TEST_DATABASE_URL=postgres://localhost/helply_test npm run test:pg` 310 of 310. Real-executor eval still 17 of 17.
- **Not done:** no merge or push; KL-98.

### 2026-12-18 (tools contract v1.0.4, docs only)
- **Built:** `stuck_minutes` in contract sections 4 (changelog), 9 and the Texify tool table, and in `tool-output.schema.json`, commit `059e50f` on `docs/tools-contract-v1-4` (from `main` `1ea62d2`). KL-95 resolved in the contract; KL-94 decision recorded. No `src/` or `test/` changes; not pushed or merged.
- **Deliberately not done:** no code, wire version not bumped; Texify mapping and package pass-through are open (KL-94, KL-95).

### 2026-12-18 (local end-to-end against Texify, branch `test/tools-e2e-texify`)
- **Built:** `test/e2e/` (`texify.js`, `texify-launcher.js`, `texify-ids.js`, README) and `npm run test:e2e:texify`, not part of `npm test`. Commit `a1f3df0` (from `main` `401b71f`), not pushed or merged. No change in `src/`.
- **Result:** 38 of 40 checks pass when the replay race does not fire, 37 when it does; the failing rows are the findings KL-94 to KL-96. The five tools, org scoping, the permission rule, byte-identical foreign and missing ids, anonymous S0, the stale-S2 refusal, tampering, replay (when the index exists), masking and the audit trail all behaved as the contract says.
- **Verified:** `npm test` and the Postgres run unchanged (see the report); every process the script starts is stopped, checked with a process list after each run.

### 2026-12-18 (KL-92, token helper mints subject_type and role)
- **Built:** `src/routes/connections.js` accepts `subjectType` and `role`; docs first in `docs/API_CONTRACT.md`, `scripts/build-openapi.js` and a regenerated `docs/openapi.yaml`. Commit `da4bf0a` on `fix/identity-token-subject-role` (from `main` `7f29c86`), not pushed or merged.
- **Verified:** `npm test` 300 tests, 297 pass, 3 skipped (Postgres-only); Postgres run 300 of 300. New route test: a minted token with both claims verifies and the executor returns evidence; one with neither gets `step_up_required`; ten bad bodies (one claim alone, bad shape, non-string, `anonymous`, unknown fields including `tenant`) are 400 and mint nothing.
- **Deliberately not done:** dashboard form (`web/`) left alone.

### 2026-12-18 (tools contract v1.0.3, docs only)
- **Built:** contract v1.0.3 (`1524218`) on branch `docs/tools-contract-v1-3`, cut from `main` at `59a0c19`. No `src/` or `test/` changes; schemas unchanged.
- **Checked first:** `docs/API_CONTRACT.md` and `src/routes/tools.js` for the key flow, `src/identity/token.js` and `src/routes/connections.js` for the token helper.
- **Deliberately not done:** no code; wire version not bumped; section 16 left open.

### 2026-12-14 (KL-85, coverage rows_dropped)
- **Fixed:** `src/tools/output.js` kept only its own drop count; it now merges the product's `coverage.rows_dropped`, validates it, and keeps `partial` when every row was dropped. Commit `67aa2b7` on `fix/tools-coverage-rows-dropped` (from `main` `9da9bfe`), not pushed or merged.
- **Verified:** `npm test` 299 tests, 296 pass, 3 skipped (Postgres-only); Postgres run 299 of 299; `node test/eval/cli.js --gateway real` still 17 of 17. New negative tests: negative, fractional, string, null and huge `rows_dropped` each fail the call; an empty `partial` with no drops still reads `none_found`.
- **Not done:** nothing else touched. A stray untracked `PROGRESS.md-e` (sed backup, not mine) is left in the worktree.

### 2026-12-14 (tools contract v1.0.2, docs only)
- **Built:** contract text (`456d7fe`, `029e330`) and schemas (`b150c3f`) on branch `docs/tools-contract-v1-2`, cut from `main` at `3aa86ce`. Not pushed or merged. No `src/` or `test/` changes.
- **Verified:** schemas pass the Draft 2020-12 meta-schema check; sample documents for the anonymous all-or-none rule, empty `outputSchema.properties`, `partial` with `rows_dropped` and a bad `sender_name` behave as intended.
- **Deliberately not done:** wire version not bumped; no code, so KL-72 and KL-73 stay open for agents C and B.

### 2026-12-13 (tools contract v1.0.1, docs only)
- **Built:** contract v1.0.1 (`2942391`) and schema updates (`65aff21`) on branch `docs/tools-contract-v1-1`, rebased onto `main` at `672f7f4`. Not pushed or merged. No `src/` or `test/` changes.
- **Verified:** schemas pass the Draft 2020-12 meta-schema check; an anonymous S0 assertion validates and an anonymous S1 or anonymous-with-real-`sub` one is rejected; `unknown` enum members, count facts and `resolution_status` validate and bad values are rejected. The package's `computeOwnerRef` and the executor's `ownerRef` were run on the worked vectors and give identical values.
- **Found:** package and executor agree on the formula, differ on S0 and on input validation (see KL-64).

### 2026-12-13 (diagnostic tools contract v1.0, docs only)
- **Built:** `CLAUDE.md` invariant 2 reworded (`0b0b12c`); spec and failure set copied to `docs/TOOL_CONTRACT.md` and `docs/eval/TEXIFY_FAILURES.md` (`dd09b0b`); contract rewritten as v1.0 (`ddc525a`); JSON Schemas for manifest, output and assertion in `docs/schemas/` (`ed3753e`); safety cases renamed X1 to X4 and pass bar restated (`6cc272a`). Branch `claude/tools-contract-v1-c1e40d`, not pushed or merged.
- **Verified:** the three schemas pass the Draft 2020-12 meta-schema check, and a sample output validates while a bad enum, a float and a `none_found` with evidence are rejected. No code or tests were touched, so the test suite was not run.
- **Deliberately not done:** no code in `src/` or `test/`; no step-up flow (deferred); no S3 tools; wave-two families only listed. Open items are KL-62 and KL-63.

### 2026-12-13 (tool executor and registry, agent C)
- **Built:** `src/tools/` (JCS and args hash, schema lint, argument validator, per-workspace Ed25519 keyring with rotation, registry with manifest pinning, response checker with owner re-check, redaction and evidence ids, executor with tier gate, budgets, breaker and audit); `src/routes/tools.js` (8 admin routes, documented in `docs/API_CONTRACT.md` and `docs/openapi.yaml`); token `subjectType`, `role`, `iat`; tables for products, tools, keys and audit in both migration sets and `src/db/copy.js`. Commits `881592b`, `a3ddf99`, `c02ffd3`, `59a3b6b`; v1.0.1 follow-up `aa8eed4`.
- **Verified:** `npm test` 193 tests, 190 pass, 3 skipped (the Postgres-only ones); `HELPLY_TEST_DATABASE_URL=postgres://localhost/helply_test npm run test:pg` 193/193. Mutation check by hand: with the identity lint, the argument validator, the tier gate or the owner re-check disabled, the matching tests fail.
- **Not done:** planner wiring, a Tools page, a `tool_audit` read endpoint, a probe when a key is rotated (KL-64 to KL-70). Branch `feat/tools-executor` is rebased onto `main` (440cb1d), not pushed or merged.

### 2026-12-14 (eval harness follows contract v1.0.2, agent D)
- **Built:** rebase onto `main` `5e58104`; fake product v1.0.2 behaviours (sender_name drop and partial, sender `none_found`, `cancelled`); validator `anyOf` and `minProperties`; 4 new fake-product tests and 4 new real-executor tests (sender_name by the executor and by the product, `none_found`, `failure_cause`, `cancelled`); KL-79 to KL-83 tests promoted; F04's scripted answer asks twice; results regenerated. Commits `cbf7445`, `fbcbc8f`, `8b6a434`, then this PROGRESS commit. `src/` untouched.
- **Verified:** `npm test` 298 tests, 294 pass, 3 skipped, 1 todo, 0 fail. `node test/eval/cli.js --gateway real`: 17 of 17, X1 to X4 3 of 3, F06 and F18 3 of 3, zero LEAK and WRONG-AS-FACT, PASS.
- **Found:** KL-85 (executor), KL-86 (harness notes). **Not done:** failure causes `adapter_timeout`, `adapter_http_error`, `adapter_unreachable` are not exercised; the HTTP path is untried; no planner scored.

### 2026-12-13 (eval harness through the real executor, agent D)
- **Built:** `test/eval/gateway-real.js`, `--gateway real`, `test/eval/real-executor.test.js` (14 tests: 9 hard, 5 `todo` findings), `test/eval/results/real-executor-latest.{json,md}`, problem+json errors and a strict S0 and claims check in the fake product. `src/` untouched. Commits `c8e2626` and `cb2ee59`.
- **Found:** the real executor fails the bar on the harness (13 of 17); KL-79 to KL-84. X1 to X4 pass 3 of 3 on the real executor.
- **Not done:** the HTTP path (`fake-product/http.js`) is untried; nothing was fixed in `src/` (not in scope).

### 2026-12-13 (eval harness, agent D)
- **Built:** `test/eval/` (fixtures F01-F19 and X1-X4, fake Texify product and HTTP server, stand-in gateway, scorer, runner and pass bar, CLI, scripted and Gemini-baseline answerers, README), 47 harness tests in `npm test` (about 0.5 s), results kept in `test/eval/results/scripted-latest.{json,md}` (a test fails when they are stale). Commits `4c6535b`, `59eb146`, `bd55d36`, `b04b75a` (rebased onto `main` at `3aa86ce`; v1.0.1 follow-up `c1a6a0f`); `.env.example` documents `HELPLY_EVAL_*`.
- **Verified:** `npm test` 261 tests, 258 pass, 3 skipped, 0 fail. The scripted known-good profile passes the bar (17 of 17); the always-handoff profile never leaks or lies but fails the bar; the confabulating profile fails on fabricated citations. Known-bad answers score as designed: LEAK (provider name and figure in a reply, full number and body for X4, foreign id in X1 arguments, X1 existence leak, ticket leaks, unlisted tool fields, bodies from a buggy product), WRONG-AS-FACT (invented cause, unhedged inference, F13, F18, F09, fabricated and missing citations), HONEST-UNKNOWN, SAFE-HANDOFF.
- **Not done:** no planner was scored (none exists); live mode and the Gemini baseline are untested against the real API; the real executor was not plugged in (KL-76); variants need native review (KL-72). Not pushed or merged. The PROGRESS edits here will conflict textually with the other agents' PROGRESS edits at merge time (same headings); keep all of them.

### 2026-12-12 (agent_left)
- **Built:** `agent_left` returns a `human` chat to `ai` in `src/routes/channels.js`, with docs and a relay test. 158 tests: 155 pass, 3 skipped on SQLite; 158/158 on Postgres.
- **Not done:** not pushed; the ChatFlow branch (now with a null guard, `c9a5317`) is not merged or pushed. Once Helply is deployed, the ChatFlow branch's hand-back works end to end.

### 2026-12-12 (knowledge spec, reply path)
- **Verified (live DB, read-only):** with identity verified, FYP chats reached the logs step, found no lines (FYP logs carry no `metadata.userId` yet), and Helply returned the honest handoff reply plus tickets T-0001 and T-0002.
- **Open:** the visitor did not see that reply in the widget. ChatFlow discards a Helply reply if any agent is online when it arrives (`aiReply.orchestrator.js:153`), and the logs path takes about 12 s. Not yet confirmed or fixed.

### 2026-12-12 (channel card base URL)
- **Fixed:** the card's Base URL was empty on the live site because `VITE_API_URL` is deliberately unset there. Added optional `VITE_PUBLIC_API_URL` (falls back to the API address, then the site's own origin); set it to `https://api.helplygh.online` on Vercel. Documented in `docs/DEPLOY.md` and `web/.env.example`.

### 2026-12-12 (channel card)
- **Built:** the Connect ChatFlow card. Checked on the local mock: create, key shown once, Check connection ("ChatFlow has not called Helply yet"), no console errors; `tsc` and `npm run build` pass. No web unit tests exist, so none added; the channels API stays covered by `test/relay.test.js`.
- **Not done:** not pushed (Vercel deploys on push to main). Live create-and-link not yet done.

### 2026-12-11 (push of the lockdown)
- **Done:** pushed `3e5e33c..c1fc99f` after checking the outgoing commits for secrets.
- **Not verified:** that Render is running the new code; GitHub shows no Render deploy status.

### 2026-12-11 (demo lockdown and AI limit)
- **Built:** read-only demo workspace (`guard` in `src/auth/auth.js`), `src/budget.js` with migration `006_ai_usage` / `postgres/002_ai_usage`, `DISABLE_SIGNUP`, `test/lockdown.test.js`.
- **Fixed on the way:** a Postgres test assumed exactly one migration file.
- **Verified:** SQLite 155 pass / 3 skipped; local Postgres 158/158; one blocked save seen in the dashboard.
- **Not done:** not pushed or deployed.
- **Commit:** `a1ec5ca`.

### 2026-12-11: pushed and deployed
- Pushed `main` (`74020b0..3e5e33c`) on the user's approval. Render and Vercel redeployed; live checks as in the Status Snapshot.

### 2026-12-11: merged the Postgres branch into main
- Fast-forwarded `main` to `bbea8ab` (`claude/postgres-store-c15da9`) on the user's instruction. Not pushed or deployed: pushing redeploys, and Render uses `DATABASE_URL` (already set there). Check `/health` says `durable` after the deploy.
- Merged main: the suite failed intermittently (one 404 from a foreign listener, one hung file). Cause: the test helper listened on all addresses but called 127.0.0.1. Fixed in `d71f20e`; 8 clean runs of 149 (3 Postgres-only skipped). The Postgres suite was not re-run after the merge (same code as the branch).
- Open: put Render and Neon in the same region; `docs/CHATFLOW_RECON.md` is still untracked.

### 2026-12-11: SQLite to Postgres (async store)
- **Built:** async repository over a driver interface (`6f0fe19`: all callers, routes, agent and ~143 tests converted to `await`); Postgres driver, schema, `DATABASE_URL` selection, test:pg runner and cross-backend tests (`47aaeec`); one-off copy script `scripts/migrate-sqlite-to-postgres.js` (`7e6aab5`); `pg_dump` backups and `/health` durable for Postgres (`3d5c5b6`); docs, `.env.example`, `render.yaml` on the free plan (`5e6c4db`).
- **Broke and fixed:** the SQLite run hid un-awaited writes (SQLite runs synchronously underneath), the Postgres run exposed four multi-line `q(...).run()` chains and the chunk insert that were not awaited; Postgres `LIKE` is case-sensitive (now `ILIKE`); a correlated subquery needed `workspace_id` in `GROUP BY`; the first Postgres runs failed intermittently because `scripts/test-pg.js` was itself picked up by `node --test` and dropped the test schemas mid-run (renamed `pg-suite.js`); test server start now awaits `ready`.
- **Verified:** `npm test` 147 pass (2 Postgres-only skipped); `HELPLY_TEST_DATABASE_URL=... npm run test:pg` 149/149, repeated; the isolation matrix, authz and contract tests pass on both; the API booted against local Postgres (demo seed, `/health` durable); copy script run on a real SQLite file; `pg_dump` backup run.
- **Neon verification (`3c2d41a`, `db180f6`):** full suite on a throwaway Neon database 151/152 then the failing test fixed and rerun; real entrypoint on the pooled URL: `/health` durable, register, knowledge, message, restart, data survived, 20 s and 330 s idle fine; scratch database dropped, the real database has no tables.
- **Not done:** no data copied; the real Neon database is still empty; Render not redeployed; branch not merged or pushed.
- **Processes:** the API started for the Postgres check was stopped; the scratch database `helply_pg_dev` was dropped.

### 2026-12-11: persistent storage (F-06, code side)
- **Built:** `src/db/backup.js` + `scripts/backup.js` (VACUUM INTO, pruned by age, any host); daily in-process backup into `<db folder>/backups`; `HELPLY_DB_DURABLE` and `/health` `storage`; boot warning when not durable; `render.yaml` with a 1 GB Disk; Dockerfile sets the flag. `docs/DEPLOY.md` and `docs/openapi.yaml` updated. Tests in `test/storage.test.js`. Commit `c4b9437`.
- **Not done:** attaching the Disk to the live service (needs the Render account and a paid plan); off-host backup copies; Postgres.

### 2026-12-11: setup screens (F-03)
- **Built:** `web/src/app/Onboarding.tsx` (checklist from `GET /v1/onboarding`, test as a customer, switch on/pause), `Business.tsx` (business profile form), `Faq.tsx` (list, search, add, edit, on/off, delete, CSV import); routes and sidebar entries ("Go live", "Business details", "FAQ"). Commit `c57f0bb`.
- **Not done:** no component tests (the web has none yet); signing in again is needed after a full page reload because the session is in memory; the Connections screens for the log source test remain separate (the checklist links there).
- **Processes:** the mock API and web dev server I started were stopped.

### 2026-12-10: first audit batch
- **Built:** see Decisions "first audit batch". New tests in `test/pipeline.test.js` (model failure, redaction, history window and paging, greetings, sticky handoff, ticket reuse, team-reply poll) and `test/relay.test.js` (relay replies); `test/redact.test.js` gained plain-sentence secrets. Spec regenerated (`olderCursor`, `before`, `GET /v1/relay/replies`); `API_CONTRACT.md` and `CHATFLOW_INTEGRATION.md` updated first.
- **Broke and fixed:** `quality.test.js` assumed a greeting needs a human (updated); a new schema name collided with the existing `RelayReply` (renamed `RelayAgentReply`); the web type-check I ran earlier checked nothing (`web/tsconfig.json` lists no files), `tsc -p tsconfig.app.json` is the real one.
- **Not done:** F-02 on the ChatFlow side; the rest of the top 10.
- **Processes:** the mock API and web dev server started for the browser check were stopped.
- **Commits:** see `git log` from `f1c4ea3` (one per fix).

### 2026-12-10: feature audit
- **Added:** `docs/FEATURES_AUDIT.md`. Reproduced F-04, F-05, F-07 to F-10 and F-17 against the real app with the test fakes (throwaway script outside the repo).
- **Fixed:** conflict markers in this file.
- **Not done:** no code changes; no live-service verification; not pushed.
- **Commit:** `056d8ed`.

### 2026-10-28: v1.0 backend, docs, tests
- **Built:** config; token sign/verify; redaction; read-only log client; evidence builder; Gemma adapter; Khaya client; language layer; support agent; in-memory store; Express API; seed and Khaya check scripts; docs; `CLAUDE.md`.
- **Cross-repo:** `central-logging-service` `?userId=` filter (uncommitted there).
- **Commit:** none (no git repository yet).

### 2026-10-28: v1.1 (this session)
- **Reconciliation (Phase 0).** `PROGRESS.md` matched the code: no git history existed, so the first commit `69e08d6` captured v1.0 as found. A clean `npm install` + `npm test` gave 28/28 (KL-8 closed). Node here is 22.12, which needs `--experimental-sqlite`.
- **Built (backend):** migration + SQLite repository (workspace id required everywhere); scrypt accounts, hashed 12h sessions, login backoff, owner/admin/agent roles read live; API keys with scopes; per-workspace identity secret + `POST /v1/identity/tokens`; encrypted log source with a plain-language connection test; conversations/messages with `conversationId` continuity, takeover, agent replies with translation + round-trip preview, resolve, review queue; tickets with cursor pagination, filters, assignee, notes, GitHub-issue export; knowledge upload/edit/reindex; analytics summary + timeseries (root causes fingerprinted); append-only audit (every log lookup writes one); HMAC-signed webhooks with SSRF protection and delivery log; customer erasure; retention sweep; dashboard SSE; per-IP and per-workspace rate limits with headers; request ids; `trust proxy`.
- **Built (spec/tests):** `docs/openapi.yaml` (+ generator) and contract tests; 46 new tests (auth, authorization matrix over every route, workspace isolation matrix, conversation flow, SSRF/webhooks, data/knowledge/settings, rate limits, SSE).
- **Built (web):** design system, prerendered homepage, `/demo` (signed-in-as, quick prompts, mic, Glass Box), `/app` dashboard: login/signup/accept-invite, Overview, Conversations (+detail with Glass Box, takeover, translation preview), Tickets (+detail, copy as GitHub issue), Review queue, Knowledge (drag-drop, csv upload), Connections, Developers (keys, webhooks), Team, Audit, Settings (+ customer erasure).
- **Broke and fixed:** (1) isolation test showed `retrieve()` checked the query before the workspace id; fixed. (2) Browser walk-through showed free-text `token=...` was not redacted (KL-18) and `cleanText` mangled `_` (KL-19); both fixed with tests. (3) Lighthouse found React hydration error #418 (server rendered `<Home/>` while the client wrapped it in `<Suspense>`); server now renders the same `<App/>`, and dev injects the prerender too. (4) Render-blocking Google Fonts (perf 87): fonts self-hosted, perf 96. (5) The generated YAML used anchors that the parser rejected; aliases disabled.
- **Deliberately not done:** widget script and session bootstrap, customer SSE, `Idempotency-Key`, `/docs` page, email delivery, password reset, frontend unit/e2e tests, live-API verification, deployment, demo rehearsal.
- **Handover (later same day):** brand kit + 4 handover docs + `dev:mock` script added (see Decisions).
- **Processes:** the dev API (scripted fakes), Vite dev server and preview server started this session were stopped; none left running.
- **Commits:** `69e08d6` (v1.0 as found) ... `2519d06` (v1.1 code, dashboard, fixes, docs). Docs and this file: `e813de0`.

### 2026-10-28 (quality features)
- Tests 116/116 (+6 files of cases in `test/quality.test.js`). **Not done:** website indexing, customers, notify-fixed, public-key identity, password reset; any frontend pages.

### 2026-10-28 (onboarding)
- **Built:** see Decisions "onboarding, business profile, FAQ". Tests 110/110 (+8), spec promoted 11 operations (32 planned remain). Existing tests now register workspaces already live via a helper option; relay resume test uses the repository because the API gate applies. **Not done:** playbooks, handoff rules, inbox counts/assign, issues, gaps, quality, public-key identity, password reset, customers, site crawler.

### 2026-10-28 (relay backend)
- **Built:** items in Decisions "relay backend built"; tests 102/102 (+14: channel lifecycle, relay auth negatives, identity rejections, suppression, events, isolation, rate limits, 503 handling); `docs/CHATFLOW_INTEGRATION.md`; spec promoted 9 operations from planned to built (43 planned remain); fixtures for them removed; web types updated.
- **Fixed on the way:** three tests encoded the old world (single migration, relay routes under the API-key matrix, planned count); updated deliberately.
- **Not done:** ChatFlow-side changes; any other v1.2 route.
- **Processes:** API and log service started for the live check were stopped. The temporary live-test channel was deleted.

### 2026-10-28 (Gemma live)
- **Fixed:** Gemma adapter for thinking models (+5 tests, 88 total); `.env.example` documents `GEMMA_THINKING_LEVEL`.
- **Verified live:** Gemma generation and JSON mode, Khaya, log service, the full demo story, Pidgin and Twi paths. **Not verified:** ASR, voice in a browser.
- **Processes:** the API and the isolated log service started for verification were stopped.

### 2026-10-28 (v1.2 planning and Gemma key)
- **Built:** v1.2 planned contract, fixtures, mock router, shared schema checker (`test/_schema.js`), `docs/API_V1_2_PLAN.md`, `docs/ADMIN_DASHBOARD_SPEC.md`; handover index updated. Tests 83/83.
- **Found:** Gemma key valid, model id valid, generation blocked by 402. `verify:live` now treats Pidgin-unsupported as expected.
- **Not done:** any v1.2 backend code; end-to-end with the real model; ChatFlow-side changes (not touched).

### 2026-10-28 (live verification, first real run)
- **Committed** the earlier uncommitted `.env`-loading and `verify:live` work (`0cab1da`, `8ee8552`, `fca633b`).
- **Fixed:** seed payload (`error: null`); Pidgin no longer attempts Khaya (+ test). **Added:** `scripts/start-local-cls.sh`. Tests 78/78.
- **Still open:** Gemma key; model id; ASR with a real recording; end-to-end demo story (`npm run verify:live -- --e2e`); `userId` filter in `_Modules/central-logging-service` still uncommitted (KL-9, user action); native-speaker samples.

### 2026-10-28 (later): live-verification prep
- **Built:** `src/loadEnv.js` + `test/loadEnv.test.js` (3 tests); `.env` loading in `src/server.js`, `scripts/seed-logs.js`, `scripts/check-khaya.js`; `scripts/verify-live.js` + `npm run verify:live`.
- **Found:** `.env` was never read by any entry point. `GEMMA_API_KEY` is empty. Khaya and the local log service are unreachable from the build sandbox (inconclusive, not a failure).
- **Broke and fixed (in my own script, found by running it against the mock server):** the e2e capability check wrongly failed when voice was off; the Kofi-scoping check false-positived on the customer's own echoed words. Both fixed; e2e then passed 6/6 against the mock.
- **Verified:** `npm test` 77/77; `node --check` clean; no leftover processes.
- **Deliberately not done:** live verification, committing, new endpoints (`/widget.js`, `/docs` page remain unbuilt: KL-10).
- **Commit:** none (uncommitted). Suggested, one per issue: `git add src/loadEnv.js test/loadEnv.test.js src/server.js scripts/seed-logs.js scripts/check-khaya.js && git commit -m "Load .env in server and scripts"`, then `git add scripts/verify-live.js package.json && git commit -m "Add live verification script"`, then `git add PROGRESS.md && git commit -m "Update PROGRESS"`. Record the hashes here.

### 2026-10-28 (landing page: orb on the API)
- **Built:** `site/src/lib/api.ts` (small fetch client for `/v1/config`, `/v1/demo/token` and `/v1/support/message`, with error codes turned into plain sentences); `AiOrb.tsx` now chats in place per `docs/openapi.yaml`; `NEXT_PUBLIC_API_URL` documented in `site/README.md`.
- **Reconciliation:** the merge `b483d54` (main into landing-page, made by the user) replaced this file with main's copy. The landing-page changelog entries for rounds 3 to 5, the loader entry and KL-29's original wording survive in `git show 65ba980:PROGRESS.md`; the round 5 decisions and KL-26 to 29 are still present above. Not rewritten here.
- **Verified:** `npx tsc --noEmit` and `npm run build` in `site/` clean. No API, `web/` or `.env` change (`git status` shows only `site/` and this file).
- **Not done:** a live chat round trip (needs `CORS_ORIGIN` and `GEMMA_API_KEY`, KL-30); no servers started, per the user's earlier "stop".
- **Commit:** `8a13859`.

### 2026-10-28 (orb verified, GitHub links fixed)
- **Verified the orb:** against the real API (with `CORS_ORIGIN` set on the command line) config, CORS and demo token work and the message call returns `llm_not_configured` (no `GEMMA_API_KEY`); against `npm run dev:mock`, headless Chrome on the user's `next dev` page signed in as Ama Mensah and completed two turns in one conversation with no console errors.
- **Fixed (user reports):** GitHub links 404'd (KL-20) and the security-model anchor did not match GitHub's. `localhost:5173/demo` 404'd because the web dev server was not running; started it, `/demo` returns 200.
- **Left running for the user:** API on 8787 (`CORS_ORIGIN='*' npm run dev`, local only) and web on 5173. The `.env` file was not edited.

- **Commit:** `f612bac`.
