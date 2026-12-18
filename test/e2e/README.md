# Local end-to-end: Helply's executor against the real Texify tool route

`npm run test:e2e:texify` runs Helply's tool executor (no planner) against Texify's real `/helply/v1/tools` route and customer-token route, on a throw-away local database. It is **not** part of `npm test`: it needs a local `mongod` and a Texify checkout, and it skips with a message (exit 0) when either is absent.

## What it does
1. Checks preconditions: `mongod` on the PATH (or `HELPLY_E2E_MONGOD`), a Texify checkout with `scripts/seedHelplyLocal.js`, `src/app.js` and installed `node_modules` (default `~/Documents/GitHub/Texify/api-feat-helply-customer-token`, override with `HELPLY_E2E_TEXIFY_DIR`). The database URI is always `mongodb://127.0.0.1:<free port>/helply_local_e2e`, checked with Texify's own `assertLocalUri`, and the run refuses (exit 2) on anything else.
2. Starts its own `mongod` (temp data dir, `127.0.0.1` only), then runs Texify's seed script as a child process with a scratch environment (no `MONGODB_URI`, nothing inherited but `PATH`). Only the printed user ids and session tokens are kept, in memory.
3. Boots an in-memory Helply (the `test/_helpers.js` harness), creates and activates a signing key through `/v1/tools/keys`, and starts Texify's Express app (`texify-launcher.js`, not Texify's `server.js`, so no workers or health checks) on a free port with `HELPLY_*` set to the key, a random service credential and the workspace's own identity secret and id. The child's working directory is an empty folder, so Texify's `dotenv` cannot find a `.env`.
4. Connects through the real `POST /v1/tools/products`, approves the five tools, mints customer tokens with Texify's `POST /api/v3/app/support/helply-token`, verifies them with Helply, and calls each tool through the executor as the four seeded users. It also sends hand-signed requests straight to Texify (S0 with a customer assertion, a tampered assertion, changed arguments, a replayed `jti`, a wrong credential).
5. Prints a PASS/FAIL table and exits 1 on any failure. Every process it started is stopped and the temp folder is removed, also on failure.

Secrets (the seed JWT secret, the service credential, Helply's identity secret) are generated per run, kept in memory, and never printed. `HELPLY_E2E_TMP` picks the parent of the temp folder. `HELPLY_E2E_SHOW=1` prints one set of evidence facts (seeded fixture data only).

## Current findings (rows prefixed FINDING, or listed in PROGRESS)
See PROGRESS KL-94 to KL-96. The run is expected to show them until the package and Texify change:
- the package's manifest has enum strings without `maxLength` (Helply's lint, per contract section 4 rule 2, refuses it; the script then patches the manifest in flight so the rest can run);
- a job stuck in `processing` reads `pending` with `age_minutes` counted from creation;
- Texify's replay store can accept a replay on a fresh database (unique index built lazily), so that row is intermittent.
