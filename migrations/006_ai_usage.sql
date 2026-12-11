-- Daily AI use per workspace (UTC day). The caps in src/budget.js are enforced against these rows.
CREATE TABLE ai_usage (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  units INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, day)
);
