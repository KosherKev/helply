"use strict";
/** Child process for test/e2e/texify.js: prints the raw ids of the seeded org B message and an org A message (read-only; the seed does not print them). */
const path = require("node:path");
if (process.env.NODE_TEST_CONTEXT) process.exit(0); // `node --test` runs every file under test/; this is a helper child, not a test

const main = async () => {
  const dir = process.env.TEXIFY_DIR;
  const { assertLocalUri } = require(path.join(dir, "scripts", "seedHelplyLocal.js"));
  assertLocalUri(process.env.MONGODB_URI);
  const mongoose = require(path.join(dir, "node_modules", "mongoose"));
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  if (process.argv[2] === "replay-indexes") { // diagnostic: is the unique index on jti there?
    const idx = await mongoose.connection.db.collection("helplyreplays").indexes().catch(() => []);
    process.stdout.write(`${JSON.stringify(idx.map((i) => ({ key: Object.keys(i.key).join(), unique: i.unique === true })))}\n`);
    return mongoose.disconnect();
  }
  const col = mongoose.connection.db.collection("messages");
  const b = await col.findOne({ senderId: "LocalB" }, { projection: { _id: 1 } });
  const a = await col.findOne({ senderId: "LocalA", status: "failed" }, { projection: { _id: 1 } });
  process.stdout.write(`${JSON.stringify({ orgBMessageId: String(b._id), orgAFailedMessageId: String(a._id) })}\n`);
  await mongoose.disconnect();
};
main().catch((e) => { process.stderr.write(`ids: ${e.message}\n`); process.exit(1); });
