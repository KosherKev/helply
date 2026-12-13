"use strict";
/**
 * One-off copy of a SQLite database into an (empty) Postgres database, used when moving a deployment from the SQLite file to Postgres.
 * Same table names and columns on both sides (see migrations/postgres/001_schema.sql), so rows are copied as they are.
 * Everything happens in ONE transaction: either the whole copy lands or nothing does. The source is only read.
 */
const ORDER = [
  "workspaces", "users", "memberships", "invitations", "sessions", "api_keys", "log_sources", "conversations", "messages", "tickets", "ticket_notes",
  "knowledge_docs", "knowledge_chunks", "audit_events", "webhooks", "webhook_deliveries", "channels", "channel_conversations", "business_profiles", "faqs",
  "onboarding_state", "issue_state", "playbooks", "handoff_rules", "knowledge_gaps", "message_feedback", "password_resets", "knowledge_sites", "ai_usage",
  "tool_products", "tool_registry", "tool_keys", "tool_audit",
];
const SERIAL = { conversations: "seq", messages: "seq", tickets: "seq", audit_events: "seq", webhook_deliveries: "seq", faqs: "seq", knowledge_chunks: "id", tool_audit: "seq" };
const CHUNK = 200;

/** @returns {Promise<Array<{table:string, source:number, copied:number}>>} */
const copySqliteToPostgres = async ({ sqlite, pg, replace = false, dryRun = false, log = () => {} }) => {
  const have = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const tables = ORDER.filter((t) => have.has(t));
  const unknown = [...have].filter((t) => !ORDER.includes(t) && !t.startsWith("sqlite_") && t !== "schema_migrations");
  if (unknown.length) throw new Error(`source has tables this script does not know (${unknown.join(", ")}); add them to src/db/copy.js and migrations/postgres/ first`);

  const existing = [];
  for (const t of tables) existing.push([t, (await pg.get(`SELECT COUNT(*) AS n FROM ${t}`, [])).n]);
  const nonEmpty = existing.filter(([, n]) => n > 0).map(([t, n]) => `${t}=${n}`);
  if (nonEmpty.length && !replace) throw new Error(`the Postgres database is not empty (${nonEmpty.join(", ")}). Re-run with --replace to wipe it first.`);

  const report = tables.map((t) => ({ table: t, source: sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, copied: 0 }));
  if (dryRun) return report;

  await pg.tx(async (tx) => {
    if (replace) await tx.run(`TRUNCATE ${[...tables].reverse().join(", ")} RESTART IDENTITY CASCADE`, []);
    for (const row of report) {
      const cols = sqlite.prepare(`PRAGMA table_info(${row.table})`).all().map((c) => c.name);
      const sql = `INSERT INTO ${row.table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
      const rows = sqlite.prepare(`SELECT ${cols.join(", ")} FROM ${row.table}`).all();
      for (let i = 0; i < rows.length; i += CHUNK) {
        for (const r of rows.slice(i, i + CHUNK)) await tx.run(sql, cols.map((c) => (r[c] === undefined ? null : r[c])));
      }
      row.copied = rows.length;
      const serial = SERIAL[row.table];
      if (serial) await tx.run(`SELECT setval(pg_get_serial_sequence('${row.table}', '${serial}'), GREATEST((SELECT COALESCE(MAX(${serial}), 0) FROM ${row.table}), 1), (SELECT COUNT(*) > 0 FROM ${row.table}))`, []);
      log(`${row.table}: ${rows.length}`);
    }
    // Verify inside the transaction, so a short copy rolls back instead of landing.
    for (const row of report) {
      const n = (await tx.get(`SELECT COUNT(*) AS n FROM ${row.table}`, [])).n;
      if (n !== row.source) throw new Error(`${row.table}: copied ${n} of ${row.source} rows`);
    }
  });
  return report;
};

module.exports = { copySqliteToPostgres, ORDER };
