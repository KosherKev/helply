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

module.exports = { backupDb, backupDirFor: (dbPath) => path.join(path.dirname(path.resolve(dbPath)), "backups") };
