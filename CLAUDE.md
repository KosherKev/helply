# Helply: project rules for Claude Code

Open-source customer support that speaks Ghanaian languages and reads the company's logs to explain what went wrong. MIT. Node 22.5+, CommonJS, small core (Express and `pg` are the only runtime dependencies; `pg` is loaded only when `DATABASE_URL` is set).

**Start of every session:** read `PROGRESS.md` top to bottom, then `README.md`, `docs/ARCHITECTURE.md`, `docs/API_CONTRACT.md`. The kickoff task for the v1.1 expansion is `docs/CLAUDE_CODE_PROMPT.md`. Frontend/brand/language work is handed to other people: see `docs/handover/README.md`; the brand kit in `docs/brand/` wins over `docs/FRONTEND_SPEC.md` on colours, fonts and voice.

## Commands
```bash
npm install
npm test            # node --experimental-sqlite --test (158 tests at last count, includes the OpenAPI contract and isolation matrix; in-memory SQLite)
HELPLY_TEST_DATABASE_URL=postgres://localhost/helply_test npm run test:pg   # the same suite on a scratch Postgres database
npm run dev         # http://localhost:8787  (web/: cd web && npm run dev -> :5173; npm run build runs tsc + prerender)
npm run dev:mock    # API with scripted fakes for model/Khaya/logs: for frontend work without keys
npm run seed        # fictional demo logs into central-logging-service (needs CLS_WRITE_KEY)
npm run check:khaya # verify Khaya endpoints with your key
```

## Security invariants (never regress; each has tests)
1. **Verified identity only.** The only user id ever used to read logs comes from a verified token. Never from a message, a request body, or model output.
2. **Retrieval, not agency.** The model may only *request* a call to a read-only tool on this workspace's approved registry (`docs/TOOL_CONTRACT.md`). Code validates the arguments against the tool's schema, injects the verified identity, enforces the sensitivity tier, runs the call, and redacts the result. The model never supplies an identity, never sees a credential or assertion, and cannot call anything outside the registry. Tools never write.
3. **Scope is enforced twice:** in the query, and again on every returned row.
4. **Redact before the model.** Everything that reaches a model, a ticket or a customer passes `src/logs/redact.js`.
5. **Read-only log access.** Use a `logs:read` key only.
6. **Cited or rejected.** Explanations must cite real evidence line ids; model output is cleaned.
7. **Fail closed.** No/bad token or unreachable log source means no log access.
8. **Workspace isolation (v1.1).** Every query is scoped by a tenant id taken from the session, API key or verified token. Never from the request body.

Invariants 1, 3, 4, 5, 6, 7 and 8 are unchanged. Invariant 6 now also covers tool evidence: every claim cites an evidence id returned by a tool, or it is dropped.

Three tests guard invariant 2 (each must fail the build):
1. No registered tool input schema may contain an identity-shaped field. Deny list (names matched case-insensitively): `userId`, `customerId`, `orgId`, `accountId`, `email`, `phone`. A field such as `recipient_last4` is allowed: it is a customer-supplied filter, not an identity.
2. A tool call whose arguments contain an extra or out-of-range value is rejected, not trimmed silently.
3. A tool call requested for a tier above the session's verification level returns `step_up_required` and fetches nothing.

## Conventions
- Docs first: update `docs/API_CONTRACT.md` (and `docs/openapi.yaml` once it exists) before changing API behaviour.
- Every behaviour change ships with a test, especially identity, scoping, redaction and authorization (include the negative cases).
- Each external dependency (model, language provider, log source, store) stays behind a small interface in one file.
- No secrets in the repo. `.env` is gitignored; `.env.example` documents every variable.
- Commits: short and succinct, one per issue, no `Co-authored-by` trailers. Never merge branches.
- The product name lives in one constant (`HELPLY_BRAND` / `web/src/brand.ts`). Do not hard-code it in copy.

## Session continuity & documentation discipline for this project

`PROGRESS.md` at the repo root is the single source of truth for project state. At the start of any session, read it top to bottom before touching anything else: it tells you what exists, what's decided, what's blocked, and what to do next. If a `BUILD_PLAN.md` or similar phase plan exists, cross-check `PROGRESS.md`'s claimed phase against actual `git log` history, not just commit messages: read the diffs, not just the subject lines, since a commit can touch more than its message says.

Every session that does real work must, before finishing:

1. Update the Status Snapshot table (current phase, blocking issues, next action, repo state, verified-running).
2. Add a dated entry to the Decisions log summarizing what was decided and why.
3. Add or update entries in Known Limitations for anything left undone, deferred, or discovered: numbered sequentially, marked ~~resolved~~ (strikethrough) rather than deleted when fixed.
4. Update Next Steps in order, striking through completed items rather than removing them.
5. Append a dated Changelog entry describing what was built, what broke and got fixed, what was deliberately not done, and the commit hash.
6. Verify before claiming anything done: run the project's analyzer and full test suite, and only report something as working after actually seeing it pass. Don't assume from the diff alone.
7. Commit the code and documentation changes together (or in clearly linked commits), and record the real commit hash in `PROGRESS.md` rather than leaving it as "pending."
8. End every process you spawned (dev servers, test runs, build daemons) before ending the session: check with a process list and kill anything you started that isn't the user's own active session.

If you find `PROGRESS.md` is stale relative to `git log` (work landed that was never documented), reconcile it explicitly in its own section rather than quietly overwriting history: say what was found, what was verified, and what's still genuinely open.
