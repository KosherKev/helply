# Architecture

```
 Customer (text / voice, Twi | Ga | Ewe | Pidgin | English)
        |
        v
 Channel: demo chat  |  ChatFlow widget (adapter)  |  Voice (Maame's Khaya ASR/TTS)
        |   message + signed token (from the company's backend)
        v
 +--------------------------- Helply API ---------------------------+
 | 1 Identity   verify token  -> verified user id | anonymous        |
 | 2 Understand Gemma 4: language, English, intent, search hints     |
 |   Language   Khaya translate (fallback: Gemma, flagged)           |
 | 3 Route                                                           |
 |    general question -> knowledge base (retrieve, answer or hand over)
 |    account issue + verified -> Evidence -> Explain (cited)        |
 |    account issue + anonymous -> ask to sign in (no log access)    |
 |    asks for a person -> hand over                                 |
 | 4 Reply      translate to customer's language, round-trip check   |
 | 5 Ticket     root cause + evidence for developers                 |
 +-------------------------------------------------------------------+
        |  read-only, scoped by verified user id + service
        v
 central-logging-service  GET /api/v1/logs?userId=&service=&from=&to=
```

## Modules (`src/`)

| Path | Responsibility |
|---|---|
| `identity/token.js` | HS256 token sign/verify on `node:crypto`. Rejects `alg=none`, bad signature, expiry, over-long lifetime, missing subject. |
| `logs/clsClient.js` | Read-only log query. Scope (service, userId) is set here from trusted values. |
| `logs/evidence.js` | Validates model hints, queries, **re-checks scope on every row**, redacts, ranks, caps, assigns ids `L1..Ln`. |
| `logs/redact.js` | Key-based and pattern-based redaction (JWTs, bearer tokens, API keys, emails, Ghana phone numbers, Luhn-valid card numbers). |
| `llm/gemma.js` | Gemma 4 over the Gemini API. One file to swap for a self-hosted endpoint. |
| `llm/retry.js` | One retry for a busy model, behind the same `generate` interface (used by the tool planner). |
| `llm/prices.js` | Published model prices with the date read, to cost a diagnosis from its measured tokens. |
| `language/` | Khaya client (translate, ASR, TTS) and the language layer with fallback and similarity. |
| `agent/supportAgent.js` | The pipeline above, plus output cleaning and citation validation. |
| `store/store.js` | The store facade: an async repository (`store/repo.js`) bound to one workspace for the agent. Every call returns a promise. |
| `store/repo.js` | All SQL. Written once against a small async driver; every method takes the workspace id first. |
| `db/index.js`, `db/sqlite.js`, `db/postgres.js` | The storage backend, one driver per database (`all/get/run/tx` plus three dialect helpers). `DATABASE_URL` selects Postgres (`pg`, the second runtime dependency), else `HELPLY_DB_PATH` a SQLite file, else in-memory SQLite. Schemas: `migrations/` (SQLite) and `migrations/postgres/`. |
| `server.js` | HTTP API, CORS, rate limit, console auth. |

## Storage and tenant isolation
`store/repo.js` talks to a driver, not to a database: `all(sql, args)`, `get`, `run` (with `?` placeholders), `tx(fn)`, plus `jsonText`, `groupConcat`, `isUniqueViolation`. The SQL is the common subset of SQLite and Postgres (timestamps are ISO text, flags are 0/1 integers, JSON is text), so one repository serves both and the same tests run on both. `LIKE` becomes `ILIKE` on Postgres to keep SQLite's case-insensitive search.

Workspace isolation is enforced in the query (every statement filters on `workspace_id`) and again in code (rows are re-checked, ids come from the verified credential). **Postgres row-level security** (a policy per tenant table keyed on a per-request `SET app.workspace_id`) would be a third layer, but it was left out on purpose: (1) it only protects if the API connects as a role that does not own the tables and every request runs inside a transaction that sets the variable, which interacts badly with pooled connections and with Neon's pooler (PgBouncer, transaction mode); (2) credential lookups (session, API key, relay key, invitation, public key) are legitimately cross-workspace and would need a second, privileged path; (3) SQLite has no equivalent, so it could not be the only guard and would not be covered by the shared test suite. It is the right next hardening step if Helply ever runs untrusted code or reports against the database directly; a sketch is in `PROGRESS.md` (Known Limitations).

## Design decisions

- **Retrieval, not tools.** ChatFlow's own AI plan already says the model gets no tools. We keep that rule: the model suggests hints, code decides what to fetch. This removes the largest prompt-injection risk (steering the lookup to someone else's data).
- **Two models of trust.** Customers, log text and documents are all untrusted data placed in delimited blocks; only our fixed instructions are trusted.
- **Honest uncertainty.** Unverified explanations are rejected; shaky translations are flagged; the default on doubt is a human.
- **Pluggable edges.** Model, language provider, log source and store are each one file behind a small interface.

## Integration points with the wider stack

- **central-logging-service (MIT).** Needs the `GET /api/v1/logs?userId=` filter (matches `metadata.userId`, plus an index). The company's API must log `metadata.userId`. The service does **no redaction at ingest**, which is why Helply redacts on read. Use bodies-off or redacting log shippers.
- **ChatFlow (text channel).** Production path: call `POST /v1/support/message` from ChatFlow's AI-reply orchestrator in place of (or before) its knowledge-only answer, passing the visitor's signed token. ChatFlow's existing gates (no agent online, plan, credits, human handoff) stay in charge.
- **Maame (voice).** Helply's `language/khaya.js` follows Maame's `khayaAsrClient` / `khayaTtsClient` (same endpoints and language-code mapping). The harness pattern (audio in, transcript, reply, audio out) is what `POST /v1/support/voice` does.
- **WhatsApp calling.** Not built. Meta's Cloud API calling needs your own WebRTC media server and a Cloud API number; track as a future channel.

## Verified vs. assumed (read before the demo)

| Item | Status |
|---|---|
| Identity, redaction, evidence scoping, agent behaviour, HTTP API | Verified by automated tests. |
| Khaya ASR and TTS request shapes | Taken from Maame's working clients. |
| Khaya **translate** path and body (`/v1/translate`, `{in, lang}`) | **Unverified.** Run `npm run check:khaya`; adjust `KHAYA_TRANSLATE_PATH` and `khaya.js`. |
| Gemma 4 model id on the Gemini API | **Unverified.** Copy the exact id from AI Studio into `GEMMA_MODEL`. The adapter retries without system instructions / JSON mode on a 400. |
| Pidgin code for Khaya (`kpo`) | **Unverified.** Falls back to Gemma if Khaya rejects it. |
