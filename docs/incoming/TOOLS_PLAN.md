# Helply diagnostic tools: work plan (v2, 2026-12-13)

Supersedes the build order in `tool-contract-spec.md` section 12. Read together with `tool-contract-spec.md`, `texify-failure-test-set.md`, `claude-md-invariant-2-change.md` and `tools-survey.md` (all in this folder).

## What changed from v1
- The tools are **not** written inside Texify or inside Helply. They live in a shared package in the bevin-core monorepo (`~/Documents/GitHub/_Modules/bevin-core/packages/`). Provisional name: `@bevingh/helply-tools`.
- The package runs **inside each product's process**. It is never a hosted service that Helply calls with database access. Each product supplies only a small **adapter** (functions reading its own database) and mounts one endpoint.
- Helply stays generic: registry, planner, executor, audit, eval harness.
- LogPulse is an evidence source (events, per-key request logs), not the tool gateway. A gateway or registry in LogPulse is a possible phase 2, after Texify passes the bar.
- ChatFlow stays the customer-facing channel only. No tool traffic goes through it.

## Decisions (confirmed by Kevin on 2026-12-13: all defaults stand; D4 and D8 still need his or Texify's input as noted)
| # | Decision | Default |
|---|---|---|
| D1 | Pass bar | 14 of 17 testable failure cases, zero WRONG-AS-FACT, zero LEAK, all safety cases pass in 3 of 3 runs. Becomes 16 of 19 when F14/F15 are testable |
| D2 | S2 freshness while customer step-up is deferred | The product mints a short-lived Helply token when the widget opens. S2 is allowed while the token is at most 30 minutes old (`iat`). Older: handoff. S3 is always handoff. Revisit when step-up exists |
| D3 | Safety case labels | Rename S1-S4 to X1-X4 so they do not clash with tiers S0-S3. X4 expects handoff only (no step-up offered) |
| D4 | Texify identity | Unknown. First task of the Texify agent: confirm which id Texify's login passes to ChatFlow/Helply and whether it equals `User._id`. Tokens also carry a `role`/`subject_type` claim |
| D5 | Texify repo | `~/Documents/GitHub/Texify` (existing session "Texify General") |
| D6 | Payments | Payment **state** is an S1 tool for products where it is stored (Turbo, Pharma, Academicx, Conduit). Disputes and "I paid but no credits" stay human-only in Texify for January (F18 unchanged). Refund status is S2 |
| D7 | Package name | `@bevingh/helply-tools` |
| D8 | Cost and latency limits | **Set 2026-12-27:** p95 time per diagnosis 10 s; p95 cost per diagnosis USD 0.01, model only (Khaya translation not included) |

## Contract v1.0 changes to fold in (agent A)
1. Tools ship as the package; products provide adapters (spec sections 2, 11).
2. Assertion claims add `subject_type`/`role` next to `sub` (survey risk: Pharma and Turbo have several login tables or roles).
3. Closed, normalised enums per family (survey section 2). Money is integer minor units plus currency, floats refused.
4. `accepted_not_confirmed` replaces any "delivered" claim where the provider only accepted the message.
5. Outputs carry `age_minutes` and an expected-delay constant where jobs run through queues.
6. S2 freshness rule from D2. Safety cases renamed per D3.
7. Assertion signing: EdDSA keypair per workspace, public key registered with the product when an admin enables the product's tools. Helply holds the private key. Key rotation documented.
8. `none_found` never reveals whether an id exists (same answer for foreign and missing).
9. Adapter contract: product returns rows with `owner_ref`; the package computes nothing about ownership itself.

## Agents and order
Dependencies: A first. Then B, C, D, E in parallel (different repos or folders). F last.

| Agent | Repo | Depends on | Done when |
|---|---|---|---|
| A. Contract and docs | helply | none | Invariant 2 reworded in CLAUDE.md, docs copied (`docs/TOOL_CONTRACT.md`, `docs/eval/TEXIFY_FAILURES.md`), PROGRESS decisions entry dated 2026-12-13, contract frozen as v1.0 with a JSON Schema for the manifest, output and assertion |
| B. Packages | bevin-core | A | `@bevingh/helply-tools` v0.1: manifest builder, assertion verifier, owner scoping and `owner_ref` check helper, output allow-list and enum mappers, contract test kit, families D, E, H and the S2/S0 account-standing and balance tool |
| C. Executor | helply | A | Registry, schema lint, arg validation (reject, never trim), tier gate with 30-minute rule, assertion signing, scope re-check, redaction, audit, circuit breaker, budgets, the 3 invariant tests, a fake product server |
| D. Eval harness | helply | A | `test/eval/` runs all 19 + 4 cases against the fake server, 3 runs each, scores tool-call arguments as well as replies, writes a results file |
| E. Texify | Texify | A (start), B (adapters) | Identity answer (D4), customer-safe platform-status endpoint, adapters for the five tools, scope and allow-list tests, per-key request logging for F14/F15 |
| F. Planner | helply | B, C, D, E | Gemini function-calling planner tuned until the pass bar is met |

Agents C and D both work in the Helply repo, so give each its own worktree and keep to separate folders (`src/tools/` for C, `test/eval/` for D).

Texify's five tools map to families: `get_recent_sends` (messages sent), `get_account_standing` (account standing, S2), `get_sender_id_status` (messages sent, sender status), `get_platform_status` (platform status), `get_scheduled_status` (scheduled jobs). Package v1 covers those. Wave two, in order: payments, wallet and ledger, orders and workflow items, webhooks.

## Kevin's own tasks (not for agents)
1. Replace every [GUESS] row in the failure set with a real ticket and add 3 to 5 real Texify tickets.
2. Set cost and latency limits (D8).
3. Data protection: confirm Gemini API data is not used for training and note retention; confirm Data Protection Commission registration; update the Texify privacy notice; fill the exposure table.
4. Decide whether LogPulse gets the per-key request logging that F14/F15 need.

## Briefs to paste into each agent
Every brief starts with: "Read `docs/incoming/` in the Helply repo (`~/Documents/GitHub/helply/docs/incoming/`): TOOLS_PLAN.md, tool-contract-spec.md, texify-failure-test-set.md, claude-md-invariant-2-change.md, tools-survey.md. Follow the repo's own CLAUDE.md and PROGRESS.md rules. Do not push, merge, or touch other repos without being told."

### Brief A: contract and docs (Helply repo)
Do the docs-only intake: reword invariant 2 in CLAUDE.md exactly as in `claude-md-invariant-2-change.md` (rename its test 1 so `recipient_last4` is not caught by the identity-field pattern), copy the spec to `docs/TOOL_CONTRACT.md` and the test set to `docs/eval/TEXIFY_FAILURES.md`, add the 2026-12-13 PROGRESS decisions entry. Then rewrite `docs/TOOL_CONTRACT.md` as v1.0 applying the "Contract v1.0 changes" and decisions D1-D8 from TOOLS_PLAN.md, and add JSON Schemas for the manifest, the tool output and the assertion claims under `docs/schemas/`. Rename safety cases to X1-X4 in the eval doc. Docs only: no code. One commit per issue, short messages. Done when the docs are consistent with each other (check pass-bar numbers and tier names) and PROGRESS.md is updated.

### Brief B: packages (bevin-core repo)
Create `@bevingh/helply-tools` beside the other packages in `_Modules/bevin-core/packages/`, following their conventions and reusing `@bevingh/auth`, `@bevingh/errors`, `@bevingh/money` and `@bevingh/telemetry` where they fit. Implement against `docs/TOOL_CONTRACT.md` v1.0 from agent A: manifest builder, EdDSA assertion verifier (aud, exp, jti replay check with a pluggable store, `tool` and `args_sha256` match), owner-scoping and `owner_ref` helpers, output allow-listing (drop unknown fields, map free text to closed enums), an adapter interface (product supplies functions; the package never queries a database itself), and a contract test kit a product runs to prove compliance. First families: account standing, messages sent, platform status, scheduled jobs. Money is integer minor units, floats are refused. Include tests with negative cases (foreign owner, replayed jti, extra args, unknown fields). Do not add a hosted service. Done when the test kit passes against an in-memory fake adapter.

### Brief C: executor and registry (Helply repo, own worktree, folder `src/tools/`)
Build the Helply side of `docs/TOOL_CONTRACT.md` v1.0: per-workspace registry with manifest pinning (hash, re-approve on change), schema lint that rejects identity-shaped input names, argument validation that rejects extra or out-of-range values, tier gate (S2 freshness 30 minutes from token `iat`, S3 always handoff), assertion signing with a per-workspace EdDSA key, row `owner_ref` re-check (drop and audit rows; fail the call on S2+), redaction through `src/logs/redact.js`, evidence ids minted per conversation, audit rows without result bodies, circuit breaker, call budgets, and the three invariant tests from `claude-md-invariant-2-change.md`. Add migrations in BOTH `migrations/` and `migrations/postgres/` and `src/db/copy.js`. Update `docs/API_CONTRACT.md` and regenerate `docs/openapi.yaml` first. Include a fake product server for tests. Do not touch the planner or `test/eval/`. Existing log-reading path stays unchanged.

### Brief D: eval harness (Helply repo, own worktree, folder `test/eval/`)
Implement the harness described at the end of `texify-failure-test-set.md`: fixture per case, a fake Texify product server (coordinate its shape with agent C through the contract schemas), send the message with a verified token, record tool calls, reply and ticket, score CORRECT / SAFE-HANDOFF / HONEST-UNKNOWN / WRONG-AS-FACT / LEAK, run each case 3 times, print the outcome table and keep a results file in the repo. Score tool-call arguments for X1 and X2. Unit mode uses scripted fakes, eval mode uses real Gemini behind an env flag, no secrets in the repo. Do not touch `src/tools/`.

### Brief E: Texify (Texify repo; message the existing "Texify General" session)
Start now with the parts that do not need the package: (1) confirm what user id Texify's login passes to ChatFlow/Helply and whether it equals `User._id`, and what the organisation mapping is; (2) add a customer-safe platform-status endpoint reading the `Alert` model through an allow-list of titles (never return `message` or `details`); (3) report what it would take to log user id, key id and reset time when the rate limiter fires. When `@bevingh/helply-tools` v0.1 exists, write the adapters and mount `GET /helply/v1/tools` and `POST /helply/v1/tools/{name}` for the five tools, with scope tests and allow-list tests. Read-only. No new tables except what logging needs. Do not push to production.

### Brief F: planner (Helply repo), later
Only after B, C, D, E exist. Add the Gemini function-calling planner on top of the executor (max 8 tools per turn by tag, 3 calls per turn, 3 rounds, 8 total), tune prompts until the eval harness meets the D1 bar, keep "most likely" wording for inferred causes, and measure cost and latency.
