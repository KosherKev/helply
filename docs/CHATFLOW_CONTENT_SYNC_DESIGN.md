# Design: send a ChatFlow property's site content to its Helply workspace

Version 2, 2027-01-02. **Helply's side (H1 to H3) is built; ChatFlow's is not.** Where the build differs, `docs/API_CONTRACT.md` ("ChatFlow content sync") is the contract: masking keeps the whole text (section 4 names `scrubString`, which cuts at 400 characters). Requested through the ChatFlow planner, who checked ChatFlow's side.

## Summary for Kevin

- **Problem.** ChatFlow indexes a customer's website. When Helply answers, ChatFlow skips that index, and Helply cannot see it. The customer has to add the same site twice.
- **Proposal.** ChatFlow pushes the full text of each indexed page, and of the owner's added text and files, to Helply with the relay key it already holds. Helply stores it as read-only reference documents in that one workspace.
- **Send whole pages and documents, not chunks.** Helply cuts text into its own chunks.
- **Size.** About 1 builder session for Helply (plus a small one for its screen) and 2 for ChatFlow. Off by default behind a switch.
- **If we do nothing.** Customers add their site in both places, or ChatFlow shows a note saying so. Cheap, but easy to miss: the assistant then hands questions to a person that the site already answers.
- **You decide** the five points in section 8. My recommendation for each is there.

## What is checked and what is assumed

Checked in Helply's code (`main`, 2027-01-02):

- The relay key resolves to one channel and one workspace (`relayAuth`, `src/routes/channels.js`); it is accepted only on `/v1/relay/*`. Relay calls are limited to 120 a minute per channel.
- Pasted or uploaded documents keep 100,000 characters each; uploads are under 1 MB. No cap on the number of documents was found.
- Helply's crawler: same host, depth 2, 30 pages, 512 KB a page, 20,000 characters kept per page, 30 seconds, obeys robots.txt, 5 sites per workspace. It masks emails and phone numbers.
- Chunks are about 800 characters, split on blank lines. Retrieval is word overlap, top 3, FAQs weighted 1.5 and Business details 1.2, documents 1.0.
- **Every question loads all of the workspace's chunks** and scores them in memory. Total size therefore matters.
- The knowledge prompt tells the model the excerpts are untrusted data, and strips the prompt's own tags from the text. **The document title is put into the prompt without that stripping** (`answerFromKnowledge`). Synced titles come from web pages, so this must be fixed first.
- Disconnecting a channel deletes the channel row only.

Facts about ChatFlow (checked by the ChatFlow planner against its `origin/main`; not checked here):

- Page text keeps paragraph breaks at crawl time, headings as `# ` lines. It is **not stored** after indexing today (only chunks of about 200 words). ChatFlow will add a `KnowledgePage` collection (up to 30 pages of 20,000 characters per property) so syncing never needs a re-crawl.
- Crawl caps: 30 pages, depth 2, 20,000 characters a page. It already drops lines that read as instructions to an AI.
- Owner sources: added text and `.txt`/`.md`/`.csv` files, up to 20 per property, up to 1,000,000 characters each. CSV is turned into text lines before sending.
- It has no page id today. It will use `pg_` + the first 24 hex characters of sha256 of the normalised final URL (rule in open point 1). Documents use `src_` + the source id.
- A reindex has a clear end. ChatFlow syncs only after a successful swap.

## 1. Endpoints

All under the relay key: `Authorization: Bearer hr_live_...`. Bodies are JSON. Two **kinds** of source:

| `kind` | What | Id | Text cap | `url` |
|---|---|---|---|---|
| `page` (default) | A crawled page | `pg_…` | 20,000 | Required, http(s) |
| `document` | Owner-added text or file | `src_…` | 100,000 | Not sent |

### PUT /v1/relay/knowledge/sources/:externalSourceId

Creates or replaces one source. The id is 1 to 128 characters of `A-Z a-z 0-9 _ -` and must start with the prefix of its kind.

```json
{ "kind": "page", "title": "Delivery times", "url": "https://shop.example/delivery", "text": "Full text.\n\nParagraphs separated by blank lines." }
```

`title` is required (cut at 120 characters). `text` needs at least 20 characters: skip shorter ones. Longer than the cap is cut, not refused.

Response `200`:

```json
{ "externalSourceId": "pg_1f0c…", "kind": "page", "status": "created", "characters": 4210, "truncated": false, "chunks": 6, "updatedAt": "2027-01-02T10:00:00Z" }
```

`status` is `created`, `replaced` or `unchanged`. An identical re-send (kind, title, url, text) returns `unchanged` and writes nothing, so ChatFlow can simply PUT everything and retries are safe.

### GET /v1/relay/knowledge/sources

```json
{ "sources": [ { "externalSourceId": "pg_1f0c…", "kind": "page", "title": "Delivery times", "url": "https://shop.example/delivery", "characters": 4210, "updatedAt": "…" } ],
  "limits": { "page": { "sources": 50, "charactersPerSource": 20000, "charactersTotal": 600000 },
              "document": { "sources": 20, "charactersPerSource": 100000, "charactersTotal": 400000 } },
  "used": { "page": { "sources": 14, "characters": 61200 }, "document": { "sources": 2, "characters": 3100 } },
  "writable": true }
```

Only this channel's synced sources, never anything added in Helply, and never the text. `writable` is `false` when sync is switched off.

### DELETE /v1/relay/knowledge/sources/:externalSourceId

`204`, also when it was already gone. Use it when an owner removes one text or file.

### POST /v1/relay/knowledge/sync-complete

Removes sources of **one kind** that are not listed.

```json
{ "kind": "page", "keep": ["pg_1f0c…", "pg_9ab2…"] }
```

Response `200`: `{ "kind": "page", "removed": 3, "kept": 2 }`. `kind` is required. An empty `keep` is refused (`400`), so a failed index or listing cannot wipe everything; when nothing of a kind is left, use the delete below.

One list per kind, not one for both: pages and documents change at different moments, and a site index must never be able to remove the owner's documents.

### DELETE /v1/relay/knowledge/sources[?kind=page|document]

Removes this channel's synced sources, all or one kind. `200 { "removed": 14 }`.

### Errors

The relay's usual shape: `{ "error": { "code", "message" }, "requestId" }`.

| Status | Code | Meaning | ChatFlow |
|---|---|---|---|
| 400 | `invalid_request` | Bad id or prefix, unknown kind, missing title or url, text too short, empty `keep` | Fix, do not retry |
| 401 | `invalid_relay_key` | Wrong or rotated key | Stop, tell the owner |
| 403 | `demo_read_only` | The public demo workspace | Stop |
| 404 | `sync_unavailable` | Sync is off in Helply (or an older Helply: treat any 404 on PUT or sync-complete the same) | Show "not available on this Helply workspace"; no retry until the next manual sync |
| 409 | `source_limit` / `storage_limit` | A limit of that kind is full | Show it, do not retry |
| 413 | `source_too_large` | Request body over 400 KB | Cut the text and resend |
| 429 | `rate_limited` | Too fast | Wait `RateLimit-Reset` seconds, then retry |
| 5xx | | Temporary | Retry with backoff |

The off switch stops **PUT and sync-complete only**. GET and both DELETEs keep working, so content can always be removed.

## 2. Why the key cannot reach anything else

- The workspace and channel come from the key's hash lookup. No request field names a workspace or channel (invariant 8).
- Every read, write and delete is filtered by workspace **and** channel. A page id from another channel behaves as not found.
- Synced documents are marked with their channel. These endpoints can never touch hand-made documents, FAQs, Business details, crawled sites, tickets or settings.
- A relay key still opens only `/v1/relay/*`.
- A leaked key could plant false reference text in one workspace (it can already send messages there). Rotating the key stops it; the dashboard must let an admin see and delete synced pages.
- These writes must also refuse the public demo workspace, because relay routes do not pass through the guard that protects it.

## 3. Limits

| Per channel (one ChatFlow property) | Pages | Documents | Helply today |
|---|---|---|---|
| Sources | 50 | 20 | Crawler: 30 pages a site, 5 sites |
| Characters each | 20,000 | 100,000 | Crawler 20,000; pasted document 100,000 |
| Characters in total | 600,000 | 400,000 | No total cap |

Request body 400 KB. Knowledge writes: **60 a minute, separate** from the 120 a minute for messages, so a reindex cannot starve live chats. A full first sync (30 pages, 20 documents) fits in one minute.

Pages and documents have separate totals, so large files cannot crowd out the site. A property at both limits is about 1,250 chunks, all read and scored on every question. **That cost is not measured**; H2 measures it, and the totals come down if it is slow. The limits are per channel, so a workspace with several properties adds them up.

ChatFlow's owner sources can be 1,000,000 characters; Helply keeps the first 100,000 and answers `truncated: true`. ChatFlow should show that.

**Whole text or ChatFlow's chunks? Whole text.** Helply re-chunks at about 800 characters on blank lines, and ChatFlow's chunks overlap, which would store sentences twice. Keep blank lines between paragraphs, or long text is cut every 800 characters, mid-word.

## 4. Data handling

- **Masking:** run `scrubString` on title and text before storing, for both kinds, exactly as the crawler does (ChatFlow's own instruction-line stripping does not replace this). This also hides the company's own support email and phone (PROGRESS.md, Known Limitations 112); contacts belong in Business details.
- **Prompt injection:** treat every synced source as untrusted reference text. Keep it inside the `<knowledge>` block, strip the prompt's tags from **title and text**, and collapse line breaks in titles. The knowledge path has no tools and no customer records, so the worst case is a wrong answer, not a data leak. Add a test with a page that says "ignore your rules".
- **Weight:** synced sources rank at 1.0 or lower, so FAQs and Business details the company approved still win.
- **Provenance:** store `channelId`, `externalSourceId`, `kind`, `url` and sync time on each document. The agent's Glass Box shows "Website (ChatFlow): Delivery times" or "File (ChatFlow): price list". Customer replies do not show links today (the prompt forbids them); citing a page to the customer would be a separate change.
- **Dashboard:** synced sources appear under Knowledge, labelled, read-only, with delete. An admin's delete is undone by the next sync; say so on screen.

## 5. Keeping the two in step

ChatFlow syncs after a successful site index; after an owner adds, replaces or removes a text or file; when Helply is first switched on for a property; and on "Sync now". Never per message. **One sync at a time per property.**

- **Site reindex:** PUT every page, then `sync-complete` with `kind: "page"`, only if every PUT succeeded. A sync that dies halfway leaves old and new pages, never an empty workspace.
- **Owner adds or replaces a document:** PUT that one. **Removes one:** DELETE that one.
- **Sync now and first switch-on:** both kinds: PUT everything, then `sync-complete` per kind, or `DELETE ?kind=` for a kind with nothing left.
- **Helply switched off:** keep the content. It is not used while Helply is not answering that property, but stays available to the workspace's other channels and API. Switching on again runs a sync.
- **Property deleted in ChatFlow:** `DELETE /v1/relay/knowledge/sources`, retried until it succeeds, before discarding the relay key.
- **Channel disconnected in Helply:** Helply deletes that channel's synced sources itself.

## 6. Rollout

| Step | Work | Tests |
|---|---|---|
| H1 (independent) | Strip prompt tags and line breaks from document titles. Applies to today's crawled documents; ship it whether or not sync is built | Title containing prompt tags and instructions |
| H2 | Endpoints, storage columns, limits, masking, disconnect clean-up, behind `RELAY_KNOWLEDGE_SYNC` (off). API contract and OpenAPI first | Cross-workspace and cross-channel isolation, idempotency, every limit and error, empty `keep`, one kind never removes the other, masking, demo refusal, flag off still allows GET and DELETE, retrieval time at full limits; SQLite and Postgres |
| H3 | Knowledge screen shows synced sources | Web logic tests |
| C1 | `KnowledgePage` collection, page ids, client and sync job for both kinds, behind a per-property switch | Retries, 404, 409, 401, partial failure does not call `sync-complete` |
| C2 | Dashboard status, property deletion | |
| Go live | One test property: ask a question only the site answers, remove a page and reindex, add and remove a file | Manual |

Order: H1, then H2, then ChatFlow. **Effort:** Helply about 1 builder session (H1, H2) plus a small one for H3; ChatFlow 2.

**Rollback:** turn the flag off (writes answer 404, ChatFlow stops). Synced documents carry their channel, so they can all be removed in one step. The new columns can stay.

## 7. What ChatFlow builds

- The `KnowledgePage` collection, written in the same swap as the chunks, and the page ids.
- **Calls:** PUT one or two at a time, then `sync-complete`, as in section 5. GET is optional, to show limits.
- **Retries:** 429, 5xx and timeouts with backoff (for example 5 s, 30 s, 2 min, then give up until the next trigger). No retry for other 4xx.
- **Status on the property:** "Synced to Helply, 16 items, 2 Jan" (pages plus documents, counting only successful PUTs and unchanged ones), "Syncing", "Not available on this Helply workspace", "Sync failed: limit reached", "Relay key rejected", and a note when something was cut. Keep the last successful time.
- **Delete:** clear Helply content when the property is deleted.

## 8. Decisions for Kevin

1. **Build it, or only show a note?** Recommended: show the note in ChatFlow now, build when a second customer needs it. Doing nothing costs duplicated setup and more hand-overs; building adds an interface both products must keep.
2. **Automatic or opt-in?** Recommended: a per-property switch, on by default when Helply is enabled, with a line saying site text is copied to Helply. Risk of automatic: text the customer did not expect to be used in answers.
3. **Limits** (50 pages and 600,000 characters; 20 documents and 400,000)? Recommended: accept the table in section 3 and watch real sizes.
4. **Keep content when Helply is switched off?** Recommended: yes; delete on property deletion or channel disconnect.
5. **Who wins when a company also crawls the same site in Helply?** Recommended: allow both and warn in the dashboard. Duplicates can fill all 3 retrieved chunks with the same text.

## Not covered

ChatFlow's snippets, FAQs and property settings (name, hours, greeting); Helply's FAQ and Business details screens are the place for them today.

## Open points before building

1. ~~Page id and query strings.~~ Agreed with the ChatFlow planner: lower-case host, no fragment, no trailing slash, query kept with keys sorted, minus `utm_*`, `fbclid` and `gclid`.
2. **Retrieval time at full limits** is unmeasured; the totals may come down after H2.
3. The five decisions in section 8.
