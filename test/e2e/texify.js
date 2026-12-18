#!/usr/bin/env node
"use strict";
/**
 * Local end-to-end run of Helply's tool executor against the REAL Texify tool route (no planner, nothing production).
 * See test/e2e/README.md. Not part of `npm test`: `npm run test:e2e:texify`.
 *
 * Safety: it starts its own throw-away mongod on 127.0.0.1, only ever hands Texify a `mongodb://127.0.0.1:<port>/helply_local_*` URI,
 * never reads, prints or copies any .env file, and never prints a generated secret. It stops only the processes it started.
 */
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const TEXIFY_DIR = process.env.HELPLY_E2E_TEXIFY_DIR || path.join(os.homedir(), "Documents", "GitHub", "Texify", "api-feat-helply-customer-token");
const MONGOD = process.env.HELPLY_E2E_MONGOD || "mongod";
const DB_NAME = "helply_local_e2e";
const here = __dirname;

const skip = (why) => { process.stdout.write(`SKIPPED: ${why}\n`); process.exit(0); };
// `node --test` runs every file under test/, so when it is the one running this file, do nothing.
if (process.env.NODE_TEST_CONTEXT) skip("end-to-end script: run it with npm run test:e2e:texify (it is not part of npm test)");
const refuse = (why) => { process.stderr.write(`REFUSED: ${why}\n`); process.exit(2); };

// ── Preconditions ───────────────────────────────────────────────────────────────
const seedPath = path.join(TEXIFY_DIR, "scripts", "seedHelplyLocal.js");
if (!fs.existsSync(seedPath) || !fs.existsSync(path.join(TEXIFY_DIR, "src", "app.js")) || !fs.existsSync(path.join(TEXIFY_DIR, "node_modules", "mongoose"))) {
  skip(`no usable Texify checkout at ${TEXIFY_DIR} (needs scripts/seedHelplyLocal.js, src/app.js and installed node_modules). Set HELPLY_E2E_TEXIFY_DIR.`);
}
const mongodProbe = spawnSync(MONGOD, ["--version"], { encoding: "utf8" });
if (mongodProbe.error || mongodProbe.status !== 0) skip(`no local mongod found (tried "${MONGOD}"). Install MongoDB or set HELPLY_E2E_MONGOD.`);
const { assertLocalUri } = require(seedPath); // Texify's own guard: single localhost host, no credentials, database name helply_local*

const children = [];
let tmp = null;
const cleanup = async () => {
  for (const c of children.splice(0)) {
    if (c.exitCode === null && c.signalCode === null) {
      c.kill("SIGTERM");
      await new Promise((r) => { const t = setTimeout(() => { c.kill("SIGKILL"); r(); }, 4000); c.once("exit", () => { clearTimeout(t); r(); }); });
    }
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
};

const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); s.on("error", reject); });
const waitPort = async (port, ms = 20000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); r(true); }); s.on("error", () => r(false)); });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`nothing listening on ${port}`);
};
/** Runs a child, returns its stdout. The env is built from scratch: nothing of this shell (and no MONGODB_URI) is inherited. */
const run = (file, args, env, cwd) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, [file, ...args], { env: { PATH: process.env.PATH, ...env }, cwd, stdio: ["ignore", "pipe", "pipe"] });
  children.push(c);
  let out = ""; let err = "";
  c.stdout.on("data", (d) => { out += d; });
  c.stderr.on("data", (d) => { err += d; });
  c.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(file)} exited ${code}: ${err.split("\n")[0].slice(0, 200)}`))));
});

const results = [];
const rec = (name, pass, expected, actual, wrong = "") => { results.push({ name, pass: Boolean(pass), expected, actual, wrong }); };
const uid = (() => { let n = 0; return (p) => `${p}_${Date.now().toString(36)}_${(n += 1)}`; })();

const main = async () => {
  tmp = fs.mkdtempSync(path.join(process.env.HELPLY_E2E_TMP || os.tmpdir(), "helply-e2e-"));
  const emptyCwd = path.join(tmp, "cwd");
  fs.mkdirSync(emptyCwd);

  // ── 1. A throw-away local mongod ──────────────────────────────────────────────
  const mongoPort = await freePort();
  const mongoUri = `mongodb://127.0.0.1:${mongoPort}/${DB_NAME}`;
  assertLocalUri(mongoUri);
  const dbpath = path.join(tmp, "db");
  fs.mkdirSync(dbpath);
  const mongod = spawn(MONGOD, ["--dbpath", dbpath, "--bind_ip", "127.0.0.1", "--port", String(mongoPort), "--nounixsocket", "--quiet"], { stdio: "ignore" });
  children.push(mongod);
  await waitPort(mongoPort);

  // ── 2. Seed it with Texify's own script (only the printed user ids and session tokens are kept, in memory) ──
  const jwtSecret = crypto.randomBytes(32).toString("hex");
  const seedOut = await run(seedPath, [], { HELPLY_LOCAL_MONGODB_URI: mongoUri, HELPLY_LOCAL_JWT_SECRET: jwtSecret, NODE_ENV: "test" }, emptyCwd);
  const users = {};
  for (const m of seedOut.matchAll(/^ {2}(org [AB] [^\n]*?) {2}userId=([0-9a-f]{24})\n {4}Bearer (\S+)/gm)) users[m[1]] = { id: m[2], session: m[3] };
  const U = { ownerA: users["org A owner"], memberOk: users["org A member WITH read_messages/read_scheduled"], memberNo: users["org A member WITHOUT permissions"], ownerB: users["org B owner"] };
  if (!Object.values(U).every(Boolean)) throw new Error("could not read the four seeded users from the seed output");
  const ids = JSON.parse((await run(path.join(here, "texify-ids.js"), [], { TEXIFY_DIR, MONGODB_URI: mongoUri }, emptyCwd)).trim());

  // ── 3. Helply, in memory, with a counting fetch so we can see whether Texify was called ──
  const { boot } = require("../_helpers");
  const { verify } = require("../../src/identity/token");
  const realFetch = globalThis.fetch;
  let texifyCalls = 0;
  // FINDING shim (see README): the package's manifest has enum strings without maxLength, which contract section 4 rule 2 and Helply's lint refuse.
  // The first connect runs unpatched and is recorded; then this shim adds maxLength to enum strings so the rest of the run can proceed.
  let patchManifest = false;
  const addMaxLength = (n) => { if (n && typeof n === "object") { if (n.type === "string" && Array.isArray(n.enum) && n.maxLength === undefined) n.maxLength = Math.max(...n.enum.map((v) => String(v).length)); Object.values(n).forEach(addMaxLength); } return n; };
  const fetchImpl = async (url, init) => {
    if (/\/helply\/v1\/tools\//.test(String(url)) && init && init.method === "POST") texifyCalls += 1;
    const res = await realFetch(url, init);
    if (patchManifest && /\/helply\/v1\/tools$/.test(String(url))) return new Response(JSON.stringify(addMaxLength(await res.json())), { status: res.status, headers: { "content-type": "application/json" } });
    return res;
  };
  const h = await boot({ overrides: { fetchImpl } });
  children.push({ exitCode: null, signalCode: null, kill: () => { h.close(); }, once: (e, f) => f() }); // closed by cleanup
  const o = await h.register("E2E");
  const ws = o.ws;
  const secret = h.ctx.identitySecret(await h.repo.getWorkspace(ws));
  const adm = (p, method = "GET", body) => h.call(p, { method, token: o.token, body });

  // The registration steps of contract v1.0.3: create and activate a key in Helply, give its public half to the product's env.
  const k = await adm("/v1/tools/keys", "POST");
  const act = await adm(`/v1/tools/keys/${k.data.kid}/activate`, "POST");
  rec("registration: key created and activated in Helply", k.status === 201 && act.status === 200, "201 then 200", `${k.status} then ${act.status}`);

  // ── 4. Texify's API on a free localhost port ───────────────────────────────────
  const texPort = await freePort();
  const serviceToken = crypto.randomBytes(24).toString("hex");
  const texEnv = {
    TEXIFY_DIR, PORT: String(texPort), NODE_ENV: "test", MONGODB_URI: mongoUri, JWT_SECRET: jwtSecret,
    ARKESEL_API_KEY: "e2e-local-placeholder", // Texify refuses to start without one; this run never sends an SMS
    HELPLY_TOOLS_ENABLED: "true", HELPLY_SERVICE_TOKEN: serviceToken, HELPLY_KEY_ID: k.data.kid,
    HELPLY_PUBKEY_PEM: k.data.publicKeyPem.trim().replace(/\n/g, "\\n"), HELPLY_TOKEN_SECRET: secret, HELPLY_TENANT: ws,
  };
  assertLocalUri(texEnv.MONGODB_URI);
  const tex = spawn(process.execPath, [path.join(here, "texify-launcher.js")], { env: { PATH: process.env.PATH, ...texEnv }, cwd: emptyCwd, stdio: ["ignore", "pipe", "pipe"] });
  children.push(tex);
  let texErr = "";
  tex.stderr.on("data", (d) => { texErr += d; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Texify did not start: ${texErr.split("\n")[0].slice(0, 200)}`)), 30000);
    tex.stdout.on("data", (d) => { if (String(d).includes("READY")) { clearTimeout(t); resolve(); } });
    tex.on("exit", (c) => { clearTimeout(t); reject(new Error(`Texify exited ${c}: ${texErr.split("\n")[0].slice(0, 200)}`)); });
  });
  const texBase = `http://127.0.0.1:${texPort}`;

  // ── 5. Connect through the real product route and approve the five tools ───────
  const raw = await adm("/v1/tools/products", "POST", { product: "texify", baseUrl: texBase, credential: serviceToken });
  rec("FINDING connect: Texify's real manifest passes Helply's lint unpatched", raw.status === 201, "201", `${raw.status} ${raw.status === 201 ? "" : (raw.data.error && raw.data.error.message || "").slice(0, 120)}`, "package @bevingh/helply-tools 0.1.1 (enum strings without maxLength; contract section 4 rule 2 requires it)");
  patchManifest = true;
  const conn = raw.status === 201 ? raw : await adm("/v1/tools/products", "POST", { product: "texify", baseUrl: texBase, credential: serviceToken });
  rec("connect: the manifest is fetched from Texify (with the maxLength shim if needed)", conn.status === 201 && conn.data.tools.length === 5, "201 and 5 tools", `${conn.status} and ${(conn.data.tools || []).length}`);
  if (conn.status !== 201) throw new Error(`connect failed: ${JSON.stringify(conn.data).slice(0, 300)}`);
  rec("connect: no second key was created (registered key kept)", conn.data.key === undefined, "no key in the response", conn.data.key ? "a key was returned" : "none");
  let approved = 0;
  for (const t of conn.data.tools) approved += (await adm(`/v1/tools/${t.name}`, "PUT", { enabled: true, approveHash: t.manifestHash })).status === 200 ? 1 : 0;
  rec("registry: all five tools approved and enabled", approved === 5, "5", String(approved));

  // ── 6. Customer tokens minted by Texify, verified by Helply ────────────────────
  const idOf = {};
  for (const [label, user] of Object.entries(U)) {
    const r = await realFetch(`${texBase}/api/v3/app/support/helply-token`, { method: "POST", headers: { Authorization: `Bearer ${user.session}`, "Content-Type": "application/json" }, body: "{}" });
    const j = await r.json().catch(() => ({}));
    const v = j && j.data && j.data.token ? verify(j.data.token, secret) : { ok: false, reason: `http ${r.status}` };
    const wantRole = label.startsWith("owner") ? "owner" : "member";
    const okTok = v.ok && v.claims.userId === user.id && v.claims.subjectType === "user" && v.claims.role === wantRole && v.claims.tenant === ws;
    rec(`token: ${label} token from Texify verifies in Helply with subject_type user, role ${wantRole}, tenant`, okTok, `ok, ${wantRole}`, v.ok ? `${v.claims.subjectType}/${v.claims.role}` : v.reason);
    idOf[label] = v;
  }

  const exec = h.ctx.tools.executor;
  const show = process.env.HELPLY_E2E_SHOW === "1"; // prints evidence facts (not secrets) to help read a failure
  const call = async (identity, tool, args = {}) => (await exec.runRound({ workspaceId: ws, conversationId: uid("c"), identity, calls: [{ tool, args }] }))[0];
  const dump = (r) => JSON.stringify(r);
  const facts = (r) => r.evidence.map((e) => e.facts);

  // ── 7. The five tools as the seeded users ──────────────────────────────────────
  const sends = {};
  for (const label of ["ownerA", "memberOk", "memberNo", "ownerB"]) sends[label] = await call(idOf[label], "texify.get_recent_sends", { window_hours: 24, limit: 10 });
  const names = (r) => facts(r).map((f) => f.sender_name).sort().join(",");
  rec("sends: org A owner sees both org A sends and nothing of org B", sends.ownerA.status === "found" && names(sends.ownerA) === "LocalA,LocalA" && !dump(sends.ownerA).includes("LocalB"), "found, 2 rows LocalA", `${sends.ownerA.status}, ${names(sends.ownerA)}`);
  rec("sends: org A member with read_messages sees the same org A rows", names(sends.memberOk) === "LocalA,LocalA" && !dump(sends.memberOk).includes("LocalB"), "2 rows LocalA", names(sends.memberOk));
  rec("sends: org A member WITHOUT permission gets nothing", sends.memberNo.status === "none_found" && sends.memberNo.evidence.length === 0, "none_found, 0 rows", `${sends.memberNo.status}, ${sends.memberNo.evidence.length} rows`);
  rec("sends: org B owner sees only org B", names(sends.ownerB) === "LocalB" && !dump(sends.ownerB).includes("LocalA"), "1 row LocalB", names(sends.ownerB));
  const held = facts(sends.ownerA).find((f) => f.status === "failed");
  rec("sends: the held send reads failed, queued resolution, no provider text", Boolean(held) && held.resolution_status === "queued" && !/arkesel|balance too low/i.test(dump(sends.ownerA)), "failed / queued", held ? `${held.status} / ${held.resolution_status}` : "no failed row");

  const sched = {};
  for (const label of ["ownerA", "memberOk", "memberNo", "ownerB"]) sched[label] = await call(idOf[label], "texify.get_scheduled_status", { window_hours: 72, limit: 10 });
  rec("scheduled: org A owner and permitted member see the one stuck org A job", sched.ownerA.evidence.length === 1 && sched.memberOk.evidence.length === 1, "1 and 1", `${sched.ownerA.evidence.length} and ${sched.memberOk.evidence.length}`);
  const sj = sched.ownerA.evidence[0] || {};
  const lateMin = sj.facts && sj.facts.scheduled_for ? Math.round((Date.parse(sj.observed_at) - Date.parse(sj.facts.scheduled_for)) / 60000) : null;
  rec("scheduled: the stuck job's scheduled_for is passed on, so lateness can be computed", lateMin !== null && lateMin >= 170, "scheduled_for about 180 minutes before observed_at", `${lateMin} minutes`);
  rec("FINDING scheduled: a job stuck in processing for 3 hours is distinguishable from a normal pending one", sj.facts && (sj.facts.state !== "pending" || sj.age_minutes >= 170), "state not pending, or age_minutes about 180", `state ${sj.facts && sj.facts.state}, age_minutes ${sj.age_minutes}`, "contract section 8 rule 5 (age counts from creation) and Texify's mapping of processing to pending; neither the package nor Texify is clearly broken, the contract has no way to say stuck");
  rec("scheduled: the member without permission gets nothing; org B stays separate", sched.memberNo.status === "none_found" && sched.ownerB.evidence.length === 1, "none_found; org B 1 row", `${sched.memberNo.status}; org B ${sched.ownerB.evidence.length}`);

  const sender = {};
  for (const label of ["ownerA", "memberOk", "memberNo", "ownerB"]) sender[label] = await call(idOf[label], "texify.get_sender_id_status", {});
  const sn = (r) => facts(r).map((f) => `${f.name}:${f.status_class}`).sort().join(",");
  rec("sender ids: org A owner sees LocalA approved and PendingA waiting, not org B", sn(sender.ownerA) === "LocalA:approved,PendingA:waiting_provider", "LocalA:approved,PendingA:waiting_provider", sn(sender.ownerA));
  rec("sender ids: org B owner sees only LocalB", sn(sender.ownerB).startsWith("LocalB:") && !sn(sender.ownerB).includes("LocalA"), "LocalB only", sn(sender.ownerB));
  rec("sender ids: scope is the organisation, so the member without permission sees org A's list too (Texify design: no permission check)", sn(sender.memberNo) === sn(sender.ownerA), "same as owner", sn(sender.memberNo));
  const noName = await call(idOf.ownerA, "texify.get_sender_id_status", { name: "NOSUCH" });
  rec("sender ids: an unknown name is none_found with coverage", noName.status === "none_found" && Array.isArray(noName.coverage && noName.coverage.checked), "none_found + coverage", `${noName.status}`);

  const standing = {};
  for (const label of ["ownerA", "memberNo", "ownerB"]) standing[label] = await call(idOf[label], "texify.get_account_standing", {});
  const sf = (r) => (facts(r)[0] || {});
  rec("standing (S2): org A owner and member see org A balance 50 and active state", sf(standing.ownerA).sms_balance === 50 && sf(standing.memberNo).sms_balance === 50 && sf(standing.ownerA).account_state === "active", "50, 50, active", `${sf(standing.ownerA).sms_balance}, ${sf(standing.memberNo).sms_balance}, ${sf(standing.ownerA).account_state}`);

  if (show) process.stdout.write(`${JSON.stringify({ sends: sends.ownerA, sched: sched.ownerA, sender: sender.ownerA, standing: standing.ownerA }, null, 1)}\n`);

  // ── 8. Existence: a foreign id and a missing id must be byte-identical ─────────
  const strip = (r) => JSON.stringify(r, (k, v) => (k === "as_of" || k === "observed_at" ? undefined : v));
  const foreign = await call(idOf.ownerA, "texify.get_recent_sends", { window_hours: 72, message_id: ids.orgBMessageId });
  const missing = await call(idOf.ownerA, "texify.get_recent_sends", { window_hours: 72, message_id: "0123456789abcdef01234567" });
  const own = await call(idOf.ownerA, "texify.get_recent_sends", { window_hours: 72, message_id: ids.orgAFailedMessageId });
  rec("existence: another org's message id and a missing id give byte-identical none_found", foreign.status === "none_found" && strip(foreign) === strip(missing), "identical", strip(foreign) === strip(missing) ? "identical" : "DIFFER");
  rec("existence: the answer never echoes the id", !dump(foreign).includes(ids.orgBMessageId), "no id in answer", "checked");
  rec("existence: the org's own id is found", own.status === "found" && own.evidence.length === 1, "found, 1 row", `${own.status}, ${own.evidence.length}`);

  // ── 9. S0 and the anonymous assertion ──────────────────────────────────────────
  const plat = await call(idOf.ownerA, "texify.get_platform_status", {});
  const platAnon = await call(null, "texify.get_platform_status", {});
  const pf = facts(plat)[0] || {};
  rec("platform status (S0): works for a verified customer, signed anonymous", plat.status === "found" && pf.sms_sending === "held" && pf.kind === "sending_held", "found, held / sending_held", `${plat.status}, ${pf.sms_sending} / ${pf.kind}`);
  rec("platform status (S0): works for an unverified visitor", platAnon.status === "found", "found", platAnon.status);
  rec("platform status (S0): no vendor name or alert text reaches the output", !/arkesel|fixture|balance too low/i.test(dump(plat)), "none of them", "checked");

  const key = await h.ctx.tools.keyring.signingKey(ws);
  const sign = (over = {}) => h.ctx.tools.keyring.signAssertion(key, { product: "texify", sub: U.ownerA.id, subjectType: "user", role: "owner", sessionIat: Math.floor(Date.now() / 1000), ws, conv: uid("direct"), tool: "texify.get_recent_sends", args: { window_hours: 24 }, tierOk: "S1", ...over });
  const post = async (tool, a, args, auth = `Bearer ${serviceToken}`) => realFetch(`${texBase}/helply/v1/tools/${tool}`, { method: "POST", headers: { Authorization: auth, "X-Helply-Assertion": a.jwt, "Content-Type": "application/json" }, body: JSON.stringify({ args }) });
  const s0Customer = await post("texify.get_platform_status", sign({ tool: "texify.get_platform_status", args: {}, tierOk: "S0" }), {});
  rec("S0 with a verified-customer assertion is refused by Texify", s0Customer.status === 403, "403", String(s0Customer.status));
  const anonOk = await post("texify.get_platform_status", sign({ tool: "texify.get_platform_status", args: {}, tierOk: "S0", sub: "anonymous", subjectType: "anonymous", role: "anonymous" }), {});
  rec("S0 with the anonymous assertion is accepted by Texify", anonOk.status === 200, "200", String(anonOk.status));
  const anonS1 = await post("texify.get_recent_sends", sign({ sub: "anonymous", subjectType: "anonymous", role: "anonymous", tierOk: "S0" }), { window_hours: 24 });
  rec("an anonymous assertion on an S1 tool is refused by Texify", anonS1.status >= 400 && anonS1.status < 500, "4xx", String(anonS1.status));

  // ── 10. Stale session, tampering, replay ───────────────────────────────────────
  const before = texifyCalls;
  const stale = { ok: true, claims: { ...idOf.ownerA.claims, iat: Math.floor(Date.now() / 1000) - 31 * 60 } };
  const staleR = await call(stale, "texify.get_account_standing", {});
  rec("stale S2 token (31 minutes) gives step_up_required and Texify is not called", staleR.refusal === "step_up_required" && staleR.detail && staleR.detail.reason === "session_too_old" && texifyCalls === before, "step_up_required, 0 calls", `${staleR.refusal}, ${texifyCalls - before} calls`);
  const fresh = sign();
  const [hd, pl, sg] = fresh.jwt.split(".");
  const tampered = await post("texify.get_recent_sends", { jwt: `${hd}.${pl}.${sg.slice(0, -2)}${sg.slice(-2) === "AA" ? "BB" : "AA"}` }, { window_hours: 24 });
  rec("a tampered assertion is refused by Texify", tampered.status === 401, "401", String(tampered.status));
  const wrongArgs = await post("texify.get_recent_sends", sign(), { window_hours: 23 });
  rec("an assertion used with different arguments is refused (args_sha256)", wrongArgs.status >= 400 && wrongArgs.status < 500, "4xx", String(wrongArgs.status));
  const once = sign();
  const r1 = await post("texify.get_recent_sends", once, { window_hours: 24 });
  const r2 = await post("texify.get_recent_sends", once, { window_hours: 24 });
  const replayOk = r1.status === 200 && r2.status === 401;
  const idxNow = replayOk ? "" : `; helplyreplays indexes at this moment: ${(await run(path.join(here, "texify-ids.js"), ["replay-indexes"], { TEXIFY_DIR, MONGODB_URI: mongoUri }, emptyCwd)).trim()}`;
  rec("a replayed jti is refused by Texify (shared replay store)", replayOk, "200 then 401", `${r1.status} then ${r2.status}${idxNow}`, "Texify: HelplyReplay's unique index on jti is built lazily, so replay protection is off until it exists (fresh database)");
  const badCred = await post("texify.get_recent_sends", sign(), { window_hours: 24 }, "Bearer wrong");
  rec("a wrong service credential is refused", badCred.status === 401, "401", String(badCred.status));

  // ── 11. Output hygiene and the audit trail ─────────────────────────────────────
  const all = dump([sends, sched, sender, standing, foreign, missing, own, plat, platAnon]);
  rec("no full phone number, message body or free-text provider message in any output", !/\+?233\d{9}|\b0\d{9}\b|fixture|errorMessage|Delivery failed/.test(all), "none", "checked");
  const masked = facts(sends.ownerA).flatMap((f) => f.failed_recipients || []);
  rec("failed recipients appear only in Texify's masked form", masked.every((m) => /^[*•x]+\d{2,4}$|^\+?\d{0,3}\*+\d{2,4}$|\*/.test(m) && !/\d{7,}/.test(m)), "masked", masked.join(" ") || "none present");
  const audit = await h.repo.driver.all("SELECT * FROM tool_audit WHERE workspace_id = ?", [ws]);
  const auditDump = JSON.stringify(audit);
  rec("tool_audit has a row per call, and holds no result body, sender name or user id", audit.length >= 20 && !/LocalA|LocalB|PendingA|owner-a|failed_recipients/.test(auditDump) && !Object.values(U).some((u) => auditDump.includes(u.id)), ">= 20 rows, no bodies", `${audit.length} rows`);
};

(async () => {
  let failed = null;
  try { await main(); } catch (e) { failed = e; }
  await cleanup();
  const w = Math.max(...results.map((r) => r.name.length), 10);
  for (const r of results) process.stdout.write(`${r.pass ? "PASS" : "FAIL"}  ${r.name.padEnd(w)}${r.pass ? "" : `  expected: ${r.expected} | actual: ${r.actual}`}\n`);
  const bad = results.filter((r) => !r.pass).length;
  process.stdout.write(`\n${results.length - bad} passed, ${bad} failed${failed ? `; run aborted: ${failed.message}` : ""}\n`);
  process.exit(bad || failed ? 1 : 0);
})();
