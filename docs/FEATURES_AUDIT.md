# Helply feature audit

Date: 2026-12-10. Code audited: `74020b0`. Method: the Feature-Completeness Auditor (frame, inventory, lenses, archetype maps).

**How to read "Proof":** `run` = reproduced against the real app with the test fakes (no live model or log service). `code` = read in the source, not executed. Status is `open` unless the row says fixed.

## 1. Frame

Helply is customer support in Ghanaian languages that reads one verified customer's logs to explain a failure and hands developers a ticket with the evidence.

- Archetypes: AI-native app, multi-tenant B2B SaaS, support inbox.
- Must never go wrong: (a) one customer or workspace never sees another's data; (b) no secret or personal data leaks to a model, ticket or customer; (c) a customer's message is never lost; (d) a handed-over customer gets an answer; (e) explanations are never invented.
- Stage: hackathon submission becoming an MVP. Bar used: could a first real company run it.

## 2. What has been done

56 commits, all dated 2026-10-28.

| Stage | Built |
|---|---|
| v1.0 | Token identity, scoped and redacted log evidence, Gemma and Khaya adapters, support agent, API |
| v1.1 | SQLite, workspaces, accounts and roles, API keys, audit, webhooks, conversations, takeover, review queue, tickets, knowledge, analytics, OpenAPI contract, web dashboard and demo |
| v1.2 | ChatFlow relay API, onboarding checklist, business profile, FAQ, issues, playbooks, handoff rules, knowledge gaps, quality, public-key identity, customers, site crawler, password reset |
| Launch | Next.js 3D landing page, Vercel and Render deployment, `helplygh.online`, demo seeding |

Verified today: `npm test` 127/127; `npm audit --omit=dev` 0 vulnerabilities; `helplygh.online` and `api.helplygh.online/health` answer 200. The `userId` filter in central-logging-service is now committed (`f9af687`), which closes KL-9.

**The shape of the gap:** the backend went far ahead of everything a person can touch. The API has v1.2; the dashboard stopped at v1.1.

## 3. Findings

S0 blocker, S1 a real user gets stuck or loses trust, S2 should have, S3 polish.

### S0

| ID | Feature | Gap | Proof | Smallest fix |
|---|---|---|---|---|
| ~~F-01~~ | Human takeover (**fixed 2026-12-10 (demo chat and landing chat poll for team replies)**) | A team member's reply never reaches the customer. Neither `web/` nor `site/` calls `GET /v1/support/conversations/:id/messages`. Approved held replies are lost the same way | code | Poll that endpoint in the demo chat and the orb |
| F-02 | ChatFlow relay | Replies written or approved in the Helply dashboard have no route back to ChatFlow (Helply never calls ChatFlow, and no webhook or poll carries them) | code. **Helply side fixed 2026-12-10** (`GET /v1/relay/replies`); stays open until ChatFlow polls it | `reply.sent` webhook or a relay poll; or make the dashboard read-only for relayed chats |
| ~~F-03~~ | Sign-up to go-live | A new workspace starts paused. Going live needs a business profile and a test run, and the dashboard has no screen for either, nor an AI on/off switch. Self-serve sign-up cannot be completed in the UI | code | Onboarding page: business details, FAQ, test as customer, go live (**fixed 2026-12-11**, `c57f0bb`: Go live, Business details and FAQ screens) |
| ~~F-04~~ | Message handling (**fixed 2026-12-10**) | If the model fails while explaining logs, the API returns 500 and the customer's message is not stored: no ticket, no handoff | run | Save the message first; on any pipeline error, hand off |
| ~~F-05~~ | Redaction (**fixed 2026-12-10**) | The customer's own message goes to the model and into storage unredacted (a typed PIN did both). Breaks invariant 4 in `CLAUDE.md` | run | `scrubString` the message and history on entry; keep the Ghana phone and PIN patterns |
| ~~F-06~~ | Persistence | Per `PROGRESS.md`, the Render host has no persistent disk: real sign-ups and conversations vanish on restart | docs | Persistent disk, or Postgres behind `repo.js` |

### S1

| ID | Feature | Gap | Proof | Smallest fix |
|---|---|---|---|---|
| ~~F-07~~ | Conversation memory (**fixed 2026-12-10**) | The model gets the *oldest* 12 messages, not the latest. On turn 12 it saw questions 3 to 5 | run | Query newest N, then reverse |
| ~~F-08~~ | Transcript (**fixed 2026-12-10**) | Capped at 100 messages and never shows anything newer | run | Newest page plus cursor |
| ~~F-09~~ | Small talk (**fixed 2026-12-10**) | "hello" opens a `needs_human` ticket and counts as a knowledge gap | run | Answer greetings and thanks without handoff |
| ~~F-10~~ | Tickets (**fixed 2026-12-10**) | Every handed-off turn opens a new ticket: 12 from one chat | run | Reuse the conversation's open ticket |
| F-11 | Issues | Grouping hashes the model's own wording, so one bug can split into many issues | code | Fingerprint on error code and path |
| F-12 | Model or translation outage | A failed "understand" call is treated as an uncovered question. A failed translation sends English with no flag | code | Mark as degraded; flag for review |
| F-13 | Team alerts | Nobody is told about a handoff unless the dashboard is open or a webhook is set up. `notifyEmail` is saved and never used | code | Email on `needs_human` through the existing mailer |
| F-14 | Password reset | The email links to `/app/reset`, which has no page; there is no "forgot password" link | code | Two small screens |
| ~~F-15~~ | Public demo (**fixed 2026-12-11**) | The live site publishes the demo owner login and allows open sign-up, so anyone can edit that workspace | run (live config) | Read-only demo role; confirm `ALLOW_PRIVATE_LOG_SOURCES=false` on Render |
| ~~F-16~~ | Cost control (**fixed 2026-12-11**) | Limits are per minute only: no daily cap or usage count per workspace on model and speech calls | code | Per-workspace daily counter and cap |
| F-17 | Retention | The sweep removes messages but keeps every ticket, including the customer's words and log evidence | run | Apply retention to tickets and gaps |

### S2

| ID | Gap | Proof |
|---|---|---|
| F-18 | `outsideHours`, `brandColor` are saved and do nothing; `languages` is only echoed to ChatFlow and not enforced | code |
| F-19 | No `Idempotency-Key`: the chat's retry button can duplicate a message and a ticket | code |
| F-20 | Rate limits, live events and webhook retries live in memory: lost on restart, single process only | code |
| F-21 | Knowledge search is keyword overlap; paraphrases miss and become handoffs | code |
| F-22 | A taken-over conversation cannot be handed back to the AI from the dashboard | code |
| F-23 | Dashboard sign-in is lost on every page refresh (see confirm-intent) | code |
| F-24 | Erasing a customer leaves their questions in knowledge gaps and their channel links | code |
| F-25 | No CI, linter or frontend tests | code |
| F-26 | README still says in-memory and single-tenant | code |

## 4. Absent features

| Feature | Severity | Why |
|---|---|---|
| Dashboard screens for built APIs: onboarding, business profile, FAQ, channels, handoff rules, playbooks, issues, knowledge gaps, quality, customers, website indexing, public key | S0/S1 | The work exists and nobody can use it |
| Embeddable chat widget (`/widget.js`, `/v1/widget/session`) | S1 | Without it or the ChatFlow change, a company has to write its own chat UI |
| Log shipper snippet or SDK that sets `metadata.userId` with redaction | S1 | The hardest setup step is on the customer's side |
| Connectors for other log sources (Sentry, Loki, Datadog, CloudWatch) | S2 | Few companies run central-logging-service |
| Email verification, change password, session list, MFA | S2 | Normal B2B account surface |
| Workspace export and delete | S2 | Data protection |
| Billing, plans, usage metering | S2 | The README promises a paid hosted tier |
| WhatsApp channel (text first) | S2 | Where the target customers are |

## 5. Top 10, in order

1. **Close the human loop** (F-01, F-02).
2. **Never lose or leak a message** (F-04, F-05).
3. **Fix the conversation basics** (F-07 to F-10).
4. **Persistent storage** (F-06).
5. **Onboarding, business and FAQ screens** (F-03).
6. **Handoff email and password reset screens** (F-13, F-14).
7. **Lock down the public demo and cap spend** (F-15, F-16).
8. **A way in for real customers:** widget or ChatFlow wiring.
9. **Log shipper snippet**, then one more log source.
10. **Remaining dashboard screens**, with issue fingerprinting fixed first (F-11).

Items 1 to 3 are small backend and chat changes and the best first batch.

## 6. What this could become

Ideas, not commitments. Each builds on something already in the code.

- **Tell customers before they ask:** the issue grouping plus `notify-fixed` can become incident detection and follow-up.
- **WhatsApp voice notes in Twi:** the Khaya speech pipeline already works on audio in and out (speech-to-text still untested live).
- **Developer loop:** open GitHub issues from tickets and mark the issue fixed when the pull request merges (today it is copy and paste).
- **Agent copilot:** draft replies with cited evidence for human-led conversations.
- **Self-hosted model:** the adapter is one file, which suits banks and fintechs that cannot send logs out.

## 7. Confirm intent

- Session token in memory only (refresh signs out): deliberate. Still wanted for real users?
- WhatsApp calling: deferred. Still out?
- ChatFlow as the chat channel and human inbox: recommended in October, never confirmed. It decides how F-02 is fixed.
- Product name "Helply" collides with an existing support product; flagged for review before a public launch.

## 8. Fix log, 2026-12-10

| Finding | What changed |
|---|---|
| F-04 | `converse` saves the customer's message first; any pipeline failure hands over with a ticket and a `pipeline_error` audit event |
| F-05 | New `scrubText` (no length cap) plus plain-sentence PIN, OTP and password patterns; applied to the message, the history, stored text and the voice transcript. Trade-off: a phone number or email a customer types is also replaced, so agents do not see it in the transcript |
| F-07, F-08 | AI context is the newest 12 messages; transcripts return the newest 100 with `olderCursor`; the dashboard has "Load earlier messages" |
| F-09 | New `greeting` intent plus a plain-word check; no ticket, gap or hand-over. A conversation already waiting for a person now stays waiting after an AI turn (it used to flip back to `ai`) |
| F-10 | One open ticket per problem per conversation; follow-ups become ticket notes; a resolved ticket is never reopened |
| F-01 | Demo chat and landing chat poll every 5 s and show team replies labelled "Team member" |
| F-02 | `GET /v1/relay/replies`; ChatFlow must poll it (see `docs/CHATFLOW_INTEGRATION.md`) |
| F-03 | Added `/app/onboarding` (checklist, test as a customer, switch AI on/pause), `/app/business` (profile form) and `/app/business/faq` (add, edit, turn off, delete, CSV import). All use the existing APIs; no server change. Checked in a browser against `npm run dev:mock` |
| F-06 | Code side done 2026-12-11: `render.yaml` with a Disk, `HELPLY_DB_DURABLE` + `/health` `storage` field, boot warning, daily backup and `scripts/backup.js`. **Still open until someone attaches a Disk to the live Render service** (paid plan) and sets the two env vars |
