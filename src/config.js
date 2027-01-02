"use strict";

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
// "0" means no limit; anything unset or invalid falls back to the default, so a typo never removes a limit.
const cap = (v, d) => (v === "0" ? 0 : num(v, d));
const trimSlash = (s) => String(s || "").replace(/\/+$/, "");

const load = (env = process.env) => ({
  brand: env.HELPLY_BRAND || "Helply",
  port: num(env.PORT, 8787),
  demoMode: env.DEMO_MODE === "true",
  corsOrigin: env.CORS_ORIGIN || "*",
  webDist: env.WEB_DIST || "", // folder with the built web app; the entrypoint defaults it to web/dist when that exists
  appUrl: trimSlash(env.APP_URL) || "http://localhost:5173",
  dbDurable: env.HELPLY_DB_DURABLE === "true", // the operator attests the database folder is on storage that survives restarts
  backupDaily: env.HELPLY_BACKUP_DAILY !== "false",
  databaseUrl: env.DATABASE_URL || "", // postgres://... (Neon). When set it wins over HELPLY_DB_PATH; the database is durable by nature
  dbPath: env.HELPLY_DB_PATH || "", // empty = in-memory (tests); the server entrypoint defaults to .data/helply.db
  encryptionKey: env.HELPLY_ENCRYPTION_KEY || "",
  demoReadOnly: env.DEMO_MODE === "true" && env.DEMO_READ_ONLY !== "false", // the shared demo workspace refuses configuration changes
  allowSignup: env.DISABLE_SIGNUP !== "true" && (env.ALLOW_SIGNUP === "true" || env.DEMO_MODE === "true"),
  trustProxy: env.TRUST_PROXY === undefined || env.TRUST_PROXY === "" ? false : /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY === "true" ? true : env.TRUST_PROXY,
  allowInsecureWebhooks: env.ALLOW_INSECURE_WEBHOOKS === "true", // tests / local dev only
  emailServiceUrl: trimSlash(env.EMAIL_SERVICE_URL),
  emailApiKey: env.EMAIL_API_KEY || "",
  // Only an editable (local) demo allows local log sources by default: on a public one it would be SSRF.
  allowPrivateLogSources: env.ALLOW_PRIVATE_LOG_SOURCES !== undefined ? env.ALLOW_PRIVATE_LOG_SOURCES === "true" : env.DEMO_MODE === "true" && env.DEMO_READ_ONLY === "false",
  relayKnowledgeSync: env.RELAY_KNOWLEDGE_SYNC === "true", // ChatFlow may push page and file text (docs/API_CONTRACT.md); off by default
  demoPassword: env.DEMO_PASSWORD || "helply-demo-pass",
  consoleKey: env.CONSOLE_KEY || "",
  jwtSecret: env.HELPLY_JWT_SECRET || "",
  tokenMaxAgeSeconds: num(env.TOKEN_MAX_AGE_SECONDS, 900),
  cls: {
    baseUrl: trimSlash(env.CLS_BASE_URL),
    apiKey: env.CLS_API_KEY || "",
    service: env.CLS_SERVICE || "demo-shop-api",
    writeKey: env.CLS_WRITE_KEY || "", // only used to seed the demo story (logs:write); never used on the support path
  },
  gemma: {
    apiKey: env.GEMMA_API_KEY || "",
    model: env.GEMMA_MODEL || "gemma-4-31b-it",
    baseUrl: trimSlash(env.GEMMA_BASE_URL) || "https://generativelanguage.googleapis.com",
    timeoutMs: num(env.GEMMA_TIMEOUT_MS, 30000),
    thinkingLevel: env.GEMMA_THINKING_LEVEL === undefined ? "minimal" : env.GEMMA_THINKING_LEVEL, // "" disables the setting
  },
  khaya: {
    apiKey: env.KHAYA_API_KEY || "",
    baseUrl: trimSlash(env.KHAYA_BASE_URL) || "https://translation-api.ghananlp.org",
    translatePath: env.KHAYA_TRANSLATE_PATH || "/v1/translate",
  },
  roundTripThreshold: Number(env.ROUND_TRIP_THRESHOLD) > 0 ? Number(env.ROUND_TRIP_THRESHOLD) : 0.4,
  rate: { supportPerIpPerMin: num(env.RATE_SUPPORT_IP, 30), supportPerWorkspacePerMin: num(env.RATE_SUPPORT_WS, 300), apiPerWorkspacePerMin: num(env.RATE_API_WS, 600), loginPerIpPerMin: num(env.RATE_LOGIN_IP, 10), relayPerChannelPerMin: num(env.RATE_RELAY_CHANNEL, 120), relayKnowledgePerChannelPerMin: num(env.RATE_RELAY_KNOWLEDGE, 60) },
  aiDaily: { perWorkspace: cap(env.AI_DAILY_LIMIT_WORKSPACE, 200), total: cap(env.AI_DAILY_LIMIT_TOTAL, 1000) },
  limits: { maxMessageChars: 1000, evidenceLines: 25, logQueryLimit: 50, maxAudioBytes: 5 * 1024 * 1024 },
});

module.exports = { load };
