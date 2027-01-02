"use strict";
/**
 * SQLite repository. EVERY method takes the workspace id as its first argument and puts it in the
 * WHERE clause of every query (tenant isolation, invariant 8). Cross-workspace lookups exist only for
 * credentials (session/api-key/invitation hash, workspace public key) and are named for what they are.
 */
const crypto = require("node:crypto");
const { newId } = require("../security/crypto");
const { scrubString } = require("../logs/redact");

const now = () => new Date().toISOString();
const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));
const parse = (s, d = null) => {
  if (s === null || s === undefined) return d;
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};
const like = (s) => `%${String(s).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
const clampLimit = (n, d = 25) => Math.min(100, Math.max(1, Number.parseInt(n, 10) || d));
const messageLimit = (n, d = 200) => Math.min(201, Math.max(1, Number.parseInt(n, 10) || d)); // one above 200 so a page can tell whether more exist

const tokenize = (s) => (String(s).toLowerCase().match(/[a-z0-9ɛɔ]+/g) || []).filter((w) => w.length > 2);

/** English words that say nothing about the subject. Retrieval ignores them in a question, unless it has no other words. */
const COMMON_WORDS = new Set("the and for are but not you your our their his her its was were been being has have had does did can could will would shall should may might must how what when where which who whom why this that these those there here them they she him with from into onto out about over than then some someone something any all one get got please just also very still general".split(" "));

const chunkText = (text, max = 800) => {
  const paras = String(text).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let cur = "";
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > max) {
      chunks.push(cur);
      cur = p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) chunks.push(cur);
  return chunks.flatMap((c) => (c.length > max * 1.5 ? c.match(new RegExp(`.{1,${max}}`, "gs")) : [c]));
};

/** Stable key for "the same root cause" across customers: lowercase, no digits/ids, first words. */
const fingerprint = (summary) => {
  if (!summary) return null;
  const norm = String(summary).toLowerCase().replace(/[0-9a-f]{8,}/g, "").replace(/[0-9]+/g, "").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 12).join(" ");
  return norm ? crypto.createHash("sha1").update(norm).digest("hex").slice(0, 10) : null;
};

const DEFAULT_SETTINGS = Object.freeze({
  languages: ["en", "tw", "gaa", "ee", "fat", "dag", "pcm"],
  escalationThreshold: 0.4,
  retentionDays: 30,
  holdFlaggedReplies: false,
  brandColor: "#0F7B4F",
  diagnosticTools: false, // true = account issues use the read-only tool planner (docs/TOOL_CONTRACT.md); off by default
  aiLive: true, // false = paused: every customer message goes to a person, no model or log work
});

/** How a synced source is cited in answers and in the Glass Box. */
const SYNCED_LABEL = { page: "Website (ChatFlow)", document: "File (ChatFlow)" };
const channelLocks = new Map(); // channel id -> tail of its content-sync queue (this process only)

const ticketLocks = new Map(); // workspace id -> tail of the createTicket queue (this process only)

const createRepo = (driver) => {
  const q = (sql) => ({ all: (...a) => driver.all(sql, a), get: (...a) => driver.get(sql, a), run: (...a) => driver.run(sql, a) });
  const jx = driver.jsonText; // dialect: text of one key inside a JSON text column
  const concat = driver.groupConcat;
  const need = (ws) => {
    if (!ws || typeof ws !== "string") throw new Error("workspace id is required");
    return ws;
  };

  // ── mappers ───────────────────────────────────────────────────────────
  const toWorkspace = (r) =>
    r && { id: r.id, name: r.name, slug: r.slug, publicKey: r.public_key, identitySecretEnc: r.identity_secret_enc, settings: { ...DEFAULT_SETTINGS, ...parse(r.settings_json, {}) }, createdAt: r.created_at };
  const toTicket = (r) =>
    r && {
      id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, status: r.status, priority: r.priority, assigneeId: r.assignee_id, conversationId: r.conversation_id,
      title: r.title, userId: r.user_id, language: r.language, customerMessage: r.customer_message, replyEnglish: r.reply_english,
      rootCause: parse(r.root_cause_json), evidence: parse(r.evidence_json, []),
    };
  const toConversation = (r) =>
    r && {
      id: r.id, customerId: r.customer_id, customerName: r.customer_name, language: r.language, status: r.status, handedOff: Boolean(r.handed_off),
      assigneeId: r.assignee_id, firstResponseMs: r.first_response_ms, createdAt: r.created_at, updatedAt: r.updated_at,
      ...(r.last_text !== undefined ? { lastMessage: r.last_text, messageCount: r.message_count } : {}),
    };
  const toMessage = (r) =>
    r && {
      id: r.id, conversationId: r.conversation_id, role: r.role, text: r.text, english: r.text_english, language: r.language, intent: r.intent,
      status: r.status, reviewRecommended: Boolean(r.review_recommended), meta: parse(r.meta_json, {}), authorId: r.author_id, createdAt: r.created_at,
    };

  // ── workspaces ────────────────────────────────────────────────────────
  const createWorkspace = async ({ id = newId("ws"), name, slug, identitySecretEnc = null, settings = {} }) => {
    (await q("INSERT INTO workspaces (id, name, slug, public_key, identity_secret_enc, settings_json, created_at) VALUES (?,?,?,?,?,?,?)").run(
      id, String(name).slice(0, 80), slug, `pk_${crypto.randomBytes(12).toString("base64url")}`, identitySecretEnc, JSON.stringify(settings), now()
    ));
    return toWorkspace((await q("SELECT * FROM workspaces WHERE id = ?").get(id)));
  };
  const getWorkspace = async (id) => toWorkspace((await q("SELECT * FROM workspaces WHERE id = ?").get(String(id))));
  const findWorkspaceByIdOrSlug = async (v) => toWorkspace((await q("SELECT * FROM workspaces WHERE id = ? OR slug = ?").get(String(v), String(v))));
  const getWorkspaceByPublicKey = async (k) => toWorkspace((await q("SELECT * FROM workspaces WHERE public_key = ?").get(String(k))));
  const listWorkspaceIds = async () => (await q("SELECT id FROM workspaces ORDER BY created_at, id").all()).map((r) => r.id);
  /** Demo bootstrap: rename the default workspace (not a tenant-scoped read; the id is always the caller's own). */
  const renameWorkspace = async (ws, name, slug) => { await q("UPDATE workspaces SET name = ?, slug = ? WHERE id = ?").run(name, slug, need(ws)); };
  const updateWorkspace = async (ws, { name, settings, identitySecretEnc }) => {
    const cur = (await getWorkspace(need(ws)));
    if (!cur) return null;
    (await q("UPDATE workspaces SET name = ?, settings_json = ?, identity_secret_enc = ? WHERE id = ?").run(
      name !== undefined ? String(name).slice(0, 80) : cur.name,
      JSON.stringify(settings !== undefined ? { ...cur.settings, ...settings } : cur.settings),
      identitySecretEnc !== undefined ? identitySecretEnc : cur.identitySecretEnc,
      ws
    ));
    return (await getWorkspace(ws));
  };

  // ── users, memberships, invitations ───────────────────────────────────
  const createUser = async ({ email, passwordHash, name = null }) => {
    const id = newId("usr");
    (await q("INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?,?,?,?,?)").run(id, email.toLowerCase(), passwordHash, name, now()));
    return { id, email: email.toLowerCase(), name };
  };
  const getUserByEmail = async (email) => (await q("SELECT * FROM users WHERE email = ?").get(String(email).toLowerCase())) || null;
  const getUser = async (id) => (await q("SELECT id, email, name, created_at FROM users WHERE id = ?").get(String(id))) || null;
  const addMembership = async (ws, userId, role) => (await q("INSERT INTO memberships (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)").run(need(ws), userId, role, now()));
  const getMembership = async (ws, userId) => (await q("SELECT * FROM memberships WHERE workspace_id = ? AND user_id = ?").get(need(ws), String(userId))) || null;
  const firstMembership = async (userId) => (await q("SELECT * FROM memberships WHERE user_id = ? ORDER BY created_at LIMIT 1").get(String(userId))) || null;
  const listMembers = async (ws) =>
    (await q("SELECT u.id, u.email, u.name, m.role, m.created_at AS \"createdAt\" FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY m.created_at").all(need(ws)));
  const updateRole = async (ws, userId, role) => (await q("UPDATE memberships SET role = ? WHERE workspace_id = ? AND user_id = ?").run(role, need(ws), userId)).changes > 0;
  const removeMember = async (ws, userId) => {
    (await q("DELETE FROM sessions WHERE workspace_id = ? AND user_id = ?").run(need(ws), userId));
    return (await q("DELETE FROM memberships WHERE workspace_id = ? AND user_id = ?").run(ws, userId)).changes > 0;
  };
  const countOwners = async (ws) => (await q("SELECT COUNT(*) AS n FROM memberships WHERE workspace_id = ? AND role = 'owner'").get(need(ws))).n;

  const createInvitation = async (ws, { email, role, tokenHash, expiresAt }) => {
    const id = newId("inv");
    (await q("INSERT INTO invitations (id, workspace_id, email, role, token_hash, expires_at, created_at) VALUES (?,?,?,?,?,?,?)").run(id, need(ws), email.toLowerCase(), role, tokenHash, expiresAt, now()));
    return { id, email: email.toLowerCase(), role, expiresAt };
  };
  const listInvitations = async (ws) =>
    (await q("SELECT id, email, role, expires_at AS \"expiresAt\", created_at AS \"createdAt\" FROM invitations WHERE workspace_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC").all(need(ws), now()));
  /** Credential lookup: the invitation token is the secret. */
  const getInvitationByTokenHash = async (h) => (await q("SELECT * FROM invitations WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?").get(h, now())) || null;
  const markInvitationAccepted = async (id) => (await q("UPDATE invitations SET accepted_at = ? WHERE id = ?").run(now(), id));

  // ── sessions & api keys (credential lookups by hash) ──────────────────
  const createSession = async ({ tokenHash, userId, ws, expiresAt }) => {
    (await q("INSERT INTO sessions (id, token_hash, user_id, workspace_id, expires_at, created_at) VALUES (?,?,?,?,?,?)").run(newId("ses"), tokenHash, userId, need(ws), expiresAt, now()));
  };
  const getSessionByHash = async (h) => (await q("SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?").get(h, now())) || null;
  const deleteSessionByHash = async (h) => (await q("DELETE FROM sessions WHERE token_hash = ?").run(h));

  const createApiKey = async (ws, { name, prefix, keyHash, scopes }) => {
    const id = newId("key");
    (await q("INSERT INTO api_keys (id, workspace_id, name, prefix, key_hash, scopes, created_at) VALUES (?,?,?,?,?,?,?)").run(id, need(ws), String(name).slice(0, 60), prefix, keyHash, scopes.join(","), now()));
    return { id, name, prefix, scopes };
  };
  const toKey = (r) => ({ id: r.id, name: r.name, prefix: r.prefix, scopes: r.scopes.split(",").filter(Boolean), createdAt: r.created_at, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at });
  const listApiKeys = async (ws) => (await q("SELECT * FROM api_keys WHERE workspace_id = ? ORDER BY created_at DESC").all(need(ws))).map(toKey);
  const getApiKeyByHash = async (h) => {
    const r = (await q("SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL").get(h));
    return r ? { ...toKey(r), workspaceId: r.workspace_id } : null;
  };
  const touchApiKey = async (id) => (await q("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(now(), id));
  const revokeApiKey = async (ws, id) => (await q("UPDATE api_keys SET revoked_at = ? WHERE workspace_id = ? AND id = ? AND revoked_at IS NULL").run(now(), need(ws), id)).changes > 0;

  // ── log source ────────────────────────────────────────────────────────
  const getLogSource = async (ws) => {
    const r = (await q("SELECT * FROM log_sources WHERE workspace_id = ?").get(need(ws)));
    return r && { baseUrl: r.base_url, apiKeyEnc: r.api_key_enc, service: r.service, userIdField: r.user_id_field, updatedAt: r.updated_at };
  };
  const putLogSource = async (ws, { baseUrl, apiKeyEnc, service, userIdField }) => {
    (await q(
      `INSERT INTO log_sources (workspace_id, base_url, api_key_enc, service, user_id_field, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(workspace_id) DO UPDATE SET base_url = excluded.base_url, api_key_enc = excluded.api_key_enc, service = excluded.service, user_id_field = excluded.user_id_field, updated_at = excluded.updated_at`
    ).run(need(ws), baseUrl, apiKeyEnc, service, userIdField || "metadata.userId", now()));
  };

  // ── conversations & messages ──────────────────────────────────────────
  const createConversation = async (ws, { customerId = null, customerName = null, language = "en", isTest = false }) => {
    const id = newId("c");
    const t = now();
    (await q("INSERT INTO conversations (id, workspace_id, customer_id, customer_name, language, status, is_test, created_at, updated_at) VALUES (?,?,?,?,?,'ai',?,?,?)").run(id, need(ws), customerId, customerName, language, isTest ? 1 : 0, t, t));
    return (await getConversation(ws, id));
  };
  const getConversation = async (ws, id) => toConversation((await q("SELECT * FROM conversations WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  /** Bind a verified customer to a conversation once (never overwrites an existing binding). */
  const bindConversationCustomer = async (ws, id, customerId, name = null) =>
    (await q("UPDATE conversations SET customer_id = ?, customer_name = COALESCE(customer_name, ?) WHERE workspace_id = ? AND id = ? AND customer_id IS NULL").run(customerId, name, need(ws), String(id))).changes > 0;
  const updateConversation = async (ws, id, patch) => {
    const cur = (await getConversation(ws, id));
    if (!cur) return null;
    const m = { ...cur, ...patch };
    (await q("UPDATE conversations SET status = ?, language = ?, handed_off = ?, assignee_id = ?, first_response_ms = ?, customer_name = ?, updated_at = ? WHERE workspace_id = ? AND id = ?").run(
      m.status, m.language, m.handedOff ? 1 : 0, m.assigneeId ?? null, m.firstResponseMs ?? null, m.customerName ?? null, now(), ws, id
    ));
    return (await getConversation(ws, id));
  };
  const listConversations = async (ws, { status, language, q: text, userId, from, to, limit, cursor } = {}) => {
    const where = ["c.workspace_id = ?", "c.is_test = 0"];
    const args = [need(ws)];
    if (status) { where.push("c.status = ?"); args.push(status); }
    if (language) { where.push("c.language = ?"); args.push(language); }
    if (userId) { where.push("c.customer_id = ?"); args.push(userId); }
    if (from) { where.push("c.created_at >= ?"); args.push(from); }
    if (to) { where.push("c.created_at <= ?"); args.push(to); }
    if (cursor) { where.push("c.seq < ?"); args.push(Number(cursor) || 0); }
    if (text) {
      where.push("(c.customer_id LIKE ? ESCAPE '\\' OR c.customer_name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.workspace_id = c.workspace_id AND m.conversation_id = c.id AND (m.text LIKE ? ESCAPE '\\' OR m.text_english LIKE ? ESCAPE '\\')))");
      args.push(like(text), like(text), like(text), like(text));
    }
    const lim = clampLimit(limit);
    const rows = (await q(
      `SELECT c.*, c.seq AS _seq,
        (SELECT COALESCE(m.text_english, m.text) FROM messages m WHERE m.workspace_id = c.workspace_id AND m.conversation_id = c.id ORDER BY m.seq DESC LIMIT 1) AS last_text,
        (SELECT COUNT(*) FROM messages m WHERE m.workspace_id = c.workspace_id AND m.conversation_id = c.id) AS message_count
       FROM conversations c WHERE ${where.join(" AND ")} ORDER BY c.seq DESC LIMIT ?`
    ).all(...args, lim + 1));
    const page = rows.slice(0, lim);
    return { data: page.map(toConversation), nextCursor: rows.length > lim ? String(page[page.length - 1]._seq) : null };
  };
  const addMessage = async (ws, conversationId, m) => {
    if (!(await getConversation(ws, conversationId))) throw new Error("conversation not found in workspace");
    const id = newId("m");
    (await q("INSERT INTO messages (id, workspace_id, conversation_id, role, text, text_english, language, intent, status, review_recommended, meta_json, author_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
      id, ws, conversationId, m.role, m.text, m.english ?? null, m.language ?? null, m.intent ?? null, m.status || "sent", m.reviewRecommended ? 1 : 0, json(m.meta), m.authorId ?? null, now()
    ));
    (await q("UPDATE conversations SET updated_at = ? WHERE workspace_id = ? AND id = ?").run(now(), ws, conversationId));
    return (await getMessage(ws, id));
  };
  const getMessage = async (ws, id) => toMessage((await q("SELECT * FROM messages WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  /**
   * Oldest-first by default. With `latest` it returns the NEWEST `limit` messages (still oldest-first), optionally those before
   * `beforeId`, for history windows and transcript pages. `afterId` pages forward from a known message.
   */
  const listMessages = async (ws, conversationId, { limit = 200, sentOnly = false, afterId = null, latest = false, beforeId = null } = {}) => {
    const sent = sentOnly ? "AND status = 'sent'" : "";
    if (latest || beforeId) {
      const before = beforeId ? (await q("SELECT seq FROM messages WHERE workspace_id = ? AND conversation_id = ? AND id = ?").get(need(ws), String(conversationId), String(beforeId)))?.seq : null;
      const rows = (await q(`SELECT * FROM messages WHERE workspace_id = ? AND conversation_id = ? AND seq < ? ${sent} ORDER BY seq DESC LIMIT ?`).all(need(ws), String(conversationId), before ?? Number.MAX_SAFE_INTEGER, messageLimit(limit)));
      return rows.reverse().map(toMessage);
    }
    const after = afterId ? (await q("SELECT seq FROM messages WHERE workspace_id = ? AND id = ?").get(need(ws), afterId))?.seq || 0 : 0;
    const rows = (await q(`SELECT * FROM messages WHERE workspace_id = ? AND conversation_id = ? AND seq > ? ${sent} ORDER BY seq ASC LIMIT ?`).all(need(ws), String(conversationId), after, messageLimit(limit)));
    return rows.map(toMessage);
  };
  /** A transcript page: the newest `limit` messages (before `beforeId` if given) and whether older ones exist. */
  const messagePage = async (ws, conversationId, { limit = 100, beforeId = null } = {}) => {
    const lim = Math.min(messageLimit(limit, 100), 200);
    const rows = (await listMessages(ws, conversationId, { limit: lim + 1, latest: true, beforeId }));
    const more = rows.length > lim;
    const messages = more ? rows.slice(1) : rows;
    return { messages, olderCursor: more ? messages[0].id : null };
  };
  const updateMessage = async (ws, id, { text, english, status, language, intent, meta }) => {
    const cur = (await getMessage(ws, id));
    if (!cur) return null;
    (await q("UPDATE messages SET text = ?, text_english = ?, status = ?, language = ?, intent = ?, meta_json = ? WHERE workspace_id = ? AND id = ?").run(
      text ?? cur.text, english === undefined ? cur.english : english, status ?? cur.status, language ?? cur.language, intent ?? cur.intent, meta === undefined ? json(cur.meta) : json(meta), need(ws), id
    ));
    return (await getMessage(ws, id));
  };
  const listPendingMessages = async (ws) =>
    (await q("SELECT * FROM messages WHERE workspace_id = ? AND status = 'pending_review' ORDER BY seq ASC").all(need(ws))).map(toMessage);

  // ── tickets ───────────────────────────────────────────────────────────
  const createTicket = async (ws, t) => {
    need(ws);
    const ts = now();
    const isTest = t.conversationId ? ((await q("SELECT is_test FROM conversations WHERE workspace_id = ? AND id = ?").get(ws, t.conversationId))?.is_test ?? 0) : 0;
    let id;
    // Ids are per-workspace counters (T-0001). Two requests can read the same max; the UNIQUE (workspace_id, id) constraint decides and the loser
    // retries (with a little jitter, so a burst spreads out). Within one process they also queue per workspace, which is the common case.
    const turn = (ticketLocks.get(ws) || Promise.resolve()).catch(() => {});
    let release;
    ticketLocks.set(ws, new Promise((r) => { release = r; }));
    await turn;
    try {
    for (let attempt = 0; ; attempt += 1) {
      const n = (await q("SELECT COALESCE(MAX(CAST(SUBSTR(id, 3) AS INTEGER)), 0) + 1 AS n FROM tickets WHERE workspace_id = ?").get(ws)).n;
      id = `T-${String(n).padStart(4, "0")}`;
      try {
        await q("INSERT INTO tickets (id, workspace_id, conversation_id, status, priority, assignee_id, title, user_id, language, customer_message, reply_english, root_cause_json, evidence_json, fingerprint, is_test, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
          id, ws, t.conversationId ?? null, t.status || "open", t.priority || "normal", t.assigneeId ?? null, String(t.title || "Customer issue").slice(0, 140), t.userId || null, t.language || "en",
          scrubString(t.customerMessage || ""), t.replyEnglish || "", json(t.rootCause), JSON.stringify(t.evidence || []), fingerprint(t.rootCause?.summary), isTest, ts, ts
        );
        break;
      } catch (err) {
        if (!driver.isUniqueViolation(err) || attempt >= 30) throw err;
        await new Promise((r) => setTimeout(r, Math.random() * 10 * (attempt + 1)));
      }
    }
    } finally {
      release();
      if (ticketLocks.get(ws) && ticketLocks.size > 1000) ticketLocks.clear();
    }
    return (await getTicket(ws, id));
  };
  /** Stable keys for "the same failure": the error code, or method + path + status when there is none. */
  const failureKeys = (evidence) => new Set((evidence || []).map((l) => l?.error?.code || [l?.method, l?.path, l?.status].filter((x) => x !== null && x !== undefined).join(" ")).filter(Boolean));
  /**
   * One conversation, one open ticket per problem. A new turn joins the conversation's unresolved ticket when both are plain
   * hand-overs, or both are diagnosed and cite the same failure. Anything else opens a new ticket.
   * @returns {{ticket:object, created:boolean, escalated:boolean}} escalated = an existing ticket just moved to needs_human
   */
  const recordTicket = async (ws, t) => {
    need(ws);
    const row = t.conversationId ? (await q("SELECT * FROM tickets WHERE workspace_id = ? AND conversation_id = ? AND status != 'resolved' ORDER BY seq DESC LIMIT 1").get(ws, String(t.conversationId))) : null;
    if (row) {
      const cur = toTicket(row);
      const same = !cur.rootCause && !t.rootCause ? true : cur.rootCause && t.rootCause ? [...failureKeys(t.evidence)].some((k) => failureKeys(cur.evidence).has(k)) : false;
      if (same) {
        const escalated = t.status === "needs_human" && cur.status !== "needs_human";
        (await q("UPDATE tickets SET status = ?, user_id = COALESCE(user_id, ?), reply_english = ?, root_cause_json = COALESCE(?, root_cause_json), evidence_json = COALESCE(?, evidence_json), updated_at = ? WHERE workspace_id = ? AND id = ?").run(
          escalated ? "needs_human" : cur.status, t.userId || null, t.replyEnglish || cur.replyEnglish, json(t.rootCause), t.evidence?.length ? JSON.stringify(t.evidence) : null, now(), ws, cur.id
        ));
        if (t.customerMessage) (await addNote(ws, cur.id, { authorId: null, text: `Customer followed up: ${scrubString(t.customerMessage)}` }));
        return { ticket: (await getTicket(ws, cur.id)), created: false, escalated };
      }
    }
    return { ticket: (await createTicket(ws, t)), created: true, escalated: false };
  };
  const getTicket = async (ws, id) => toTicket((await q("SELECT * FROM tickets WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const ticketIdsForConversation = async (ws, conversationId) => (await q("SELECT id FROM tickets WHERE workspace_id = ? AND conversation_id = ? ORDER BY seq").all(need(ws), String(conversationId))).map((r) => r.id);
  const listTickets = async (ws, { status, assigneeId, priority, language, q: text, limit, cursor } = {}) => {
    const where = ["workspace_id = ?", "is_test = 0"];
    const args = [need(ws)];
    if (status) { where.push("status = ?"); args.push(status); }
    if (assigneeId) { where.push("assignee_id = ?"); args.push(assigneeId); }
    if (priority) { where.push("priority = ?"); args.push(priority); }
    if (language) { where.push("language = ?"); args.push(language); }
    if (cursor) { where.push("seq < ?"); args.push(Number(cursor) || 0); }
    if (text) { where.push("(title LIKE ? ESCAPE '\\' OR customer_message LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\' OR user_id LIKE ? ESCAPE '\\')"); args.push(like(text), like(text), like(text), like(text)); }
    const lim = clampLimit(limit);
    const rows = (await q(`SELECT * FROM tickets WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT ?`).all(...args, lim + 1));
    const page = rows.slice(0, lim);
    return { data: page.map(toTicket), nextCursor: rows.length > lim ? String(page[page.length - 1].seq) : null };
  };
  const updateTicket = async (ws, id, patch) => {
    const cur = (await getTicket(ws, id));
    if (!cur) return null;
    const m = { ...cur, ...patch };
    (await q("UPDATE tickets SET status = ?, priority = ?, assignee_id = ?, updated_at = ? WHERE workspace_id = ? AND id = ?").run(m.status, m.priority, m.assigneeId ?? null, now(), ws, id));
    return (await getTicket(ws, id));
  };
  const addNote = async (ws, ticketId, { authorId, text }) => {
    if (!(await getTicket(ws, ticketId))) return null;
    const id = newId("note");
    (await q("INSERT INTO ticket_notes (id, workspace_id, ticket_id, author_id, text, created_at) VALUES (?,?,?,?,?,?)").run(id, ws, ticketId, authorId ?? null, scrubString(text).slice(0, 2000), now()));
    return { id, ticketId, authorId: authorId ?? null, text: scrubString(text).slice(0, 2000), createdAt: now() };
  };
  const listNotes = async (ws, ticketId) =>
    (await q("SELECT id, ticket_id AS \"ticketId\", author_id AS \"authorId\", text, created_at AS \"createdAt\" FROM ticket_notes WHERE workspace_id = ? AND ticket_id = ? ORDER BY created_at, id").all(need(ws), String(ticketId)));

  // ── knowledge ─────────────────────────────────────────────────────────
  const indexDoc = async (ws, docId, body) => {
    (await q("DELETE FROM knowledge_chunks WHERE workspace_id = ? AND doc_id = ?").run(ws, docId));
    const ins = q("INSERT INTO knowledge_chunks (workspace_id, doc_id, text) VALUES (?,?,?)");
    const chunks = chunkText(String(body).slice(0, 100_000));
    for (const c of chunks) await ins.run(ws, docId, c);
    return chunks.length;
  };
  const summarizeDoc = async (ws, id) => {
    const r = await q(
      `SELECT d.id, d.title, d.created_at AS "createdAt", d.updated_at AS "updatedAt", (SELECT COUNT(*) FROM knowledge_chunks k WHERE k.workspace_id = d.workspace_id AND k.doc_id = d.id) AS chunks,
        d.channel_id AS "channelId", d.source_id AS "sourceId", d.source_kind AS "sourceKind", d.source_url AS "sourceUrl", c.label AS "channelLabel"
       FROM knowledge_docs d LEFT JOIN channels c ON c.id = d.channel_id AND c.workspace_id = d.workspace_id WHERE d.workspace_id = ? AND d.id = ?`
    ).get(need(ws), String(id));
    if (!r) return null;
    const { channelId, sourceId, sourceKind, sourceUrl, channelLabel, ...doc } = r;
    return channelId ? { ...doc, source: { channelId, channelLabel, externalSourceId: sourceId, kind: sourceKind, url: sourceUrl } } : doc;
  };
  const addKnowledge = async (ws, { title, text }) => {
    const id = `K-${crypto.randomBytes(4).toString("hex")}`;
    const t = now();
    (await q("INSERT INTO knowledge_docs (id, workspace_id, title, body, created_at, updated_at) VALUES (?,?,?,?,?,?)").run(id, need(ws), String(title || "Untitled").slice(0, 120), String(text || "").slice(0, 100_000), t, t));
    (await indexDoc(ws, id, text || ""));
    return (await summarizeDoc(ws, id));
  };
  const listKnowledge = async (ws) => {
    const ids = (await q("SELECT id FROM knowledge_docs WHERE workspace_id = ? ORDER BY created_at, id").all(need(ws))).map((r) => r.id);
    return Promise.all(ids.map((id) => summarizeDoc(ws, id)));
  };
  const getKnowledge = async (ws, id) => {
    const d = (await q("SELECT * FROM knowledge_docs WHERE workspace_id = ? AND id = ?").get(need(ws), String(id)));
    return d && { ...(await summarizeDoc(ws, id)), text: d.body };
  };
  const updateKnowledge = async (ws, id, { title, text }) => {
    const d = (await q("SELECT * FROM knowledge_docs WHERE workspace_id = ? AND id = ?").get(need(ws), String(id)));
    if (!d) return null;
    const body = text === undefined ? d.body : String(text).slice(0, 100_000);
    (await q("UPDATE knowledge_docs SET title = ?, body = ?, updated_at = ? WHERE workspace_id = ? AND id = ?").run(title === undefined ? d.title : String(title).slice(0, 120), body, now(), ws, id));
    (await indexDoc(ws, id, body));
    return (await summarizeDoc(ws, id));
  };
  const reindexKnowledge = async (ws, id) => {
    const d = (await q("SELECT * FROM knowledge_docs WHERE workspace_id = ? AND id = ?").get(need(ws), String(id)));
    if (!d) return null;
    (await indexDoc(ws, id, d.body));
    return (await summarizeDoc(ws, id));
  };
  const deleteKnowledge = async (ws, id) => {
    (await q("DELETE FROM knowledge_chunks WHERE workspace_id = ? AND doc_id = ?").run(need(ws), String(id)));
    return (await q("DELETE FROM knowledge_docs WHERE workspace_id = ? AND id = ?").run(ws, String(id))).changes > 0;
  };
  const retrieve = async (ws, query, k = 3) => {
    need(ws);
    const words = tokenize(query);
    const subject = words.filter((w) => !COMMON_WORDS.has(w));
    const qs = new Set(subject.length ? subject : words);
    if (!qs.size) return [];
    const rows = (await q("SELECT d.title AS title, d.source_kind AS kind, c.text AS text FROM knowledge_chunks c JOIN knowledge_docs d ON d.id = c.doc_id AND d.workspace_id = c.workspace_id WHERE c.workspace_id = ?").all(ws))
      .map((r) => ({ title: r.kind ? `${SYNCED_LABEL[r.kind]}: ${r.title}` : r.title, text: r.text, boost: 1, doc: true }));
    // FAQ entries are company-approved answers: they rank above documents. Business details are only offered when the question matches them.
    for (const f of (await q("SELECT question, answer FROM faqs WHERE workspace_id = ? AND enabled = 1").all(ws))) rows.push({ title: "FAQ", text: `Q: ${f.question}\nA: ${f.answer}`, boost: 1.5 });
    const p = (await getBusinessProfile(ws));
    const detail = [p.name, p.about, p.hours && `Opening hours: ${p.hours} (${p.timezone})`, p.contactEmail && `Email: ${p.contactEmail}`, p.contactPhone && `Phone: ${p.contactPhone}`, p.website && `Website: ${p.website}`].filter(Boolean).join(". ");
    if (p.about || p.hours || p.contactEmail || p.contactPhone) rows.push({ title: "Business details", text: detail, boost: 1.2 });
    const scored = [];
    for (const r of rows) {
      const words = new Set(tokenize(r.text));
      let hits = 0;
      for (const w of qs) if (words.has(w)) hits += 1;
      if (hits) scored.push({ title: r.title, text: r.text, score: (r.boost * hits) / Math.sqrt(words.size + 1), hits, doc: Boolean(r.doc) });
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, k);
    // Long passages score low for their length, so short entries can fill every place. A document passage that matches more of the
    // question than anything chosen takes the last place.
    const best = scored.filter((r) => r.doc).sort((a, b) => b.hits - a.hits || b.score - a.score)[0];
    if (best && top.length && top.every((r) => r.hits < best.hits)) top[top.length - 1] = best;
    return top.map(({ title, text, score }) => ({ title, text, score }));
  };

  // ── synced sources (ChatFlow content sync): always scoped by workspace AND channel ──
  /** One write at a time per channel, so limits hold and a disconnect cannot interleave with a write. */
  const withChannelLock = async (channelId, fn) => {
    const turn = channelLocks.get(channelId) || Promise.resolve();
    let release;
    const tail = new Promise((r) => { release = r; });
    channelLocks.set(channelId, tail);
    await turn;
    try {
      return await fn();
    } finally {
      release();
      if (channelLocks.get(channelId) === tail) channelLocks.delete(channelId);
    }
  };
  /** Creates or replaces one source. `limit` is that kind's { sources, charactersTotal }. */
  const putSyncedSource = async (ws, channelId, { externalSourceId, kind, title, url, text }, limit) => {
    need(ws);
    return withChannelLock(channelId, () => driver.tx(async (t) => {
      if (!(await t.get("SELECT id FROM channels WHERE workspace_id = ? AND id = ?", [ws, channelId]))) return { error: "channel_gone" };
      const cur = await t.get("SELECT id, title, body, source_url, updated_at FROM knowledge_docs WHERE workspace_id = ? AND channel_id = ? AND source_id = ?", [ws, channelId, externalSourceId]);
      if (cur && cur.title === title && cur.body === text && (cur.source_url ?? null) === url) {
        const { n } = await t.get("SELECT COUNT(*) AS n FROM knowledge_chunks WHERE workspace_id = ? AND doc_id = ?", [ws, cur.id]);
        return { status: "unchanged", chunks: n, updatedAt: cur.updated_at };
      }
      const others = await t.get("SELECT COUNT(*) AS n, COALESCE(SUM(source_chars), 0) AS chars FROM knowledge_docs WHERE workspace_id = ? AND channel_id = ? AND source_kind = ? AND source_id != ?", [ws, channelId, kind, externalSourceId]);
      if (!cur && Number(others.n) >= limit.sources) return { error: "source_limit" };
      if (Number(others.chars) + text.length > limit.charactersTotal) return { error: "storage_limit" };
      const at = now();
      const id = cur ? cur.id : `K-${crypto.randomBytes(8).toString("hex")}`;
      if (cur) {
        await t.run("UPDATE knowledge_docs SET title = ?, body = ?, source_url = ?, source_chars = ?, updated_at = ? WHERE workspace_id = ? AND id = ?", [title, text, url, text.length, at, ws, id]);
        await t.run("DELETE FROM knowledge_chunks WHERE workspace_id = ? AND doc_id = ?", [ws, id]);
      } else {
        await t.run("INSERT INTO knowledge_docs (id, workspace_id, title, body, created_at, updated_at, channel_id, source_id, source_kind, source_url, source_chars) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [id, ws, title, text, at, at, channelId, externalSourceId, kind, url, text.length]);
      }
      const chunks = chunkText(text);
      for (const c of chunks) await t.run("INSERT INTO knowledge_chunks (workspace_id, doc_id, text) VALUES (?,?,?)", [ws, id, c]);
      return { status: cur ? "replaced" : "created", chunks: chunks.length, updatedAt: at };
    }));
  };
  const listSyncedSources = async (ws, channelId) =>
    (await q("SELECT source_id AS \"externalSourceId\", source_kind AS kind, title, source_url AS url, source_chars AS characters, updated_at AS \"updatedAt\" FROM knowledge_docs WHERE workspace_id = ? AND channel_id = ? ORDER BY source_kind, source_id").all(need(ws), String(channelId)));
  /** Deletes this channel's synced documents and their chunks, narrowed by id, kind, or "every id not in keep". */
  const removeSynced = async (t, ws, channelId, { sourceId, kind, keep }) => {
    const where = ["workspace_id = ?", "channel_id = ?"];
    const args = [ws, String(channelId)];
    if (sourceId) { where.push("source_id = ?"); args.push(sourceId); }
    if (kind) { where.push("source_kind = ?"); args.push(kind); }
    if (keep) { where.push(`source_id NOT IN (${keep.map(() => "?").join(",")})`); args.push(...keep); }
    const match = where.join(" AND ");
    await t.run(`DELETE FROM knowledge_chunks WHERE workspace_id = ? AND doc_id IN (SELECT id FROM knowledge_docs WHERE ${match})`, [ws, ...args]);
    return (await t.run(`DELETE FROM knowledge_docs WHERE ${match}`, args)).changes;
  };
  /** @returns {{removed:number, kept:number}} kept = what remains of that kind (or of both) on this channel */
  const deleteSyncedSources = async (ws, channelId, filter = {}) => {
    need(ws);
    return withChannelLock(channelId, () => driver.tx(async (t) => {
      const removed = await removeSynced(t, ws, channelId, filter);
      const left = await t.get(`SELECT COUNT(*) AS n FROM knowledge_docs WHERE workspace_id = ? AND channel_id = ?${filter.kind ? " AND source_kind = ?" : ""}`, [ws, String(channelId), ...(filter.kind ? [filter.kind] : [])]);
      return { removed, kept: Number(left.n) };
    }));
  };

  // ── audit (append only) ───────────────────────────────────────────────
  const addAudit = async (ws, { actorType = "system", actorId = null, action, detail = {} }) => {
    const id = newId("evt");
    (await q("INSERT INTO audit_events (id, workspace_id, actor_type, actor_id, action, detail_json, created_at) VALUES (?,?,?,?,?,?,?)").run(id, need(ws), actorType, actorId, action, JSON.stringify(detail), now()));
    return id;
  };
  const listAudit = async (ws, { actor, action, from, to, limit, cursor } = {}) => {
    const where = ["workspace_id = ?"];
    const args = [need(ws)];
    if (actor) { where.push("actor_id = ?"); args.push(actor); }
    if (action) { where.push("action = ?"); args.push(action); }
    if (from) { where.push("created_at >= ?"); args.push(from); }
    if (to) { where.push("created_at <= ?"); args.push(to); }
    if (cursor) { where.push("seq < ?"); args.push(Number(cursor) || 0); }
    const lim = clampLimit(limit, 50);
    const rows = (await q(`SELECT * FROM audit_events WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT ?`).all(...args, lim + 1));
    const page = rows.slice(0, lim);
    return {
      data: page.map((r) => ({ id: r.id, actorType: r.actor_type, actorId: r.actor_id, action: r.action, detail: parse(r.detail_json, {}), createdAt: r.created_at })),
      nextCursor: rows.length > lim ? String(page[page.length - 1].seq) : null,
    };
  };

  // ── webhooks ──────────────────────────────────────────────────────────
  const toHook = (r) => r && { id: r.id, url: r.url, events: r.events.split(",").filter(Boolean), createdAt: r.created_at };
  const createWebhook = async (ws, { url, events, secretEnc }) => {
    const id = newId("wh");
    (await q("INSERT INTO webhooks (id, workspace_id, url, events, secret_enc, created_at) VALUES (?,?,?,?,?,?)").run(id, need(ws), url, events.join(","), secretEnc, now()));
    return (await getWebhook(ws, id));
  };
  const getWebhook = async (ws, id) => toHook((await q("SELECT * FROM webhooks WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const getWebhookSecretEnc = async (ws, id) => (await q("SELECT secret_enc FROM webhooks WHERE workspace_id = ? AND id = ?").get(need(ws), String(id)))?.secret_enc || null;
  const listWebhooks = async (ws) => (await q("SELECT * FROM webhooks WHERE workspace_id = ? ORDER BY created_at").all(need(ws))).map(toHook);
  const listWebhooksForEvent = async (ws, event) => (await listWebhooks(ws)).filter((h) => h.events.includes(event));
  const deleteWebhook = async (ws, id) => {
    (await q("DELETE FROM webhook_deliveries WHERE workspace_id = ? AND webhook_id = ?").run(need(ws), String(id)));
    return (await q("DELETE FROM webhooks WHERE workspace_id = ? AND id = ?").run(ws, String(id))).changes > 0;
  };
  const addDelivery = async (ws, { webhookId, event }) => {
    const id = newId("dlv");
    (await q("INSERT INTO webhook_deliveries (id, workspace_id, webhook_id, event, status, created_at) VALUES (?,?,?,?, 'pending', ?)").run(id, need(ws), webhookId, event, now()));
    return id;
  };
  const updateDelivery = async (ws, id, { status, attempts, responseStatus = null, error = null }) =>
    (await q("UPDATE webhook_deliveries SET status = ?, attempts = ?, response_status = ?, error = ? WHERE workspace_id = ? AND id = ?").run(status, attempts, responseStatus, error, need(ws), id));
  const listDeliveries = async (ws, webhookId, limit = 50) =>
    (await q("SELECT id, event, status, attempts, response_status AS \"responseStatus\", error, created_at AS \"createdAt\" FROM webhook_deliveries WHERE workspace_id = ? AND webhook_id = ? ORDER BY seq DESC LIMIT ?").all(need(ws), String(webhookId), clampLimit(limit, 50)));

  // ── business profile, FAQ, onboarding state ───────────────────────────
  const PROFILE_DEFAULTS = { about: "", website: null, hours: null, timezone: "Africa/Accra", contactEmail: null, contactPhone: null, languages: ["en"], tone: "friendly", escalation: { email: null, phone: null, whatsapp: null }, updatedAt: null };
  const getBusinessProfile = async (ws) => {
    const r = (await q("SELECT * FROM business_profiles WHERE workspace_id = ?").get(need(ws)));
    if (!r) return { name: (await getWorkspace(ws))?.name || "", ...PROFILE_DEFAULTS };
    return { name: r.name, about: r.about, website: r.website, hours: r.hours, timezone: r.timezone, contactEmail: r.contact_email, contactPhone: r.contact_phone, languages: parse(r.languages_json, ["en"]), tone: r.tone, escalation: { email: null, phone: null, whatsapp: null, ...parse(r.escalation_json, {}) }, updatedAt: r.updated_at };
  };
  const putBusinessProfile = async (ws, p) => {
    (await q(
      `INSERT INTO business_profiles (workspace_id, name, about, website, hours, timezone, contact_email, contact_phone, languages_json, tone, escalation_json, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(workspace_id) DO UPDATE SET name=excluded.name, about=excluded.about, website=excluded.website, hours=excluded.hours, timezone=excluded.timezone, contact_email=excluded.contact_email,
         contact_phone=excluded.contact_phone, languages_json=excluded.languages_json, tone=excluded.tone, escalation_json=excluded.escalation_json, updated_at=excluded.updated_at`
    ).run(need(ws), p.name, p.about, p.website, p.hours, p.timezone, p.contactEmail, p.contactPhone, JSON.stringify(p.languages), p.tone, JSON.stringify(p.escalation), now()));
    return (await getBusinessProfile(ws));
  };
  const toFaq = (r) => r && { id: r.id, question: r.question, answer: r.answer, language: r.language, tags: parse(r.tags_json, []), enabled: Boolean(r.enabled), source: r.source, createdAt: r.created_at, updatedAt: r.updated_at };
  const createFaq = async (ws, f) => {
    const id = newId("faq");
    const t = now();
    (await q("INSERT INTO faqs (id, workspace_id, question, answer, language, tags_json, enabled, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, need(ws), f.question, f.answer, f.language || "en", JSON.stringify(f.tags || []), f.enabled === false ? 0 : 1, f.source || "manual", t, t));
    return (await getFaq(ws, id));
  };
  const getFaq = async (ws, id) => toFaq((await q("SELECT * FROM faqs WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const countFaqs = async (ws, { enabledOnly = false } = {}) => (await q(`SELECT COUNT(*) AS n FROM faqs WHERE workspace_id = ? ${enabledOnly ? "AND enabled = 1" : ""}`).get(need(ws))).n;
  const faqExists = async (ws, question) => Boolean((await q("SELECT 1 FROM faqs WHERE workspace_id = ? AND LOWER(question) = LOWER(?)").get(need(ws), String(question))));
  const listFaqs = async (ws, { q: text, language, enabled, limit, cursor } = {}) => {
    const where = ["workspace_id = ?"];
    const args = [need(ws)];
    if (language) { where.push("language = ?"); args.push(language); }
    if (enabled === "true" || enabled === "false") { where.push("enabled = ?"); args.push(enabled === "true" ? 1 : 0); }
    if (cursor) { where.push("seq < ?"); args.push(Number(cursor) || 0); }
    if (text) { where.push("(question LIKE ? ESCAPE '\\' OR answer LIKE ? ESCAPE '\\')"); args.push(like(text), like(text)); }
    const lim = clampLimit(limit);
    const rows = (await q(`SELECT * FROM faqs WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT ?`).all(...args, lim + 1));
    const pageRows = rows.slice(0, lim);
    return { data: pageRows.map(toFaq), nextCursor: rows.length > lim ? String(pageRows[pageRows.length - 1].seq) : null };
  };
  const updateFaq = async (ws, id, patch) => {
    const cur = (await getFaq(ws, id));
    if (!cur) return null;
    const m = { ...cur, ...patch };
    (await q("UPDATE faqs SET question = ?, answer = ?, language = ?, tags_json = ?, enabled = ?, updated_at = ? WHERE workspace_id = ? AND id = ?").run(m.question, m.answer, m.language, JSON.stringify(m.tags), m.enabled ? 1 : 0, now(), ws, id));
    return (await getFaq(ws, id));
  };
  const deleteFaq = async (ws, id) => (await q("DELETE FROM faqs WHERE workspace_id = ? AND id = ?").run(need(ws), String(id))).changes > 0;
  const getOnboardingState = async (ws) => {
    const r = (await q("SELECT * FROM onboarding_state WHERE workspace_id = ?").get(need(ws)));
    return r && { logTestAt: r.log_test_at, logTestOk: r.log_test_ok === 1, logTestHasUserId: r.log_test_has_user_id === 1, testRanAt: r.test_ran_at, testOk: r.test_ok === 1 };
  };
  const upsertState = async (ws, cols) => {
    (await q("INSERT INTO onboarding_state (workspace_id, updated_at) VALUES (?, ?) ON CONFLICT (workspace_id) DO NOTHING").run(need(ws), now()));
    for (const [k, v] of Object.entries(cols)) (await q(`UPDATE onboarding_state SET ${k} = ?, updated_at = ? WHERE workspace_id = ?`).run(v, now(), ws));
  };
  const recordLogTest = async (ws, { ok, hasUserId }) => (await upsertState(ws, { log_test_at: now(), log_test_ok: ok ? 1 : 0, log_test_has_user_id: hasUserId ? 1 : 0 }));
  const recordCustomerTest = async (ws, { ok }) => (await upsertState(ws, { test_ran_at: now(), test_ok: ok ? 1 : 0 }));
  const countKnowledgeDocs = async (ws) => (await q("SELECT COUNT(*) AS n FROM knowledge_docs WHERE workspace_id = ?").get(need(ws))).n;
  const hasVerifiedCustomerActivity = async (ws) =>
    Boolean((await q("SELECT 1 FROM audit_events WHERE workspace_id = ? AND action = 'identity_token_minted' LIMIT 1").get(need(ws))) || (await q("SELECT 1 FROM conversations WHERE workspace_id = ? AND customer_id IS NOT NULL AND is_test = 0 LIMIT 1").get(ws)));

  // ── inbox ─────────────────────────────────────────────────────────────
  const inboxCounts = async (ws, userId) => {
    need(ws);
    const c = async (extra, ...a) => (await q(`SELECT COUNT(*) AS n FROM conversations WHERE workspace_id = ? AND is_test = 0 ${extra}`).get(ws, ...a)).n;
    return {
      needsHuman: await c("AND status = 'needs_human'"),
      mine: userId ? await c("AND status = 'human' AND assignee_id = ?", userId) : 0,
      unassigned: await c("AND status IN ('needs_human','human') AND assignee_id IS NULL"),
      aiActive: await c("AND status = 'ai'"),
      resolvedToday: await c("AND status = 'resolved' AND updated_at >= ?", `${now().slice(0, 10)}T00:00:00.000Z`),
    };
  };

  // ── issues (root causes grouped across customers; derived from tickets) ──
  const issueRows = async (ws) => (await q(
    `SELECT fingerprint, COUNT(*) AS count, COUNT(DISTINCT user_id) AS affected, MIN(created_at) AS first_seen, MAX(created_at) AS last_seen,
            ${concat("id")} AS ticket_ids, MAX(seq) AS latest_seq
     FROM tickets WHERE workspace_id = ? AND is_test = 0 AND fingerprint IS NOT NULL GROUP BY fingerprint`
  ).all(need(ws)));
  const shapeIssue = async (ws, r) => {
    const latest = (await q("SELECT root_cause_json, evidence_json FROM tickets WHERE workspace_id = ? AND seq = ?").get(ws, r.latest_seq));
    const rc = parse(latest?.root_cause_json, {});
    const st = (await q("SELECT * FROM issue_state WHERE workspace_id = ? AND fingerprint = ?").get(ws, r.fingerprint));
    let status = st?.status || "open";
    if (status === "fixed" && st.fixed_at && r.last_seen > st.fixed_at) status = "open"; // regression: it happened again after the fix
    const text = (rc.summary || "").toLowerCase();
    const severity = r.count >= 10 || r.affected >= 5 ? "high" : r.count >= 3 ? "normal" : "low";
    return {
      id: `iss_${r.fingerprint}`, summary: rc.summary || "Unexplained issue", suggestedFix: rc.suggestedFix || null, status, severity, count: r.count, affectedCustomers: r.affected,
      firstSeen: r.first_seen, lastSeen: r.last_seen, assigneeId: st?.assignee_id || null, ticketIds: r.ticket_ids.split(",").sort().reverse(), fixedAt: st?.fixed_at || null, _text: text, _evidence: parse(latest?.evidence_json, []),
    };
  };
  const strip = ({ _text, _evidence, ...o }) => o; // eslint-disable-line no-unused-vars
  const listIssues = async (ws, { status, q: text, limit, cursor } = {}) => {
    let all = await Promise.all((await issueRows(ws)).map((r) => shapeIssue(ws, r)));
    if (status) all = all.filter((i) => i.status === status);
    if (text) all = all.filter((i) => i._text.includes(String(text).toLowerCase()));
    all.sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1));
    const lim = clampLimit(limit);
    const off = Number(cursor) || 0;
    const pageRows = all.slice(off, off + lim);
    return { data: pageRows.map(strip), nextCursor: off + lim < all.length ? String(off + lim) : null };
  };
  const getIssue = async (ws, id) => {
    const fp = String(id).replace(/^iss_/, "");
    const r = (await issueRows(ws)).find((x) => x.fingerprint === fp);
    if (!r) return null;
    const i = await shapeIssue(ws, r);
    const notes = (await Promise.all(i.ticketIds.map((t) => listNotes(ws, t)))).flat();
    return { ...strip(i), evidence: i._evidence, notes };
  };
  const updateIssue = async (ws, id, { status, assigneeId }) => {
    const cur = (await getIssue(ws, id));
    if (!cur) return null;
    const fp = String(id).replace(/^iss_/, "");
    const st = (await q("SELECT * FROM issue_state WHERE workspace_id = ? AND fingerprint = ?").get(ws, fp));
    const nextStatus = status ?? cur.status;
    const fixedAt = nextStatus === "fixed" ? (cur.status === "fixed" ? cur.fixedAt : now()) : null;
    await q(`INSERT INTO issue_state (workspace_id, fingerprint, status, assignee_id, fixed_at, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(workspace_id, fingerprint) DO UPDATE SET status = excluded.status, assignee_id = excluded.assignee_id, fixed_at = excluded.fixed_at, updated_at = excluded.updated_at`)
      .run(ws, fp, nextStatus, assigneeId === undefined ? (st?.assignee_id ?? null) : assigneeId, fixedAt, now());
    const { evidence, notes, ...issue } = (await getIssue(ws, id)); // eslint-disable-line no-unused-vars
    return issue;
  };

  // ── playbooks ─────────────────────────────────────────────────────────
  const toPlaybook = (r) => r && { id: r.id, errorCode: r.error_code, pathPattern: r.path_pattern, title: r.title, customerWording: r.customer_wording, internalNote: r.internal_note, ownerTeam: r.owner_team, severity: r.severity, alwaysHandoff: Boolean(r.always_handoff), enabled: Boolean(r.enabled), createdAt: r.created_at, updatedAt: r.updated_at };
  const getPlaybook = async (ws, id) => toPlaybook((await q("SELECT * FROM playbooks WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const listPlaybooks = async (ws) => (await q("SELECT * FROM playbooks WHERE workspace_id = ? ORDER BY error_code, created_at").all(need(ws))).map(toPlaybook);
  const createPlaybook = async (ws, p) => {
    const id = newId("pb");
    const t = now();
    await q("INSERT INTO playbooks (id, workspace_id, error_code, path_pattern, title, customer_wording, internal_note, owner_team, severity, always_handoff, enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, need(ws), p.errorCode, p.pathPattern ?? null, p.title, p.customerWording, p.internalNote ?? null, p.ownerTeam ?? null, p.severity || "normal", p.alwaysHandoff ? 1 : 0, p.enabled === false ? 0 : 1, t, t);
    return (await getPlaybook(ws, id));
  };
  const updatePlaybook = async (ws, id, patch) => {
    const cur = (await getPlaybook(ws, id));
    if (!cur) return null;
    const m = { ...cur, ...patch };
    await q("UPDATE playbooks SET error_code = ?, path_pattern = ?, title = ?, customer_wording = ?, internal_note = ?, owner_team = ?, severity = ?, always_handoff = ?, enabled = ?, updated_at = ? WHERE workspace_id = ? AND id = ?")
      .run(m.errorCode, m.pathPattern, m.title, m.customerWording, m.internalNote, m.ownerTeam, m.severity, m.alwaysHandoff ? 1 : 0, m.enabled ? 1 : 0, now(), ws, id);
    return (await getPlaybook(ws, id));
  };
  const deletePlaybook = async (ws, id) => (await q("DELETE FROM playbooks WHERE workspace_id = ? AND id = ?").run(need(ws), String(id))).changes > 0;
  const playbookSuggestions = async (ws) => {
    const have = new Set((await listPlaybooks(ws)).map((p) => p.errorCode));
    const seen = new Map();
    for (const t of (await q("SELECT id, evidence_json, created_at FROM tickets WHERE workspace_id = ? AND is_test = 0 ORDER BY seq DESC LIMIT 300").all(need(ws)))) {
      for (const l of parse(t.evidence_json, [])) {
        const code = l?.error?.code;
        if (!code || have.has(code)) continue;
        const e = seen.get(code) || { errorCode: code, count: 0, lastSeen: t.created_at, sampleTicketIds: [] };
        e.count += 1;
        if (e.sampleTicketIds.length < 3 && !e.sampleTicketIds.includes(t.id)) e.sampleTicketIds.push(t.id);
        seen.set(code, e);
      }
    }
    return [...seen.values()].sort((a, b) => b.count - a.count).slice(0, 20);
  };

  // ── handoff rules ─────────────────────────────────────────────────────
  const HANDOFF_DEFAULTS = { alwaysHandoffIntents: ["human_request"], keywords: [], minConfidence: 0.6, outsideHours: "ai_only", notifyEmail: null };
  const getHandoffRules = async (ws) => {
    const r = (await q("SELECT rules_json FROM handoff_rules WHERE workspace_id = ?").get(need(ws)));
    return { ...HANDOFF_DEFAULTS, ...parse(r?.rules_json, {}) };
  };
  const putHandoffRules = async (ws, rules) => {
    (await q("INSERT INTO handoff_rules (workspace_id, rules_json, updated_at) VALUES (?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET rules_json = excluded.rules_json, updated_at = excluded.updated_at").run(need(ws), JSON.stringify(rules), now()));
    return (await getHandoffRules(ws));
  };

  // ── knowledge gaps ────────────────────────────────────────────────────
  const clusterKey = (text) => [...new Set(tokenize(text))].sort().slice(0, 8).join(" ");
  const toGap = (r) => r && { id: r.id, question: r.question, count: r.count, language: r.language, firstSeen: r.first_seen, lastSeen: r.last_seen, status: r.status, sampleConversationIds: parse(r.conversations_json, []) };
  const recordGap = async (ws, { question, language = "en", conversationId = null }) => {
    const key = clusterKey(question);
    if (!key) return null;
    const cur = (await q("SELECT * FROM knowledge_gaps WHERE workspace_id = ? AND cluster_key = ? AND status = 'open'").get(need(ws), key));
    if (cur) {
      const convs = parse(cur.conversations_json, []);
      if (conversationId && !convs.includes(conversationId) && convs.length < 5) convs.push(conversationId);
      (await q("UPDATE knowledge_gaps SET count = count + 1, last_seen = ?, conversations_json = ? WHERE id = ?").run(now(), JSON.stringify(convs), cur.id));
      return (await getGap(ws, cur.id));
    }
    const id = newId("gap");
    const t = now();
    (await q("INSERT INTO knowledge_gaps (id, workspace_id, cluster_key, question, language, conversations_json, first_seen, last_seen) VALUES (?,?,?,?,?,?,?,?)").run(id, ws, key, scrubString(question).slice(0, 300), language, JSON.stringify(conversationId ? [conversationId] : []), t, t));
    return (await getGap(ws, id));
  };
  const getGap = async (ws, id) => toGap((await q("SELECT * FROM knowledge_gaps WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const listGaps = async (ws, { status, limit, cursor } = {}) => {
    const where = ["workspace_id = ?"];
    const args = [need(ws)];
    where.push("status = ?"); args.push(status || "open");
    const lim = clampLimit(limit);
    const off = Number(cursor) || 0;
    const rows = (await q(`SELECT * FROM knowledge_gaps WHERE ${where.join(" AND ")} ORDER BY count DESC, last_seen DESC LIMIT ? OFFSET ?`).all(...args, lim + 1, off));
    return { data: rows.slice(0, lim).map(toGap), nextCursor: rows.length > lim ? String(off + lim) : null };
  };
  const setGapStatus = async (ws, id, status) => ((await q("UPDATE knowledge_gaps SET status = ? WHERE workspace_id = ? AND id = ?").run(status, need(ws), String(id))).changes ? (await getGap(ws, id)) : null);

  // ── feedback and quality ──────────────────────────────────────────────
  const rateMessage = async (ws, messageId, userId, { rating, reason = null, note = null }) => {
    const m = (await getMessage(ws, messageId));
    if (!m || m.role !== "ai") return false;
    await q(`INSERT INTO message_feedback (workspace_id, message_id, user_id, rating, reason, note, created_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET rating = excluded.rating, reason = excluded.reason, note = excluded.note, created_at = excluded.created_at`)
      .run(ws, messageId, userId, rating, reason, note ? scrubString(note).slice(0, 500) : null, now());
    return true;
  };
  const qualitySummary = async (ws, { from, to } = {}) => {
    need(ws);
    const { f, t } = range(from, to);
    const fb = (await q("SELECT rating, COUNT(*) AS n FROM message_feedback WHERE workspace_id = ? AND created_at >= ? AND created_at <= ? GROUP BY rating").all(ws, f, t));
    const good = fb.find((x) => x.rating === "good")?.n || 0;
    const rated = fb.reduce((n, x) => n + x.n, 0);
    const msgs = (await q("SELECT meta_json, review_recommended FROM messages WHERE workspace_id = ? AND role = 'ai' AND created_at >= ? AND created_at <= ? AND conversation_id NOT IN (SELECT id FROM conversations WHERE workspace_id = ? AND is_test = 1)").all(ws, f, t, ws));
    let fromKnowledge = 0; let fromLogs = 0; let flagged = 0;
    const reasons = new Map();
    for (const m of msgs) {
      const meta = parse(m.meta_json, {});
      const trace = meta.trace || [];
      const kb = trace.find((x) => x.step === "knowledge");
      const ex = trace.find((x) => x.step === "explain");
      if (kb?.answered) fromKnowledge += 1;
      if (ex?.found) fromLogs += 1;
      if (m.review_recommended) flagged += 1;
      if (meta.needsHuman) {
        const reason = meta.understanding?.intent === "human_request" ? "customer_asked" : kb && !kb.answered ? "knowledge_miss" : ex && !ex.found ? "no_evidence" : trace.find((x) => x.step === "logs")?.error ? "logs_unavailable" : "other";
        reasons.set(reason, (reasons.get(reason) || 0) + 1);
      }
    }
    const r2 = (n) => Math.round(n * 100) / 100;
    return {
      ratedReplies: rated, goodRate: rated ? r2(good / rated) : 0, answeredFromKnowledge: msgs.length ? r2(fromKnowledge / msgs.length) : 0, answeredFromLogs: msgs.length ? r2(fromLogs / msgs.length) : 0,
      flaggedTranslations: flagged, handoffReasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    };
  };

  // ── identity key mode, customers, password resets, sites ──────────────
  const getIdentityKey = async (ws) => {
    const r = (await q("SELECT identity_mode, identity_alg, identity_kid, identity_public_pem FROM workspaces WHERE id = ?").get(need(ws)));
    return { mode: r.identity_mode, alg: r.identity_alg, kid: r.identity_kid, publicKeyPem: r.identity_public_pem, jwksUrl: null };
  };
  const setIdentityKey = async (ws, { mode, alg, kid = null, publicKeyPem = null }) => {
    (await q("UPDATE workspaces SET identity_mode = ?, identity_alg = ?, identity_kid = ?, identity_public_pem = ? WHERE id = ?").run(mode, alg, kid, publicKeyPem, need(ws)));
    return (await getIdentityKey(ws));
  };
  const listCustomers = async (ws, { q: text, limit, cursor } = {}) => {
    const args = [need(ws)];
    let filter = "";
    if (text) { filter = "AND (customer_id LIKE ? ESCAPE '\\' OR customer_name LIKE ? ESCAPE '\\')"; args.push(like(text), like(text)); }
    const lim = clampLimit(limit);
    const off = Number(cursor) || 0;
    const rows = (await q(
      `SELECT customer_id AS id, MAX(customer_name) AS name, COUNT(*) AS conversations, MIN(created_at) AS first_seen, MAX(updated_at) AS last_seen, ${concat("language", true)} AS languages,
         (SELECT COUNT(*) FROM tickets t WHERE t.workspace_id = conversations.workspace_id AND t.user_id = conversations.customer_id AND t.is_test = 0) AS tickets
       FROM conversations WHERE workspace_id = ? AND is_test = 0 AND customer_id IS NOT NULL ${filter} GROUP BY workspace_id, customer_id ORDER BY last_seen DESC LIMIT ? OFFSET ?`
    ).all(...args, lim + 1, off));
    const toC = (r) => ({ id: r.id, name: r.name, conversations: r.conversations, tickets: r.tickets, firstSeen: r.first_seen, lastSeen: r.last_seen, languages: String(r.languages || "en").split(",") });
    return { data: rows.slice(0, lim).map(toC), nextCursor: rows.length > lim ? String(off + lim) : null };
  };
  const getCustomer = async (ws, userId) => {
    const one = (await listCustomers(ws, { q: userId, limit: 100 }));
    const c = one.data.find((x) => x.id === String(userId));
    if (!c) return null;
    return { ...c, conversationIds: (await q("SELECT id FROM conversations WHERE workspace_id = ? AND customer_id = ? AND is_test = 0 ORDER BY seq DESC LIMIT 100").all(ws, c.id)).map((r) => r.id), ticketIds: (await q("SELECT id FROM tickets WHERE workspace_id = ? AND user_id = ? AND is_test = 0 ORDER BY seq DESC LIMIT 100").all(ws, c.id)).map((r) => r.id) };
  };
  const issueCustomers = async (ws, ticketIds) => {
    const rows = (await Promise.all(ticketIds.map((id) => q("SELECT user_id FROM tickets WHERE workspace_id = ? AND id = ?").get(need(ws), id)))).filter(Boolean);
    return { customerIds: [...new Set(rows.map((r) => r.user_id).filter(Boolean))], withoutCustomer: rows.filter((r) => !r.user_id).length };
  };
  const createPasswordReset = async (userId, tokenHash, expiresAt) => (await q("INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?,?,?,?,?)").run(newId("pr"), userId, tokenHash, expiresAt, now()));
  const getPasswordReset = async (tokenHash) => (await q("SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?").get(tokenHash, now())) || null;
  const recentPasswordResets = async (userId) => (await q("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > ?").get(userId, new Date(Date.now() - 3_600_000).toISOString())).n;
  const completePasswordReset = async (resetId, userId, passwordHash) => {
    (await q("UPDATE password_resets SET used_at = ? WHERE id = ?").run(now(), resetId));
    (await q("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, userId));
    (await q("DELETE FROM sessions WHERE user_id = ?").run(userId)); // every session of that user ends
    return (await q("SELECT workspace_id FROM memberships WHERE user_id = ?").all(userId)).map((r) => r.workspace_id);
  };
  const toSite = (r) => r && { id: r.id, url: r.url, status: r.status, pages: r.pages, lastIndexedAt: r.last_indexed_at, error: r.error };
  const createSite = async (ws, url) => { const id = newId("site"); (await q("INSERT INTO knowledge_sites (id, workspace_id, url, created_at) VALUES (?,?,?,?)").run(id, need(ws), url, now())); return (await getSite(ws, id)); };
  const getSite = async (ws, id) => toSite((await q("SELECT * FROM knowledge_sites WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const listSites = async (ws) => (await q("SELECT * FROM knowledge_sites WHERE workspace_id = ? ORDER BY created_at").all(need(ws))).map(toSite);
  const setSite = async (ws, id, { status, pages, error = null, indexed = false }) =>
    (await q("UPDATE knowledge_sites SET status = ?, pages = COALESCE(?, pages), error = ?, last_indexed_at = CASE WHEN ? = 1 THEN ? ELSE last_indexed_at END WHERE workspace_id = ? AND id = ?").run(status, pages ?? null, error, indexed ? 1 : 0, now(), need(ws), String(id)));
  const clearSiteDocs = async (ws, id) => {
    for (const d of (await q("SELECT id FROM knowledge_docs WHERE workspace_id = ? AND site_id = ?").all(need(ws), String(id)))) (await deleteKnowledge(ws, d.id));
  };
  const addSiteDoc = async (ws, siteId, { title, text }) => { const d = (await addKnowledge(ws, { title, text })); (await q("UPDATE knowledge_docs SET site_id = ? WHERE workspace_id = ? AND id = ?").run(siteId, ws, d.id)); return d; };
  const deleteSite = async (ws, id) => { (await clearSiteDocs(ws, id)); return (await q("DELETE FROM knowledge_sites WHERE workspace_id = ? AND id = ?").run(need(ws), String(id))).changes > 0; };

  // ── channels (ChatFlow) ───────────────────────────────────────────────
  /**
   * Replies a person wrote or approved in Helply for conversations linked to this channel, oldest first, for ChatFlow to deliver.
   * `since` is inclusive (ChatFlow de-duplicates by id). Only the conversation each external id CURRENTLY links to is read, so a chat
   * that switched to another verified customer never delivers the previous customer's replies.
   */
  const listRelayReplies = async (ws, channelId, { since = null, limit = 100 } = {}) => {
    const at = `COALESCE(${jx("m.meta_json", "releasedAt")}, m.created_at)`;
    const rows = (await q(
      `SELECT m.*, cc.external_conversation_id AS ext, ${at} AS sent_at
       FROM channel_conversations cc JOIN messages m ON m.workspace_id = cc.workspace_id AND m.conversation_id = cc.conversation_id
       WHERE cc.workspace_id = ? AND cc.channel_id = ? AND m.status = 'sent'
         AND ((m.role = 'agent' AND COALESCE(${jx("m.meta_json", "source")}, '') != 'chatflow') OR (m.role = 'ai' AND ${jx("m.meta_json", "releasedAt")} IS NOT NULL))
         AND ${at} >= ?
       ORDER BY sent_at, m.seq LIMIT ?`
    ).all(need(ws), String(channelId), since || "0000", clampLimit(limit, 100)));
    return rows.map((r) => ({ id: r.id, externalConversationId: r.ext, role: r.role, text: r.text, english: r.text_english, language: r.language, sentAt: r.sent_at }));
  };
  const toChannel = (r) => r && { id: r.id, kind: r.kind, label: r.label, externalId: r.external_id, status: r.status, lastSeenAt: r.last_seen_at, keyPrefix: r.key_prefix, createdAt: r.created_at };
  const createChannel = async (ws, { kind, label, externalId, keyHash, keyPrefix }) => {
    const id = newId("ch");
    (await q("INSERT INTO channels (id, workspace_id, kind, label, external_id, key_hash, key_prefix, created_at) VALUES (?,?,?,?,?,?,?,?)").run(id, need(ws), kind, String(label).slice(0, 60), String(externalId).slice(0, 128), keyHash, keyPrefix, now()));
    return (await getChannel(ws, id));
  };
  const getChannel = async (ws, id) => toChannel((await q("SELECT * FROM channels WHERE workspace_id = ? AND id = ?").get(need(ws), String(id))));
  const findChannelByExternalId = async (kind, externalId) => (await q("SELECT id FROM channels WHERE kind = ? AND external_id = ?").get(kind, String(externalId))) || null;
  const listChannels = async (ws) => (await q("SELECT * FROM channels WHERE workspace_id = ? ORDER BY created_at").all(need(ws))).map(toChannel);
  /** Credential lookup: the relay key is the secret. Returns the channel and its workspace. */
  const getChannelByKeyHash = async (h) => {
    const r = (await q("SELECT * FROM channels WHERE key_hash = ?").get(String(h)));
    return r ? { ...toChannel(r), workspaceId: r.workspace_id } : null;
  };
  const rotateChannelKey = async (ws, id, { keyHash, keyPrefix }) =>
    (await q("UPDATE channels SET key_hash = ?, key_prefix = ?, status = 'pending', last_seen_at = NULL WHERE workspace_id = ? AND id = ?").run(keyHash, keyPrefix, need(ws), String(id))).changes > 0;
  /** Disconnecting also removes what the channel synced, in one transaction. */
  const deleteChannel = async (ws, id) => {
    need(ws);
    return withChannelLock(String(id), () => driver.tx(async (t) => {
      await removeSynced(t, ws, id, {});
      return (await t.run("DELETE FROM channels WHERE workspace_id = ? AND id = ?", [ws, String(id)])).changes > 0;
    }));
  };
  const touchChannel = async (ws, id) => (await q("UPDATE channels SET status = 'connected', last_seen_at = ? WHERE workspace_id = ? AND id = ?").run(now(), need(ws), String(id)));
  const getChannelConversation = async (ws, channelId, externalConversationId) => {
    const r = (await q("SELECT * FROM channel_conversations WHERE workspace_id = ? AND channel_id = ? AND external_conversation_id = ?").get(need(ws), String(channelId), String(externalConversationId)));
    return r && { channelId: r.channel_id, externalConversationId: r.external_conversation_id, conversationId: r.conversation_id, externalVisitorId: r.external_visitor_id, customerId: r.customer_id };
  };
  /** Maps (channel, their conversation id) to ours; remapping replaces the target (used when a different verified customer appears). */
  const linkChannelConversation = async (ws, { channelId, externalConversationId, conversationId, externalVisitorId = null, customerId = null }) =>
    (await q(
      `INSERT INTO channel_conversations (workspace_id, channel_id, external_conversation_id, conversation_id, external_visitor_id, customer_id, created_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(channel_id, external_conversation_id) DO UPDATE SET conversation_id = excluded.conversation_id, external_visitor_id = excluded.external_visitor_id, customer_id = excluded.customer_id`
    ).run(need(ws), String(channelId), String(externalConversationId), conversationId, externalVisitorId, customerId, now()));

  // ── analytics ─────────────────────────────────────────────────────────
  const range = (from, to) => ({ f: from || "0000", t: to || "9999" });
  const analyticsSummary = async (ws, { from, to } = {}) => {
    need(ws);
    const { f, t } = range(from, to);
    const c = (await q(
      `SELECT COUNT(*) AS conversations,
              SUM(CASE WHEN handed_off = 0 AND status != 'needs_human' AND status != 'human' THEN 1 ELSE 0 END) AS "resolvedByAI",
              SUM(handed_off) AS "handedOff", AVG(first_response_ms) AS "avgFirstResponseMs"
       FROM conversations WHERE workspace_id = ? AND is_test = 0 AND created_at >= ? AND created_at <= ?`
    ).get(ws, f, t));
    const languages = (await q("SELECT language AS code, COUNT(*) AS count FROM conversations WHERE workspace_id = ? AND is_test = 0 AND created_at >= ? AND created_at <= ? GROUP BY language ORDER BY count DESC").all(ws, f, t));
    const intents = (await q("SELECT intent, COUNT(*) AS count FROM messages WHERE workspace_id = ? AND role = 'customer' AND intent IS NOT NULL AND created_at >= ? AND created_at <= ? AND conversation_id NOT IN (SELECT id FROM conversations WHERE workspace_id = ? AND is_test = 1) GROUP BY intent ORDER BY count DESC").all(ws, f, t, ws));
    const rv = (await q("SELECT COUNT(*) AS n, SUM(review_recommended) AS flagged FROM messages WHERE workspace_id = ? AND role = 'ai' AND language != 'en' AND created_at >= ? AND created_at <= ? AND conversation_id NOT IN (SELECT id FROM conversations WHERE workspace_id = ? AND is_test = 1)").get(ws, f, t, ws));
    const causes = (await q(
      `SELECT fingerprint, MAX(${jx("root_cause_json", "summary")}) AS summary, COUNT(*) AS count, MAX(created_at) AS "lastSeen"
       FROM tickets WHERE workspace_id = ? AND is_test = 0 AND fingerprint IS NOT NULL AND created_at >= ? AND created_at <= ? GROUP BY fingerprint ORDER BY count DESC, "lastSeen" DESC LIMIT 5`
    ).all(ws, f, t));
    const needsHuman = (await q("SELECT COUNT(*) AS n FROM tickets WHERE workspace_id = ? AND is_test = 0 AND status = 'needs_human'").get(ws)).n;
    const total = c.conversations || 0;
    return {
      conversations: total,
      resolvedByAI: c.resolvedByAI || 0,
      handedOff: c.handedOff || 0,
      handoffRate: total ? Math.round(((c.handedOff || 0) / total) * 100) / 100 : 0,
      avgFirstResponseMs: c.avgFirstResponseMs === null ? null : Math.round(c.avgFirstResponseMs),
      languages,
      intents,
      reviewRate: rv.n ? Math.round(((rv.flagged || 0) / rv.n) * 100) / 100 : 0,
      topRootCauses: causes,
      ticketsNeedingHuman: needsHuman,
    };
  };
  const analyticsTimeseries = async (ws, { metric = "conversations", interval = "day", from, to } = {}) => {
    need(ws);
    const { f, t } = range(from, to);
    const len = interval === "hour" ? 13 : 10; // ISO prefix length
    const table = metric === "errors" ? "tickets" : "conversations";
    const extra = `AND is_test = 0 ${metric === "handoffs" ? "AND handed_off = 1" : ""}`;
    return (await q(`SELECT SUBSTR(created_at, 1, ${len}) AS bucket, COUNT(*) AS count FROM ${table} WHERE workspace_id = ? AND created_at >= ? AND created_at <= ? ${extra} GROUP BY bucket ORDER BY bucket`).all(ws, f, t));
  };

  // ── privacy ───────────────────────────────────────────────────────────
  const eraseCustomer = async (ws, userId) => {
    need(ws);
    const convs = (await q("SELECT id FROM conversations WHERE workspace_id = ? AND customer_id = ?").all(ws, String(userId))).map((r) => r.id);
    const tickets = (await q("SELECT id FROM tickets WHERE workspace_id = ? AND user_id = ?").all(ws, String(userId))).map((r) => r.id);
    let messages = 0;
    await driver.tx(async (t) => {
      for (const id of convs) messages += (await t.run("DELETE FROM messages WHERE workspace_id = ? AND conversation_id = ?", [ws, id])).changes;
      for (const id of tickets) await t.run("DELETE FROM ticket_notes WHERE workspace_id = ? AND ticket_id = ?", [ws, id]);
      await t.run("DELETE FROM tickets WHERE workspace_id = ? AND user_id = ?", [ws, String(userId)]);
      await t.run("DELETE FROM conversations WHERE workspace_id = ? AND customer_id = ?", [ws, String(userId)]);
    });
    return { conversations: convs.length, messages, tickets: tickets.length };
  };
  /** Retention sweep: drop messages (and empty conversations) older than the cutoff. */
  const purgeOlderThan = async (ws, cutoffIso) => {
    need(ws);
    const m = (await q("DELETE FROM messages WHERE workspace_id = ? AND created_at < ?").run(ws, cutoffIso)).changes;
    (await q("DELETE FROM conversations WHERE workspace_id = ? AND created_at < ? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id)").run(ws, cutoffIso));
    return m;
  };

  /** Counts one unit of AI use unless the workspace is already at `limit` (0 = no limit). One statement, so concurrent calls cannot overshoot. */
  const addAiUse = async (ws, day, limit) => {
    need(ws);
    const r = await q("INSERT INTO ai_usage (workspace_id, day, units) VALUES (?, ?, 1) ON CONFLICT (workspace_id, day) DO UPDATE SET units = ai_usage.units + 1 WHERE ? = 0 OR ai_usage.units < ?").run(ws, day, limit, limit);
    return r.changes === 1;
  };
  /** All workspaces together: the only cross-tenant read here, and it returns a number only. */
  const totalAiUse = async (day) => Number((await q("SELECT COALESCE(SUM(units), 0) AS n FROM ai_usage WHERE day = ?").get(day)).n);

  return {
    driver, DEFAULT_SETTINGS,
    addAiUse, totalAiUse,
    listWorkspaceIds, renameWorkspace,
    createWorkspace, getWorkspace, findWorkspaceByIdOrSlug, getWorkspaceByPublicKey, updateWorkspace,
    createUser, getUserByEmail, getUser, addMembership, getMembership, firstMembership, listMembers, updateRole, removeMember, countOwners,
    createInvitation, listInvitations, getInvitationByTokenHash, markInvitationAccepted,
    createSession, getSessionByHash, deleteSessionByHash,
    createApiKey, listApiKeys, getApiKeyByHash, touchApiKey, revokeApiKey,
    getLogSource, putLogSource,
    createConversation, getConversation, bindConversationCustomer, updateConversation, listConversations, addMessage, getMessage, listMessages, messagePage, ticketIdsForConversation, recordTicket, listRelayReplies, updateMessage, listPendingMessages,
    createTicket, getTicket, listTickets, updateTicket, addNote, listNotes,
    addKnowledge, listKnowledge, getKnowledge, updateKnowledge, reindexKnowledge, deleteKnowledge, retrieve, putSyncedSource, listSyncedSources, deleteSyncedSources,
    addAudit, listAudit,
    createWebhook, getWebhook, getWebhookSecretEnc, listWebhooks, listWebhooksForEvent, deleteWebhook, addDelivery, updateDelivery, listDeliveries,
    getBusinessProfile, putBusinessProfile, createFaq, getFaq, countFaqs, faqExists, listFaqs, updateFaq, deleteFaq, getOnboardingState, recordLogTest, recordCustomerTest, countKnowledgeDocs, hasVerifiedCustomerActivity,
    inboxCounts, listIssues, getIssue, updateIssue, getPlaybook, listPlaybooks, createPlaybook, updatePlaybook, deletePlaybook, playbookSuggestions, getHandoffRules, putHandoffRules,
    recordGap, getGap, listGaps, setGapStatus, rateMessage, qualitySummary,
    getIdentityKey, setIdentityKey, listCustomers, getCustomer, issueCustomers, createPasswordReset, getPasswordReset, recentPasswordResets, completePasswordReset,
    createSite, getSite, listSites, setSite, clearSiteDocs, addSiteDoc, deleteSite,
    createChannel, getChannel, findChannelByExternalId, listChannels, getChannelByKeyHash, rotateChannelKey, deleteChannel, touchChannel, getChannelConversation, linkChannelConversation,
    analyticsSummary, analyticsTimeseries, eraseCustomer, purgeOlderThan,
  };
};

module.exports = { createRepo, chunkText, fingerprint, DEFAULT_SETTINGS };
