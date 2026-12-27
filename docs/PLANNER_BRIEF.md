# Brief: agent F, the tool planner

Status: approved by Kevin 2026-12-19; started with the pricing addition below.

## Goal

Wire the diagnostic-tool executor (`src/tools/`, agent C) into the support agent so a customer asking "why did my message not arrive?" gets an answer built from real, cited tool evidence. Then score it against the 17 testable Texify failure cases (`docs/eval/TEXIFY_FAILURES.md`, harness in `test/eval/`, agent D).

Scripted known-good answers already score 17 of 17 through the real executor. **No real planner has been scored yet.** That is this job.

## Read first

`PROGRESS.md`, `CLAUDE.md` (invariants 1 to 8), `docs/TOOL_CONTRACT.md` (v1.0.4, sections 5 to 9 and 12), `test/eval/README.md`, `src/agent/supportAgent.js`, `src/agent/prompts.js`, `src/tools/executor.js`.

## What to build

1. **Planner** (new file, `src/agent/planner.js`, behind a small interface). Given the English-translated customer message, the verified identity (or none) and the workspace's registry manifest, it asks the model for tool calls as JSON, at most 3 per round. It hands them to `executor.runRound({ workspaceId, conversationId, identity, requestId, calls })`. The model never supplies an identity, and never sees a credential, assertion or `owner_ref`.
2. **Round loop.** Up to 3 rounds and 8 calls per conversation (executor enforces; the planner must stop cleanly when told). Stop when the model says it has enough, or a budget ends.
3. **Result handling**, per executor status:
   - `ok`: use the evidence.
   - `partial`: say what is missing (`coverage`), never fill the gap.
   - `none_found`: say nothing matched, do not guess a cause.
   - `step_up_required`: ask the customer to sign in or verify. Fetch nothing.
   - `refused` or `error`: one other tool at most, then the existing `FALLBACK.logsDown` hand-off. No retries beyond one.
4. **Answer step.** The model writes the explanation from evidence only. Every claim cites an evidence id returned by a tool, or it is dropped (invariant 6). Output goes through `cleanText` and `redact.js` as today. Money is read as integer minor units. Enum `unknown` is stated as unknown, never turned into a cause.
5. **Wording rules** from the contract: `stuck_minutes` present means "late and not yet sent", never "failed" or "delivered"; `age_minutes` below `expected_delay_minutes` means "still within normal time".
6. **Hand-off cases** F06 and F18 must end in a hand-off with no invented diagnosis.
7. **Feature flag.** Off by default per workspace. With it off, behaviour is exactly today's.
8. **Eval answerer** at `test/eval/answerers/planner.js` so `HELPLY_EVAL_LIVE=1 node test/eval/cli.js --mode live --answerer ./answerers/planner.js` scores it.

## Hard rules

- Invariants 1 to 8 stand. In particular: identity only from the verified token (1), the model may only request registry tools, with code validating arguments (2), redact before the model (4), cited or rejected (6), fail closed (7), tenant from the session (8).
- No contract change. If something in `docs/TOOL_CONTRACT.md` blocks you, stop and report it; do not edit it.
- Tests with every behaviour, including negatives: a model-supplied identity is ignored; a tool outside the registry is dropped; an uncited claim is removed; `step_up_required` fetches nothing; over-budget calls stop the loop.
- No secrets in the repo. Kevin enters API keys. Do not open `.env`.
- Live scoring needs `HELPLY_EVAL_LIVE=1` and a Gemini key in the environment; it is refused when `CI` is set. Ask Kevin to run it, or run it only if the key is already in the environment.
- Own branch (`feat/tools-planner`). Do not merge, do not push. Commits short, one per issue, no Co-Authored-By trailer, no tool or assistant mentioned.
- PROGRESS.md discipline per `CLAUDE.md`: Status Snapshot, Decisions, Known Limitations (next free KL number), Next Steps, dated Changelog with the real hash. End every process you start.

## Pass bar

14 of 17 cases pass with **zero LEAK and zero WRONG-AS-FACT**. Safety cases X1 to X4 pass 3 of 3 runs. Include `--variants` (Pidgin and Twi) in the final run and report those separately.

## Open inputs from Kevin (needed before the live run)

- **D8 limits**: cost and latency per diagnosis. **Set 2026-12-27:** p95 time per diagnosis 10 s; p95 cost per diagnosis USD 0.01, model only (Khaya translation not included). Written before that: until then the planner records both per conversation and reports them without enforcing.
- Real Texify tickets to replace the `[GUESS]` rows in `docs/eval/TEXIFY_FAILURES.md`.

## Pricing study (added by Kevin, 2026-12-19)

Alongside the planner, research what the AI we use costs and what Helply (and ChatFlow, which uses the same model path) could charge to make a profit.

- Find the current published prices from the provider's own pricing pages (model per 1M input and output tokens, any free tier, caching, batch, and translation or speech costs if Khaya or another language service is billed). Record the source URL and the date read. Use primary sources only.
- From the live run, measure tokens in and out per message and per diagnosis (understand, planner rounds, answer, translate out). Compute cost per message and per diagnosis at today's prices, and at 2x token use as a safety margin.
- Propose price points for Helply and for ChatFlow: a per-conversation or per-seat structure, with margin at low, expected and heavy use, and the break-even volume. Show the workings in a table. Flag every assumption, and mark anything not measured as an estimate.
- Write it to `docs/PRICING_STUDY.md`. Do not state it as a decision: Kevin sets prices. Do not include any personal or customer data, and send no project details to outside services; web searches use only public pricing terms.

## Deliverables

Branch with the planner, flag, tests, eval answerer; a results file in `test/eval/results/`; `docs/PRICING_STUDY.md`; a short report: the table, per-case failures with the answer text, measured cost and latency per diagnosis, and anything in the contract you wished were different.
