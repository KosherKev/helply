"use strict";
/**
 * Child process for test/e2e/texify.js: serves Texify's Express app (NOT its server.js: no workers, no health checks) on 127.0.0.1.
 * It refuses unless MONGODB_URI is a local helply_local* database (Texify's own guard), so it can never reach a production database.
 * The parent starts it with cwd set to an empty directory, so Texify's `dotenv` finds no .env file.
 */
const path = require("node:path");
if (process.env.NODE_TEST_CONTEXT) process.exit(0); // `node --test` runs every file under test/; this is a helper child, not a test

const main = async () => {
  const dir = process.env.TEXIFY_DIR;
  const port = Number(process.env.PORT);
  if (!dir || !Number.isInteger(port)) throw new Error("TEXIFY_DIR and PORT are required");
  const { assertLocalUri } = require(path.join(dir, "scripts", "seedHelplyLocal.js"));
  assertLocalUri(process.env.MONGODB_URI); // throws before anything of Texify is loaded
  const mongoose = require(path.join(dir, "node_modules", "mongoose"));
  const app = require(path.join(dir, "src", "app"));
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  const server = app.listen(port, "127.0.0.1", () => process.stdout.write("READY\n"));
  const stop = async () => { server.close(); await mongoose.disconnect().catch(() => {}); process.exit(0); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
};

main().catch((e) => { process.stderr.write(`launcher: ${e.message}\n`); process.exit(1); });
