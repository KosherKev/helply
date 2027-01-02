"use strict";
/**
 * ChatFlow content sync: a connected channel pushes the text of its indexed pages and owner files into its workspace
 * (docs/API_CONTRACT.md "ChatFlow content sync"). The workspace and channel come from the relay key only; no request field
 * names either, and everything here reads and writes that one channel's synced sources.
 */
const { HttpError } = require("../errors");
const { createLimiter } = require("../auth/auth");
const { scrubDocument } = require("../logs/redact");

/** Per channel. */
const LIMITS = Object.freeze({
  page: Object.freeze({ sources: 50, charactersPerSource: 20_000, charactersTotal: 600_000 }),
  document: Object.freeze({ sources: 20, charactersPerSource: 100_000, charactersTotal: 400_000 }),
});
const PREFIX = { page: "pg_", document: "src_" };
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BODY_BYTES = 400 * 1024;
const MAX_KEEP = 1000;
const MAX_URL = 2048;

const invalid = (message) => new HttpError(400, "invalid_request", message);
const isKind = (k) => typeof k === "string" && Object.hasOwn(LIMITS, k);
const needKind = (k) => {
  if (!isKind(k)) throw invalid('kind must be "page" or "document"');
  return k;
};
const needId = (id, kind) => {
  if (typeof id !== "string" || !ID.test(id)) throw invalid("A source id is 1 to 128 characters of A-Z a-z 0-9 _ -");
  if (!(kind ? [PREFIX[kind]] : Object.values(PREFIX)).some((p) => id.startsWith(p))) throw invalid(`A ${kind || "source"} id starts with ${kind ? PREFIX[kind] : "pg_ or src_"}`);
  return id;
};
/** Cuts to `max` without leaving half of a surrogate pair. */
const cut = (s, max) => (s.length <= max ? s : s.slice(0, max).replace(/[\uD800-\uDBFF]$/, ""));

const parseSource = (id, body) => {
  const b = body || {};
  const kind = needKind(b.kind === undefined ? "page" : b.kind);
  needId(id, kind);
  const title = typeof b.title === "string" ? cut(scrubDocument(b.title.toWellFormed()).replace(/\s+/g, " ").trim(), 120) : "";
  if (!title) throw invalid("title is required");
  if (typeof b.text !== "string" || b.text.trim().length < 20) throw invalid("text needs at least 20 characters");
  let url = null;
  if (kind === "page") {
    url = typeof b.url === "string" && b.url.length <= MAX_URL ? b.url.toWellFormed().replace(/\u0000/g, "").trim() : "";
    let protocol = null;
    try { protocol = new URL(url).protocol; } catch { /* refused below */ }
    if (protocol !== "http:" && protocol !== "https:") throw invalid("A page needs an http or https url");
  }
  const masked = scrubDocument(b.text.toWellFormed()).trim();
  const text = cut(masked, LIMITS[kind].charactersPerSource);
  return { externalSourceId: id, kind, title, url, text, truncated: text.length < masked.length };
};

module.exports = (ctx, relayAuth) => {
  const { config, repo, route, ah } = ctx;
  const limiter = createLimiter({ max: config.rate.relayKnowledgePerChannelPerMin, keyFn: (req) => (req.relay ? `relay-kb:${req.relay.channelId}` : null) });
  const guards = [relayAuth, limiter];

  // Relay routes do not pass through auth.guard, so the read-only demo workspace is refused here.
  const demoLocked = (req) => config.demoReadOnly && req.relay.workspaceId === ctx.defaultWorkspaceId;
  const refuseDemo = (req) => {
    if (demoLocked(req)) throw new HttpError(403, "demo_read_only", "This is a shared demo, so this cannot be changed here. Create your own workspace to try it.");
  };
  const needSync = () => {
    if (!config.relayKnowledgeSync) throw new HttpError(404, "sync_unavailable", "Content sync is not switched on for this Helply server");
  };
  const touch = (req) => repo.touchChannel(req.relay.workspaceId, req.relay.channelId);

  route("put", "/v1/relay/knowledge/sources/:externalSourceId", ...guards, ah(async (req, res) => {
    refuseDemo(req);
    needSync();
    if (req.rawBodyBytes > MAX_BODY_BYTES) throw new HttpError(413, "source_too_large", "The request is over 400 KB: cut the text and send it again");
    const source = parseSource(req.params.externalSourceId, req.body);
    await touch(req);
    const r = await repo.putSyncedSource(req.relay.workspaceId, req.relay.channelId, source, LIMITS[source.kind]);
    if (r.error === "channel_gone") throw new HttpError(401, "invalid_relay_key", "Invalid relay key");
    if (r.error === "source_limit") throw new HttpError(409, "source_limit", `This channel already has ${LIMITS[source.kind].sources} ${source.kind} sources`);
    if (r.error === "storage_limit") throw new HttpError(409, "storage_limit", `This would pass ${LIMITS[source.kind].charactersTotal} characters of ${source.kind} text for this channel`);
    res.json({ externalSourceId: source.externalSourceId, kind: source.kind, status: r.status, characters: source.text.length, truncated: source.truncated, chunks: r.chunks, updatedAt: r.updatedAt });
  }));

  route("get", "/v1/relay/knowledge/sources", ...guards, ah(async (req, res) => {
    await touch(req);
    const sources = await repo.listSyncedSources(req.relay.workspaceId, req.relay.channelId);
    const used = {};
    for (const kind of Object.keys(LIMITS)) {
      const mine = sources.filter((s) => s.kind === kind);
      used[kind] = { sources: mine.length, characters: mine.reduce((n, s) => n + s.characters, 0) };
    }
    res.json({ sources, limits: LIMITS, used, writable: config.relayKnowledgeSync && !demoLocked(req) });
  }));

  route("delete", "/v1/relay/knowledge/sources/:externalSourceId", ...guards, ah(async (req, res) => {
    refuseDemo(req);
    const id = needId(req.params.externalSourceId);
    await touch(req);
    await repo.deleteSyncedSources(req.relay.workspaceId, req.relay.channelId, { sourceId: id });
    res.sendStatus(204);
  }));

  route("post", "/v1/relay/knowledge/sync-complete", ...guards, ah(async (req, res) => {
    refuseDemo(req);
    needSync();
    if (req.rawBodyBytes > MAX_BODY_BYTES) throw new HttpError(413, "source_too_large", "The request is over 400 KB");
    const b = req.body || {};
    const kind = needKind(b.kind);
    if (!Array.isArray(b.keep) || !b.keep.length) throw invalid("keep must list at least one id; to remove everything of a kind use DELETE");
    if (b.keep.length > MAX_KEEP) throw invalid(`keep takes at most ${MAX_KEEP} ids`);
    const keep = b.keep.map((id) => needId(id, kind));
    await touch(req);
    const { removed, kept } = await repo.deleteSyncedSources(req.relay.workspaceId, req.relay.channelId, { kind, keep });
    res.json({ kind, removed, kept });
  }));

  route("delete", "/v1/relay/knowledge/sources", ...guards, ah(async (req, res) => {
    refuseDemo(req);
    // Express treats ".../sources/" as this route: an empty id must not delete everything.
    if (req.path.endsWith("/")) throw invalid("A source id is missing");
    const kind = req.query.kind === undefined ? undefined : needKind(req.query.kind);
    await touch(req);
    const { removed } = await repo.deleteSyncedSources(req.relay.workspaceId, req.relay.channelId, { kind });
    res.json({ removed });
  }));
};

module.exports.LIMITS = LIMITS;
