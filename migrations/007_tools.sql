-- Read-only diagnostic tools (docs/TOOL_CONTRACT.md v1.0). Per-workspace registry, signing keys and an append-only call audit.
CREATE TABLE tool_products (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  product TEXT NOT NULL,
  base_url TEXT NOT NULL,
  credential_enc TEXT NOT NULL,               -- AES-256-GCM; the read-only Bearer service credential
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, product)
);

CREATE TABLE tool_registry (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                         -- product.tool_name
  product TEXT NOT NULL,
  tier TEXT NOT NULL,                         -- declared by the product
  tier_floor TEXT,                            -- raised by a Helply admin; never lowers the declared tier
  manifest_json TEXT NOT NULL,                -- the tool entry as last fetched
  manifest_hash TEXT NOT NULL,                -- sha256 of its RFC 8785 form, as last fetched
  approved_hash TEXT,                         -- the hash an admin approved; the tool runs only while it equals manifest_hash
  enabled INTEGER NOT NULL DEFAULT 0,         -- default off
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, name)
);

CREATE TABLE tool_keys (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kid TEXT NOT NULL,
  public_key_pem TEXT NOT NULL,
  private_key_enc TEXT NOT NULL,              -- AES-256-GCM (src/security/crypto.js)
  status TEXT NOT NULL CHECK (status IN ('pending','active','retiring')),
  created_at TEXT NOT NULL,
  retire_at TEXT,                             -- set when retiring: at most 24 hours after the new key went active
  PRIMARY KEY (workspace_id, kid)
);

CREATE TABLE tool_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id TEXT,
  customer_ref TEXT,                          -- sha256 of the verified customer id; never the id itself
  tool TEXT NOT NULL,
  tier TEXT,
  round INTEGER NOT NULL DEFAULT 0,
  args_sha256 TEXT,
  status TEXT NOT NULL,                       -- found | none_found | partial | refused | error
  refusal TEXT,                               -- step_up_required, invalid_arguments, budget_exceeded, ...
  rows_returned INTEGER NOT NULL DEFAULT 0,
  rows_dropped INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  request_id TEXT,                            -- the model request id, when the planner gives one
  kid TEXT,
  jti TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX tool_audit_conv ON tool_audit(workspace_id, conversation_id);
CREATE INDEX tool_audit_customer ON tool_audit(workspace_id, customer_ref, created_at);
-- Audit rows are never updated or deleted by any code path.
