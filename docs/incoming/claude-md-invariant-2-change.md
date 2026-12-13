# Proposed CLAUDE.md change (Helply), one invariant

## Replace invariant 2

Current:
> 2. **Retrieval, not agency.** The model has no tools. It proposes hints; code validates and fetches.

Proposed:
> 2. **Retrieval, not agency.** The model may only *request* a call to a read-only tool on this workspace's approved registry (`docs/TOOL_CONTRACT.md`). Code validates the arguments against the tool's schema, injects the verified identity, enforces the sensitivity tier, runs the call, and redacts the result. The model never supplies an identity, never sees a credential or assertion, and cannot call anything outside the registry. Tools never write.

## Add three new tests with it (each must fail the build)

1. No registered tool input schema may contain an identity-shaped field (`userId`, `customerId`, `orgId`, `accountId`, `email`, `phone`).
2. A tool call whose arguments contain an extra or out-of-range value is rejected, not trimmed silently.
3. A tool call requested for a tier above the session's verification level returns `step_up_required` and fetches nothing.

## Add to the "Security invariants" note

Invariants 1, 3, 4, 5, 6, 7 and 8 are unchanged. Invariant 6 now covers tool evidence: every claim cites an evidence id returned by a tool, or it is dropped.

## Also add to the repo

- Copy `tool-contract-spec.md` to `docs/TOOL_CONTRACT.md`.
- Copy `texify-failure-test-set.md` to `docs/eval/TEXIFY_FAILURES.md`, with the harness in `test/eval/`.
- Add a PROGRESS.md decisions-log entry dated 2026-12-13: read-only tool registry approved, pass bar approved, customer step-up deferred (S3 = human handoff).
