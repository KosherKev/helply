-- Helply Postgres schema: the five SQLite migrations (001 to 005) folded into one. Keep in step with ../*.sql (test/schema-parity.test.js checks it).
-- Differences from SQLite: BIGSERIAL for seq/id counters; the audit triggers are plpgsql; everything else is deliberately identical (TEXT ISO timestamps, INTEGER flags, TEXT json).
-- Helply v1.1 schema. Every tenant table carries workspace_id; repositories require it.

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL UNIQUE,            -- publishable key for anonymous (knowledge-only) widget calls
  identity_secret_enc TEXT,                   -- AES-256-GCM; signs customer tokens
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,                -- scrypt$N$salt$hash
  name TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE memberships (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','agent')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','agent')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,            -- SHA-256 of the opaque bearer token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,                       -- comma separated
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE log_sources (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,                  -- AES-256-GCM
  service TEXT NOT NULL,
  user_id_field TEXT NOT NULL DEFAULT 'metadata.userId',
  updated_at TEXT NOT NULL
);

CREATE TABLE conversations (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  customer_id TEXT,                           -- verified customer id, or NULL when anonymous
  customer_name TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'ai' CHECK (status IN ('ai','needs_human','human','resolved')),
  handed_off INTEGER NOT NULL DEFAULT 0,
  assignee_id TEXT,
  first_response_ms INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX conversations_ws ON conversations(workspace_id, seq);

CREATE TABLE messages (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('customer','ai','agent')),
  text TEXT NOT NULL,                         -- in the customer's language
  text_english TEXT,
  language TEXT,
  intent TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','pending_review','rejected')),
  review_recommended INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT,                             -- understanding, roundTrip, evidence, rootCause, trace
  author_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX messages_conv ON messages(workspace_id, conversation_id, seq);

CREATE TABLE tickets (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL,                           -- "T-0001", unique per workspace
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','needs_human','resolved')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assignee_id TEXT,
  title TEXT NOT NULL,
  user_id TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  customer_message TEXT NOT NULL DEFAULT '',
  reply_english TEXT NOT NULL DEFAULT '',
  root_cause_json TEXT,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  fingerprint TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, id)
);
CREATE INDEX tickets_ws ON tickets(workspace_id, seq);

CREATE TABLE ticket_notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL,
  author_id TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE knowledge_docs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE knowledge_chunks (
  id BIGSERIAL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL REFERENCES knowledge_docs(id) ON DELETE CASCADE,
  text TEXT NOT NULL
);
CREATE INDEX knowledge_chunks_ws ON knowledge_chunks(workspace_id);

CREATE TABLE audit_events (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL,                   -- user | api_key | system | customer
  actor_id TEXT,
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX audit_ws ON audit_events(workspace_id, seq);
-- Audit events are immutable.

CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  events TEXT NOT NULL,                       -- comma separated
  secret_enc TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE webhook_deliveries (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  webhook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','delivered','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  response_status INTEGER,
  error TEXT,
  created_at TEXT NOT NULL
);
-- Chat channels (ChatFlow) and the mapping from a channel's own conversation ids to Helply conversations.

CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('chatflow')),
  label TEXT NOT NULL,
  external_id TEXT NOT NULL,                  -- e.g. the ChatFlow widget id
  key_hash TEXT NOT NULL UNIQUE,              -- SHA-256 of the relay key (hr_live_...), never the key itself
  key_prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','connected','error')),
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (kind, external_id)                  -- one workspace per ChatFlow property
);
CREATE INDEX channels_ws ON channels(workspace_id);

CREATE TABLE channel_conversations (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  external_conversation_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  external_visitor_id TEXT,
  customer_id TEXT,                           -- informational identity link; no log lookup ever uses it
  created_at TEXT NOT NULL,
  PRIMARY KEY (channel_id, external_conversation_id)
);
CREATE INDEX channel_conversations_conv ON channel_conversations(workspace_id, conversation_id);
-- Business details, FAQ, onboarding state, and a flag that keeps test conversations out of lists and analytics.

CREATE TABLE business_profiles (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  website TEXT,
  hours TEXT,
  timezone TEXT NOT NULL DEFAULT 'Africa/Accra',
  contact_email TEXT,
  contact_phone TEXT,
  languages_json TEXT NOT NULL DEFAULT '["en"]',
  tone TEXT NOT NULL DEFAULT 'friendly' CHECK (tone IN ('friendly','formal','concise')),
  escalation_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE faqs (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  tags_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import','gap')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX faqs_ws ON faqs(workspace_id, seq);

-- What the onboarding checklist needs to remember that cannot be recomputed from other tables.
CREATE TABLE onboarding_state (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  log_test_at TEXT,
  log_test_ok INTEGER,                        -- the last log source test passed completely
  log_test_has_user_id INTEGER,               -- ...and found metadata.userId on real rows
  test_ran_at TEXT,
  test_ok INTEGER,                            -- the last "test as a customer" produced a verified, error-free answer
  updated_at TEXT NOT NULL
);

ALTER TABLE conversations ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;
CREATE TABLE issue_state (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','fixed','wont_fix')),
  assignee_id TEXT,
  fixed_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, fingerprint)
);

CREATE TABLE playbooks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  error_code TEXT NOT NULL,
  path_pattern TEXT,
  title TEXT NOT NULL,
  customer_wording TEXT NOT NULL,
  internal_note TEXT,
  owner_team TEXT,
  severity TEXT NOT NULL DEFAULT 'normal' CHECK (severity IN ('low','normal','high')),
  always_handoff INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX playbooks_ws ON playbooks(workspace_id, error_code);

CREATE TABLE handoff_rules (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  rules_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE knowledge_gaps (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  cluster_key TEXT NOT NULL,
  question TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  conversations_json TEXT NOT NULL DEFAULT '[]',
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE INDEX knowledge_gaps_ws ON knowledge_gaps(workspace_id, status, last_seen);

CREATE TABLE message_feedback (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('good','bad')),
  reason TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
ALTER TABLE workspaces ADD COLUMN identity_mode TEXT NOT NULL DEFAULT 'shared_secret' CHECK (identity_mode IN ('shared_secret','public_key'));
ALTER TABLE workspaces ADD COLUMN identity_alg TEXT NOT NULL DEFAULT 'HS256';
ALTER TABLE workspaces ADD COLUMN identity_kid TEXT;
ALTER TABLE workspaces ADD COLUMN identity_public_pem TEXT;

CREATE TABLE password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE knowledge_sites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','crawling','ready','failed')),
  pages INTEGER NOT NULL DEFAULT 0,
  last_indexed_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX knowledge_sites_ws ON knowledge_sites(workspace_id);
ALTER TABLE knowledge_docs ADD COLUMN site_id TEXT;

CREATE FUNCTION helply_audit_immutable() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'audit events are immutable'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events FOR EACH ROW EXECUTE FUNCTION helply_audit_immutable();
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION helply_audit_immutable();
