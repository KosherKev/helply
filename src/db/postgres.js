"use strict";
/**
 * Postgres driver (`pg`, the project's second runtime dependency). Same interface as ./sqlite.js.
 * The repository writes `?` placeholders; they are numbered ($1, $2, ...) here. Migrations live in migrations/postgres/.
 * `schema` puts everything in one schema (tests use a throwaway one per store); production leaves it unset (public).
 */
const fs = require("node:fs");
const path = require("node:path");
const { Pool, types } = require("pg");

// int8 (COUNT, SUM, bigserial) and numeric (AVG) arrive as strings by default; the repository expects numbers like SQLite gives.
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));

const PG_MIGRATIONS_DIR = path.join(__dirname, "..", "..", "migrations", "postgres");

const number = (sql) => { let i = 0; return sql.replace(/\bLIKE\b/g, "ILIKE").replace(/\?/g, () => `$${++i}`); }; // SQLite LIKE ignores ASCII case; ILIKE keeps that

const postgresDriver = ({ url, schema = null, max = 5, poolOptions = {} }) => {
  if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("invalid schema name");
  const pool = new Pool({ connectionString: url, max, idleTimeoutMillis: 10_000, allowExitOnIdle: true, ...(schema ? { options: `-c search_path=${schema}` } : {}), ...poolOptions });
  pool.on("error", (e) => console.warn(`[helply] postgres pool error: ${e.message}`)); // idle clients can be dropped by the server (Neon scales to zero)
  const run = (c) => ({
    all: async (sql, args = []) => (await c.query(number(sql), args)).rows,
    get: async (sql, args = []) => (await c.query(number(sql), args)).rows[0],
    run: async (sql, args = []) => ({ changes: (await c.query(number(sql), args)).rowCount }),
  });
  const base = run(pool);
  const migrate = async () => {
    const client = await pool.connect();
    try {
      if (schema) await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await client.query("SELECT pg_advisory_lock(727274)"); // two instances booting at once must not both migrate
      await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
      const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
      for (const f of fs.readdirSync(PG_MIGRATIONS_DIR).filter((n) => n.endsWith(".sql")).sort()) {
        if (done.has(f)) continue;
        await client.query("BEGIN");
        try {
          await client.query(fs.readFileSync(path.join(PG_MIGRATIONS_DIR, f), "utf8"));
          await client.query("INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)", [f, new Date().toISOString()]);
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        }
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock(727274)").catch(() => {});
      client.release();
    }
  };
  return {
    dialect: "postgres",
    schema,
    pool,
    migrate,
    ...base,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(run(client));
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    jsonText: (col, key) => `(${col}::jsonb ->> '${key}')`,
    groupConcat: (expr, distinct = false) => `string_agg(${distinct ? "DISTINCT " : ""}${expr}, ',')`,
    isUniqueViolation: (err) => err?.code === "23505",
    close: () => pool.end().catch(() => {}),
  };
};

module.exports = { postgresDriver, PG_MIGRATIONS_DIR };
