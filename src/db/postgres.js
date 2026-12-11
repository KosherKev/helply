"use strict";
/**
 * Postgres driver (`pg`, the project's second runtime dependency). Same interface as ./sqlite.js.
 * The repository writes `?` placeholders; they are numbered ($1, $2, ...) here. Migrations live in migrations/postgres/.
 * `schema` puts everything in one schema (tests use a throwaway one per store); production leaves it unset (public).
 */
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { Pool, types } = require("pg");

// int8 (COUNT, SUM, bigserial) and numeric (AVG) arrive as strings by default; the repository expects numbers like SQLite gives.
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));

/**
 * Node gives each resolved address only 250 ms to connect before trying the next ("happy eyeballs"). A database in another region
 * (or a busy small instance) can need longer than that for the TCP handshake, and then every address "times out" and the query fails
 * with an empty AggregateError. Raise the process-wide limit; `connectionTimeoutMillis` still bounds the whole attempt.
 */
const ADDRESS_ATTEMPT_MS = 5000;
const patientConnect = () => {
  if (net.getDefaultAutoSelectFamilyAttemptTimeout?.() < ADDRESS_ATTEMPT_MS) net.setDefaultAutoSelectFamilyAttemptTimeout(ADDRESS_ATTEMPT_MS);
};

const PG_MIGRATIONS_DIR = path.join(__dirname, "..", "..", "migrations", "postgres");

const number = (sql) => { let i = 0; return sql.replace(/\bLIKE\b/g, "ILIKE").replace(/\?/g, () => `$${++i}`); }; // SQLite LIKE ignores ASCII case; ILIKE keeps that

/**
 * Pin TLS to full certificate verification. Hosted URLs say `sslmode=require`; `pg` 8 treats that as verify-full but warns that
 * `pg` 9 will weaken it. Saying verify-full keeps today's behaviour across upgrades. Other modes (disable, no-verify) are left alone.
 */
const strictTls = (url) => url.replace(/([?&]sslmode=)(?:require|prefer|verify-ca)(?=&|$)/, "$1verify-full");

/** Settings that suit one small instance in front of a serverless Postgres (Neon): few connections, patient first connect, idle ones closed early. */
const poolConfig = ({ url, schema = null, max = 5 }) => ({
  connectionString: strictTls(url), max,
  connectionTimeoutMillis: 20_000, // a suspended Neon compute needs a few seconds to wake; never wait forever
  idleTimeoutMillis: 10_000, // close idle clients long before the server suspends them
  keepAlive: true, allowExitOnIdle: true,
  ...(schema ? { options: `-c search_path=${schema}` } : {}), // tests only; transaction-mode poolers reject this startup option
});

const postgresDriver = ({ url, schema = null, max, poolOptions = {} }) => {
  if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("invalid schema name");
  patientConnect();
  const pool = new Pool({ ...poolConfig({ url, schema, max }), ...poolOptions });
  pool.on("error", (e) => console.warn(`[helply] postgres pool error: ${e.message}`)); // idle clients can be dropped by the server (Neon scales to zero)
  const run = (c) => ({
    all: async (sql, args = []) => (await c.query(number(sql), args)).rows,
    get: async (sql, args = []) => (await c.query(number(sql), args)).rows[0],
    run: async (sql, args = []) => ({ changes: (await c.query(number(sql), args)).rowCount }),
  });
  const base = run(pool);
  /**
   * One transaction holding a transaction-scoped advisory lock, so two instances booting at once cannot both migrate.
   * A session-level lock would be wrong here: behind a transaction-mode pooler (Neon's `-pooler` host) the unlock can land on
   * another server connection and leave the lock held, hanging every later boot.
   */
  const migrate = async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(727274)");
      if (schema) await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
      const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
      for (const f of fs.readdirSync(PG_MIGRATIONS_DIR).filter((n) => n.endsWith(".sql")).sort()) {
        if (done.has(f)) continue;
        await client.query(fs.readFileSync(path.join(PG_MIGRATIONS_DIR, f), "utf8"));
        await client.query("INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)", [f, new Date().toISOString()]);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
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

module.exports = { postgresDriver, poolConfig, strictTls, PG_MIGRATIONS_DIR };
