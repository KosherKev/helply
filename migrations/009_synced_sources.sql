-- Documents pushed by a ChatFlow channel (docs/CHATFLOW_CONTENT_SYNC_DESIGN.md). NULL channel_id = added in Helply or crawled.
-- updated_at is the time of the last change a sync made.
ALTER TABLE knowledge_docs ADD COLUMN channel_id TEXT;
ALTER TABLE knowledge_docs ADD COLUMN source_id TEXT;
ALTER TABLE knowledge_docs ADD COLUMN source_kind TEXT;
ALTER TABLE knowledge_docs ADD COLUMN source_url TEXT;
ALTER TABLE knowledge_docs ADD COLUMN source_chars INTEGER;
CREATE UNIQUE INDEX knowledge_docs_source ON knowledge_docs(workspace_id, channel_id, source_id);
