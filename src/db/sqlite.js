"use strict";
/**
 * SQLite driver (node:sqlite). Implements the small async driver interface the repository is written against:
 *   { dialect, all(sql, args) -> rows, get(sql, args) -> row|undefined, run(sql, args) -> { changes },
 *     tx(fn(t)) -> result (t has all/get/run, commits on return, rolls back on throw),
 *     jsonText(col, key), groupConcat(expr, distinct), isUniqueViolation(err), close() }
 * SQL uses `?` placeholders. The calls are synchronous underneath; the wrapper only makes them awaitable.
 */
const sqliteDriver = (db) => {
  let txActive = null; // while a transaction is open, other statements wait so they cannot join it
  const wait = async () => { while (txActive) await txActive; };
  const exec = {
    all: (sql, args = []) => db.prepare(sql).all(...args),
    get: (sql, args = []) => db.prepare(sql).get(...args),
    run: (sql, args = []) => ({ changes: Number(db.prepare(sql).run(...args).changes) }),
  };
  const guarded = (name) => async (sql, args) => { await wait(); return exec[name](sql, args); };
  return {
    dialect: "sqlite",
    raw: db, // for backups (VACUUM INTO) and tests that need the file handle
    all: guarded("all"), get: guarded("get"), run: guarded("run"),
    async tx(fn) {
      await wait();
      let release;
      txActive = new Promise((r) => { release = r; });
      db.exec("BEGIN");
      try {
        const out = await fn({ all: async (s, a) => exec.all(s, a), get: async (s, a) => exec.get(s, a), run: async (s, a) => exec.run(s, a) });
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      } finally {
        txActive = null;
        release();
      }
    },
    jsonText: (col, key) => `json_extract(${col}, '$.${key}')`,
    groupConcat: (expr, distinct = false) => `GROUP_CONCAT(${distinct ? "DISTINCT " : ""}${expr})`,
    isUniqueViolation: (err) => /UNIQUE constraint failed/i.test(String(err?.message)),
    close: async () => { try { db.close(); } catch { /* already closed */ } },
  };
};

module.exports = { sqliteDriver };
