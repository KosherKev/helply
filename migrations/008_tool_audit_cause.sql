-- Closed failure cause for a failed adapter call (docs/TOOL_CONTRACT.md section 11): adapter_threw, adapter_timeout, adapter_bad_result, adapter_http_error, adapter_unreachable. Never message text.
ALTER TABLE tool_audit ADD COLUMN failure_cause TEXT;
