# Pricing study: what the AI costs, and what Helply and ChatFlow could charge

Status: **working study, not a decision.** Kevin sets prices and the D8 cost and latency limits. Written 2026-12-19 alongside the tool planner (`docs/PLANNER_BRIEF.md`).
Everything marked **(estimate)** was not measured. **No live model run has happened yet** (no key in the environment), so every token count below is an estimate from prompt and reply sizes, not a billed number. When `HELPLY_EVAL_LIVE=1` runs with a key, replace section 3 with the measured counts (the results file records `tokens` per run; see "How to replace the estimates").
No customer or project data was sent anywhere for this study: only the public pricing pages below were read.

## 1. Published prices (primary sources, read 2026-12-19)

### Model (Google, Gemini Developer API)
Source: <https://ai.google.dev/gemini-api/docs/pricing> (redirects to <https://aistudio.google.com/docs/pricing>), read 2026-12-19. USD per 1M tokens, Standard tier, paid.

| Model | Input | Output (thinking tokens count as output) | Cached input | Notes from the page |
|---|---|---|---|---|
| **Gemma 4** (what `GEMMA_MODEL=gemma-4-31b-it` points at) | **Not available on the paid tier** | **Not available** | n/a | Free tier only: "Free of charge", and **"Used to improve our products: Yes"** on the free tier |
| Gemini 3.5 Flash-Lite | $0.30 | $2.50 | $0.03 | "optimized for high-volume agentic tasks, translation"; free tier also exists (used to improve products) |
| Gemini 3.1 Flash-Lite | $0.25 (text) | $1.50 | $0.025 | same |
| Gemini 3.8 Flash | $0.75 through 2026-12-31, **$1.50 from 2027-01-01** | $3.75, then **$7.50** | $0.075, then $0.15 | price doubles on 2027-01-01 |
| Gemini Helium | $1.50 | $7.50 | $0.075 | free tier exists (used to improve products) |

Other published terms on the same page: Paid tier "content not used to improve our products"; **Batch API 50% cost reduction** (not usable for live chat); context caching on the paid tier (implicit; "95% read discount" on Gemini 4 models, and from 2027-01-12 cache writes on Gemini 4 models cost 1.25x the base input rate); grounding is not used by Helply.

**Finding 1 (data protection, needs Kevin).** `docs/TOOL_CONTRACT.md` section 12 item 2 asks to confirm the Gemini plan "does not train on API data". The page says the **free tier content is used to improve Google's products** and that **Gemma 4 has no paid tier**. If production runs Gemma 4 through this API key, customer text and tool evidence go to a free-tier service that may train on it. Moving to a paid model (any row above except Gemma) is how the page says content is *not* used. Not verified beyond the pricing page; the terms page is the authority.

### Language layer (Khaya AI)
Source: <https://www.khaya.ai/pricing> and <https://docs.khaya.ai/authentication> ("Plans & credits"), read 2026-12-19.

| Plan | Price | Credits per month | Requests per minute |
|---|---|---|---|
| Developer | Free | 50,000 | 10 |
| Basic | $14.95 / month | 500,000 | 60 |
| Standard (recommended for live apps) | $89.95 / month | 4,000,000 | 200 |
| Enterprise | $749.00 / month (listed) | custom | custom |

Metering: translation **1 credit per character**; text-to-speech 1 credit per character; speech recognition **5 credits per second** of audio (estimated from upload size). One shared credit wallet per account. Effective price per credit when the plan is fully used: Basic $0.0000299, Standard $0.0000225.

**Finding 2.** The repo's default base URL is `https://translation-api.ghananlp.org` (`.env.example`); Khaya's docs now have a page "Migrating from legacy API" and the API host in their docs is `https://api.khaya.ai`. `npm run check:khaya` should be run with Kevin's key before relying on the old host. Not tested here.

## 2. Not researched (so not in the totals)
Hosting (Render, Neon), the payment provider's fees (Paystack), WhatsApp or other channel fees for ChatFlow, email, support and staff time. Add them as fixed costs `F` in section 5.

## 3. Tokens per message and per diagnosis (estimates)
Method: ran all 17 testable eval cases plus the safety cases through the real planner code and the real executor with a scripted model (`test/eval/planner-answerer.test.js` path), recorded the characters of every prompt (system plus user) and reply, and divided by 4 characters per token (rule of thumb for English; **estimate**, not the tokenizer's count). The tool list shown to the model is Texify's five tools; more tools means a longer plan prompt.

| Step | Prompt, tokens in (estimate) | Reply, tokens out (estimate) | Calls per diagnosis |
|---|---|---|---|
| understand (translate to English, intent) | ~250 | ~50 | 1 |
| plan (tools list + results so far) | ~1,125 (grows each round) | ~15 | 1.6 measured with the scripted model; a real model usually adds a final "done" round: **2 to 3** |
| answer (claims with citations) | ~775 | ~105 | 0.7 (not run when the case is a handoff or nothing matched) |
| **One diagnosis, total** | **~2,660** | **~150** | 3.4 model calls |
| Ordinary question (understand + knowledge-base answer) | ~950 (knowledge answer part is **estimated**, not run) | ~150 | 2 |
| Translation (Khaya, local-language message) | n/a | n/a | message ~120 characters in, reply ~250 out, back-translation check ~250 = **~620 credits** (estimate; the round-trip check can be turned off, which saves ~250) |

Not measured at all: **thinking tokens** (billed as output). Gemma and the default `GEMMA_THINKING_LEVEL=minimal` keep them small; a Flash-Lite model may think more. Sensitivity row below assumes +1,700 output tokens per diagnosis (500 per call), **a guess**.
Latency is also unmeasured: the harness records `latency_ms` per run in live mode.

### Cost per message and per diagnosis, model only (today's published prices)

| Model | Per diagnosis | At 2x tokens (safety margin) | With +1,700 thinking tokens | Per ordinary message | Per conversation (3 ordinary + 1 diagnosis) | Per conversation at 2x |
|---|---|---|---|---|---|---|
| Gemini 3.1 Flash-Lite | $0.00088 | $0.00177 | $0.00343 | $0.00046 | $0.00226 | $0.00452 |
| Gemini 3.5 Flash-Lite | $0.00116 | $0.00233 | $0.00541 | $0.00065 | $0.00312 | $0.00625 |
| Gemini 3.8 Flash (to 2026-12-31) | $0.00254 | $0.00509 | $0.00892 | $0.00127 | $0.00634 | $0.01268 |
| Gemini 3.8 Flash or Helium (from 2027-01-01) | $0.00509 | $0.01018 | $0.01784 | $0.00253 | $0.01268 | $0.02537 |
| Gemma 4 (free tier) | $0 | $0 | $0 | $0 | $0 | $0 (see finding 1) |

Reading: against the guessed D8 limit of 1 US cent per diagnosis, the Flash-Lite models pass even at 2x; Flash and Helium pass at 1x and fail at 2x. **The model is not the main cost.** Khaya is:

| Khaya cost (estimate) | Basic rate | Standard rate |
|---|---|---|
| Per local-language message (620 credits) | $0.0185 | $0.0139 |
| Per local-language conversation (4 messages, 2,480 credits) | $0.0742 | $0.0558 |

A local-language diagnosis therefore costs about $0.015 all in (model $0.001 plus translation $0.014), above a 1 cent D8 guess if D8 is meant to include translation. These credit costs only hold if the plan's credits are used; an under-used plan costs more per message.

## 4. Assumptions (every one is a guess, change them)
1. A conversation is 4 customer messages: 3 ordinary and 1 diagnosis.
2. 40% of conversations are in a Ghanaian language and use Khaya for all 4 messages; 60% are English and use none.
3. Model: Gemini 3.5 Flash-Lite (cheapest paid model that is not a preview in this table with a documented cache price). Prompt caching of the fixed tool list is **not** counted; it would lower input cost (cached input is $0.03/M on this model).
4. Khaya is billed at the Standard plan's effective rate (one pooled account serving all customers). A small deployment on Basic pays 33% more per credit; one on the free plan covers about 80 local messages a month.
5. Blended variable cost per conversation: model $0.0031 plus Khaya 992 credits x $0.0000225 = $0.0223, **about $0.0254** (about $0.0286 with the model at 2x). At Basic rates $0.033.
6. USD throughout. Ghana cedi prices, exchange-rate risk and VAT are not modelled.

## 5. Proposed price points to test (illustrations, not decisions)

### Helply
Two shapes. Per-conversation is easiest to explain; tiers give predictable revenue.

| Shape | Price | Variable cost per conversation | Margin per conversation |
|---|---|---|---|
| Pay per conversation | $0.10 | $0.0254 (1x) / $0.0286 (2x model) | 75% / 71% |
| Starter | $29 / month, 300 conversations included, then $0.08 each | same | see table |
| Growth | $99 / month, 1,500 conversations included, then $0.08 each | same | see table |

Margin at low, expected and heavy use of one workspace (cost = conversations x $0.0254; the 2x column uses $0.0286):

| Use (conversations / month) | Plan | Revenue | Cost 1x | Gross margin 1x | Cost 2x model | Gross margin 2x | Pay-per-conversation margin |
|---|---|---|---|---|---|---|---|
| Low: 100 | Starter | $29.00 | $2.54 | 91% | $2.86 | 90% | 75% |
| Expected: 600 | Growth | $99.00 | $15.26 | 85% | $17.13 | 83% | 75% |
| Heavy: 3,000 | Growth + 1,500 overage | $219.00 | $76.30 | 65% | $85.67 | 61% | 75% |

(Low, expected and heavy volumes are **guesses**; no real usage data exists yet.)

Break-even volumes:
- A plan stops being profitable only when its price equals cost: Starter at about 1,140 conversations, Growth at about 3,890 conversations, if nothing is charged for overage. With overage at $0.08 against a $0.0254 cost, every extra conversation still earns $0.0546.
- Fixed costs `F` (hosting, database, payment fees, support: **not researched**). Pay-per-conversation at $0.10 earns $0.0746 per conversation, so the break-even is `F / 0.0746` conversations a month. With a **placeholder** `F = $150`, about 2,010 conversations a month across all customers.
- Khaya's plan is a step cost: Basic at 500,000 credits covers about 500 average conversations a month; Standard at 4,000,000 covers about 4,000; beyond that Enterprise at $749 or a second account.

### ChatFlow (same model path, channel product)
ChatFlow reuses this model and translation path, so its variable cost per message is the same as above ($0.0254 per 4-message conversation, blended). What is **not** known: ChatFlow's own channel costs (for example WhatsApp message fees) were not researched, so they are not in any margin. A per-seat structure fits an inbox product: a seat price must cover the conversations that seat handles, so with the blended cost above a seat handling 400 conversations a month costs about $10.2 in model and translation. A seat price of $25 to $39 would then leave 60% to 74% before channel fees. **These are illustrations to test, and the seat volume of 400 is an assumption.**

## 6. Risks and what would change the numbers
- **Khaya dominates cost.** Turning off the back-translation check, translating only the final reply, or buying Standard before volume exists each change the unit cost materially.
- **Thinking tokens** could double the model cost on a Flash-Lite model; measure them.
- **Price changes already published:** Gemini 3.8 Flash doubles on 2027-01-01; Gemini 4 cache writes cost 1.25x from 2027-01-12.
- **Gemma 4 is free but has no paid tier and trains on content** (finding 1): choose a paid model before real customers, or accept the free-tier terms knowingly.
- A 1 cent D8 limit per diagnosis is met by the model alone but not by model plus translation in a local language.

## How to replace the estimates
After a live run: `HELPLY_EVAL_LIVE=1 GEMMA_API_KEY=... node test/eval/cli.js --mode live --gateway real --answerer ./answerers/planner.js --variants --write`. Each run in `test/eval/results/live-latest.json` has `tokens` (`input`, `output`, `thought`, `llm_calls`) and `latency_ms`. Average them per case, multiply by the prices in section 1, and update section 3's tables. In production the same counts are in each AI reply's trace (`understand.tokens`, `tools.tokens`).
