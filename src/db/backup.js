"use strict";
/** Consistent online backups of the SQLite file (VACUUM INTO), pruned by age. Works on any host, no Docker needed. */
const fs = require("node:fs");
const path = require("node:path");

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");

/** Writes `<dir>/helply-<stamp>.db`, removes `helply-*.db` older than `keepDays`, returns the new file path. */
const backupDb = (db, dir, { keepDays = 7, now = new Date() } = {}) => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `helply-${stamp(now)}.db`);
  if (fs.existsSync(file)) return file; // one per second is plenty
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const cutoff = now.getTime() - keepDays * 86_400_000;
  for (const f of fs.readdirSync(dir)) {
    if (!/^helply-.*\.db$/.test(f)) continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
  }
  return file;
};

/** Connection settings as PG* variables, so the password never appears on a command line (visible in `ps`). */
const pgEnv = (url) => {
  const u = new URL(url);
  return {
    // pg_dump needs a real session, so it uses Neon's direct host rather than the pooler.
    PGHOST: u.hostname.replace(/-pooler(?=\.)/, ""), PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGSSLMODE: u.searchParams.get("sslmode") || (/^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? "prefer" : "require"),
  };
};

/** Postgres backup with pg_dump (custom format; restore with pg_restore). Same pruning as the SQLite backups. Needs pg_dump on the PATH. */
const backupPostgres = (url, dir, { keepDays = 7, now = new Date(), execFile = require("node:child_process").execFileSync } = {}) => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `helply-${stamp(now)}.dump`);
  execFile("pg_dump", ["--format=custom", "--no-owner", `--file=${file}`], { env: { ...process.env, ...pgEnv(url) }, stdio: ["ignore", "inherit", "inherit"] });
  const cutoff = now.getTime() - keepDays * 86_400_000;
  for (const f of fs.readdirSync(dir)) {
    if (!/^helply-.*\.dump$/.test(f)) continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
  }
  return file;
};

module.exports = { backupDb, backupPostgres, pgEnv, backupDirFor: (dbPath) => path.join(path.dirname(path.resolve(dbPath)), "backups") };
