# What Helply knows, and how to fill the gaps

Written 2026-12-12 for a planner to review. Everything under "Today" was read from the code (`src/agent/supportAgent.js`, `src/store/repo.js`, `src/knowledge-crawler.js`, `migrations/`) and from two real test chats on the live API; it is not a promise about unbuilt features. Items marked **(unverified)** were not checked.

Rules any idea must respect (CLAUDE.md): verified identity only, retrieval not agency, scope enforced twice, redact before the model, read-only log access, cited or rejected, fail closed, workspace isolation.

## 1. Today

### 1.1 Saved knowledge (per workspace)

| Source | How it gets in | Weight when answering | Notes |
|---|---|---|---|
| FAQs | Dashboard: add one, edit, or CSV import (`/v1/faqs`, `/v1/faqs/import`) | 1.5, highest | Company-approved answers; the AI quotes them. Onboarding wants at least 5 (or a document) before "go live". |
| Knowledge documents | Paste text or upload a file (`/v1/knowledge`, `/v1/knowledge/upload`), reindex on demand | 1.0 | Split into chunks. Upload size and type limits **(unverified)**. |
| Website pages | Give a URL (`/v1/knowledge/sites`), reindex on demand | 1.0 (stored as documents) | Same host only, 2 links deep, at most 30 pages of 512 KB, 30 s in total, obeys `robots.txt`. Visible text only, scrubbed. Re-reading is manual. |
| Business details | Dashboard form (`/v1/business-profile`) | 1.2, only when the question matches | Name, about, hours and timezone, contact email and phone, website, languages, tone, where handovers go. |
| Playbooks | Written by hand, or suggested from tickets (`/v1/playbooks`) | Used only on log evidence | Match an exact error code (and optionally a path pattern) and shape the explanation; can force a handoff. |
| Handoff rules | Dashboard (`/v1/handoff-rules`) | Runs before any lookup | Keywords, "always hand over account issues", a minimum confidence. They can only hand over more, never less. |
| Knowledge gaps | Collected automatically when a question isn't answered (`/v1/knowledge-gaps`) | Not an answer source | A worklist: resolve it into an FAQ, or dismiss it. |

**How the AI finds a saved answer:** the customer's message is translated to English first, so one English knowledge base serves Twi, Ga, Ewe and Pidgin. It then scores every FAQ, document chunk and the business details by how many words they share with the question (a keyword match with a length penalty, no embeddings) and gives the top 3 to the model, which must answer only from them or say it cannot. The reply is translated back and round-trip checked.

### 1.2 Customer records

Helply keeps no customer profile. What exists:

| Record | Holds | Used for |
|---|---|---|
| Conversation | Verified customer id (or none), customer name, language, status, whether it was handed off, assignee | The inbox and routing |
| Messages | Every customer, AI and agent message, with English and original text, intent, and a trace (steps, evidence, root cause, ticket) | The transcript and the "Glass Box" |
| Tickets and notes | One per handoff or explained issue: title, customer id, evidence lines, root cause, status | The team's worklist |
| Issue state | Status of a recurring problem (open, investigating, fixed, won't fix) | Seeing repeats |
| Audit log | Log lookups, logins, key and channel changes | Accountability |

**What the AI knows about the customer in a chat:** only the verified id and name from the identity token, plus the last few messages of that conversation (12 loaded, 6 shown to the language-understanding step). It does not remember earlier conversations with the same customer, and it holds no plan, preferences, orders or device records.

**What it reads live about a customer:** application logs from LogPulse, filtered to that customer's `metadata.userId`, and re-checked on every returned row. That is the only customer-specific data source.

### 1.3 Where each question goes

| What the message looks like | Source used | If it comes up empty |
|---|---|---|
| Greeting or thanks | Fixed reply | none |
| "Talk to a person", or a handoff rule fires | Straight to a ticket and a person | none |
| Account issue (the model labels it so), identity verified | Logs only | Handoff: "I could not find anything in your recent activity", ticket, chat goes to the team |
| Account issue, not verified | Asks the customer to sign in | none |
| Anything else | Saved knowledge only | Handoff and a knowledge gap |

**Observed 2026-12-12** (two chats from the FYP site through ChatFlow): identity verified, the logs step ran and returned no lines (FYP's logs do not yet carry `metadata.userId`), so both chats ended as handoffs with tickets T-0001 and T-0002. The second question ("I am not seeing any device tester requests") is about missing data, not an error, so logs could never have explained it.

### 1.4 Limits worth knowing

- An account issue never consults the saved knowledge, even when the answer is a plain FAQ.
- Keyword matching misses synonyms and rewordings (it needs shared words).
- Knowledge never refreshes itself; websites and documents go stale until someone reindexes.
- No customer-level memory or data beyond logs.
- Only one log source per workspace, and it must carry `metadata.userId`.
- No coverage view: nobody can see what share of questions each source answered.

## 2. Ideas to fill the gaps

Ordered by value for effort. "Rules" says which project rules it touches.

| # | Idea | Fills which gap | Effort | Rules / risks |
|---|---|---|---|---|
| 1 | **Knowledge fallback for account issues.** If logs find nothing, search FAQs and documents before handing off; and say what was checked ("your activity in the last 24 hours"). | The empty-logs dead end seen above | S | None new; the answer must still cite a source |
| 2 | **Learn from your team.** Turn agents' replies (already mirrored from ChatFlow) into suggested FAQs, and show them next to the matching knowledge gap for one-click approval. | Gaps stay open because nobody writes the FAQ | M | Redact before storing; a person approves, never auto-publish |
| 3 | **Customer record lookup (read-only).** A second source type next to logs: an endpoint on the customer's own backend that Helply calls with the verified id (for example "device tester requests for this user"). Helply gets back a small, typed, redacted summary it can cite. | Questions about missing data, orders, requests, plans | L | Core rules: identity from the token only, scope enforced in the query and on every row, redaction, read-only key, fail closed. Needs a contract the customer implements and a connector UI. |
| 4 | **Scheduled website refresh.** Re-scan on a timer (daily or weekly), show "last read" and flag pages that changed or disappeared; add sitemap support and a higher page limit as a setting. | Stale and thin website knowledge | M | Same crawler limits and `robots.txt` rules |
| 5 | **Better retrieval.** Start with synonyms, stemming and a per-workspace glossary (product names and terms in Twi and Pidgin); consider embeddings later. | Rewordings are missed | M | Keep cited-or-rejected; evaluate on real chats first |
| 6 | **More document sources.** Import from Notion, Google Drive, Markdown repos, help-centre exports, or an OpenAPI file (turn endpoints and error codes into explainable playbooks). | Companies keep knowledge in many places | M each | Read-only connectors, one file per integration |
| 7 | **Release notes and status feed.** An incident or known-issues source that outranks documents while an incident is open ("we are aware of a payments delay"). | Outages look like individual faults | M | Needs an owner to keep it current |
| 8 | **Customer notes and cross-chat memory.** For verified customers: a short, editable record (plan, last issue and its outcome, language preference) that the AI may use and a person can see and delete. | Every chat starts from zero | M | Retention and deletion rules, consent, redaction, tenant isolation tests |
| 9 | **Coverage report.** Per week: share of questions answered by FAQ, document, website, logs, or handed off; top unanswered topics; stale sources. | Nobody can tell where to invest | S | None |
| 10 | **Better handoff context.** When Helply hands a chat to ChatFlow, include a short summary and what it already checked, so the agent does not start cold. | Agents re-ask the same questions | S | Redact before sending |

Suggested order for a planner: 1, 9, 2, then 3 (the biggest product step, it needs a customer-facing contract), then 4 and 5.

## 3. Questions for the planner

1. Which customer records matter first for the pilot site (FYP): device testers, accounts, anything else? That decides the shape of idea 3.
2. Should Helply be allowed to read the customer's own data at all beyond logs, and who approves each data source?
3. How long may customer notes and conversation history be kept, and who can delete them (idea 8)?
4. Is keyword matching good enough once the FAQ list grows past a few dozen entries, or do we measure first (idea 5)?
5. Who owns keeping knowledge current: the customer's team, or should Helply nag them (ideas 4, 7, 9)?
