# Pricing study: what the AI costs, and what Helply and ChatFlow could charge

Status: **working study, not a decision.** Kevin sets prices and the D8 cost and latency limits. Written 2026-12-19 alongside the tool planner (`docs/PLANNER_BRIEF.md`).
Everything marked **(estimate)** was not measured. Diagnosis token counts are **measured** (live eval, 2026-12-26, `gemini-3.5-flash-lite`); ordinary-message tokens and all Khaya figures are still estimates. Prices for the Gemini rows were re-read on 2026-12-26 and are the ones in `src/llm/prices.js`.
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

## 3. Tokens per diagnosis (measured) and per message
Source: Kevin's third live run of the planner, 2026-12-26, commit `ead77a4`, `gemini-3.5-flash-lite` through the real executor on the fictional eval accounts: 110 runs (24 cases, English, Pidgin and Twi). Counts are the API's `usageMetadata`: the `understand` call plus the planner's calls, without the translation back to the customer's language. The tool list is Texify's five tools; more tools means a longer plan prompt. Costs are those counts at the section 1 prices.

| Per diagnosis | Mean | Median | p95 | Max |
|---|---|---|---|---|
| Tokens in | 1,571 | 2,056 | 2,838 | 2,893 |
| Tokens out | 253 | 296 | 417 | 472 |
| Thinking tokens | 0 | 0 | 0 | 0 |
| Model calls | 2.3 | 3 | 3 | 3 |
| Cost, 3.5 Flash-Lite (USD) | 0.00110 | 0.00137 | **0.00187** | 0.00203 |
| Latency (ms) | 1,640 | 2,009 | 2,517 | 3,032 |

The mean includes runs that end before any lookup (hand-offs, sign-in). The 81 runs with a lookup average **2,044 in, 307 out, 2.75 calls, $0.00138**, and that is the figure used below. p95 cost is under a fifth of the guessed 1 cent D8 limit.

| Other, **(estimate)** | Tokens in | Tokens out | Note |
|---|---|---|---|
| Ordinary question (understand + knowledge-base answer) | ~950 | ~150 | 2 model calls; the knowledge answer was not run |
| Translation (Khaya, local-language message) | n/a | n/a | message ~120 characters in, reply ~250 out, back-translation check ~250 = **~620 credits**; turning the round-trip check off saves ~250 |

### Cost per message and per diagnosis, model only
Other models' rows reuse Flash-Lite's token counts; their real counts (thinking tokens above all) would differ.

| Model | Per diagnosis | At 2x tokens (safety margin) | Per ordinary message | Per conversation (3 ordinary + 1 diagnosis) | Per conversation at 2x |
|---|---|---|---|---|---|
| Gemini 3.1 Flash-Lite | $0.00097 | $0.00194 | $0.00046 | $0.00235 | $0.00470 |
| Gemini 3.5 Flash-Lite (**measured tokens**) | $0.00138 | $0.00276 | $0.00066 | $0.00336 | $0.00672 |
| Gemini 3.8 Flash (to 2026-12-31) | $0.00268 | $0.00537 | $0.00128 | $0.00652 | $0.01303 |
| Gemini 3.8 Flash (from 2027-01-01) or Helium | $0.00537 | $0.01074 | $0.00255 | $0.01302 | $0.02604 |
| Gemma 4 (free tier) | $0 | $0 | $0 | $0 | $0 (see finding 1) |

Reading: the Flash-Lite models are well inside 1 US cent per diagnosis, even at 2x; Flash and Helium pass at 1x and Flash from 2027 or Helium fails at 2x. **The model is not the main cost.** Khaya is:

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
5. Blended variable cost per conversation: model $0.0034 plus Khaya 992 credits x $0.0000225 = $0.0223, **about $0.0257** (about $0.0290 with the model at 2x). At Basic rates $0.033.
6. USD throughout. Ghana cedi prices, exchange-rate risk and VAT are not modelled.

## 5. Proposed price points to test (illustrations, not decisions)

### Helply
Two shapes. Per-conversation is easiest to explain; tiers give predictable revenue.

| Shape | Price | Variable cost per conversation | Margin per conversation |
|---|---|---|---|
| Pay per conversation | $0.10 | $0.0257 (1x) / $0.0290 (2x model) | 74% / 71% |
| Starter | $29 / month, 300 conversations included, then $0.08 each | same | see table |
| Growth | $99 / month, 1,500 conversations included, then $0.08 each | same | see table |

Margin at low, expected and heavy use of one workspace (cost = conversations x $0.0257; the 2x column uses $0.0290):

| Use (conversations / month) | Plan | Revenue | Cost 1x | Gross margin 1x | Cost 2x model | Gross margin 2x | Pay-per-conversation margin |
|---|---|---|---|---|---|---|---|
| Low: 100 | Starter | $29.00 | $2.57 | 91% | $2.90 | 90% | 74% |
| Expected: 600 | Growth | $99.00 | $15.42 | 84% | $17.40 | 82% | 74% |
| Heavy: 3,000 | Growth + 1,500 overage | $219.00 | $77.10 | 65% | $87.00 | 60% | 74% |

(Low, expected and heavy volumes are **guesses**; no real usage data exists yet.)

Break-even volumes:
- A plan stops being profitable only when its price equals cost: Starter at about 1,130 conversations, Growth at about 3,850 conversations, if nothing is charged for overage. With overage at $0.08 against a $0.0257 cost, every extra conversation still earns $0.0543.
- Fixed costs `F` (hosting, database, payment fees, support: **not researched**). Pay-per-conversation at $0.10 earns $0.0743 per conversation, so the break-even is `F / 0.0743` conversations a month. With a **placeholder** `F = $150`, about 2,020 conversations a month across all customers.
- Khaya's plan is a step cost: Basic at 500,000 credits covers about 500 average conversations a month; Standard at 4,000,000 covers about 4,000; beyond that Enterprise at $749 or a second account.

### ChatFlow (same model path, channel product)
ChatFlow reuses this model and translation path, so its variable cost per message is the same as above ($0.0257 per 4-message conversation, blended). What is **not** known: ChatFlow's own channel costs (for example WhatsApp message fees) were not researched, so they are not in any margin. A per-seat structure fits an inbox product: a seat price must cover the conversations that seat handles, so with the blended cost above a seat handling 400 conversations a month costs about $10.3 in model and translation. A seat price of $25 to $39 would then leave 59% to 74% before channel fees. **These are illustrations to test, and the seat volume of 400 is an assumption.**

## 6. Risks and what would change the numbers
- **Khaya dominates cost.** Turning off the back-translation check, translating only the final reply, or buying Standard before volume exists each change the unit cost materially.
- **Thinking tokens** measured 0 on Flash-Lite with `GEMMA_THINKING_LEVEL=minimal`; another level or model could change that.
- **Price changes already published:** Gemini 3.8 Flash doubles on 2027-01-01; Gemini 4 cache writes cost 1.25x from 2027-01-12.
- **Gemma 4 is free but has no paid tier and trains on content** (finding 1): choose a paid model before real customers, or accept the free-tier terms knowingly.
- A 1 cent D8 limit per diagnosis is met by the model alone but not by model plus translation in a local language.

## How to measure again
```bash
HELPLY_EVAL_LIVE=1 GEMMA_MODEL=gemini-3.5-flash-lite node --experimental-sqlite test/eval/cli.js --mode live --gateway real --answerer ./answerers/planner.js --variants --write
```
`GEMMA_API_KEY` must be in the environment. The pass bar prints p95 cost against `HELPLY_EVAL_MAX_COST_USD` (default 0.01), and each run in `test/eval/results/real-executor-live-latest.json` has `tokens`, `cost_usd` and `latency_ms`. In production each tool diagnosis records `tokens` and `costUsd` in the `tool_diagnosis` audit detail, and `costUsd` in the reply's `tools` trace step.
