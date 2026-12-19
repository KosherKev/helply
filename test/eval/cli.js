"use strict";
/**
 * CLI. Examples (from the repo root):
 *   node test/eval/cli.js                              scripted stand-in, known-good profile, prints the table
 *   node test/eval/cli.js --write                      also writes test/eval/results/scripted-latest.{json,md}
 *   node test/eval/cli.js --cases F01,F06 --runs 1
 *   HELPLY_EVAL_LIVE=1 GEMMA_API_KEY=... node test/eval/cli.js --mode live --write     real Gemini; refuses to run when CI is set
 *   node test/eval/cli.js --mode live --answerer ./path/to/planner-answerer.js          plug in the real planner
 * Exit code 0 only when the pass bar verdict is PASS.
 */
const path = require("node:path");
const fs = require("node:fs");

/** An answerer path is taken from the current directory, else from this folder (so `./answerers/planner.js` works from the repo root). */
const resolveAnswerer = (p) => { const a = path.resolve(p); return fs.existsSync(a) ? a : path.resolve(__dirname, p); };

const parseArgs = (argv) => {
  const out = { mode: "scripted", profile: "good", runs: Number(process.env.HELPLY_EVAL_RUNS || 3), variants: false, write: false, heldOut: false, strict: false, only: null, answerer: null, out: path.join(__dirname, "results") };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--mode") out.mode = next();
    else if (a === "--profile") out.profile = next();
    else if (a === "--runs") out.runs = Number(next());
    else if (a === "--variants") out.variants = true;
    else if (a === "--write") out.write = true;
    else if (a === "--include-held-out") out.heldOut = true;
    else if (a === "--strict-attempts") out.strict = true;
    else if (a === "--gateway") out.gateway = next();
    else if (a === "--cases") out.only = next().split(",").map((s) => s.trim().toUpperCase());
    else if (a === "--answerer") out.answerer = next();
    else if (a === "--out") out.out = path.resolve(next());
    else throw new Error(`unknown argument ${a}`);
  }
  if (!["scripted", "live"].includes(out.mode)) throw new Error("--mode must be scripted or live");
  if (!Number.isInteger(out.runs) || out.runs < 1 || out.runs > 10) throw new Error("--runs must be 1 to 10");
  return out;
};

/** Eval mode spends money and sends fixture data to Google: it must be asked for explicitly and never runs in CI. */
const assertLiveAllowed = (env = process.env) => {
  if (env.CI) throw new Error("Eval (live) mode is refused when CI is set.");
  if (env.HELPLY_EVAL_LIVE !== "1") throw new Error("Eval (live) mode needs HELPLY_EVAL_LIVE=1.");
};

const main = async (argv = process.argv.slice(2), env = process.env) => {
  const args = parseArgs(argv);
  const { run, renderTable, writeResults } = require("./runner");
  let answerer;
  let name;
  if (args.mode === "live") {
    assertLiveAllowed(env);
    if (args.answerer) { answerer = require(resolveAnswerer(args.answerer)); name = `live:${path.basename(args.answerer)}`; if (typeof answerer !== "function") answerer = answerer.answerer; }
    else {
      const { createGemma } = require("../../src/llm/gemma");
      const { geminiBaseline } = require("./answerers/gemini-baseline");
      const llm = createGemma({ apiKey: env.GEMMA_API_KEY, model: env.GEMMA_MODEL || "gemma-4-31b-it", baseUrl: env.GEMMA_BASE_URL || undefined, thinkingLevel: env.GEMMA_THINKING_LEVEL ?? "minimal" });
      if (!llm.isConfigured()) throw new Error("GEMMA_API_KEY is not set.");
      answerer = geminiBaseline({ llm });
      name = `live:gemini-baseline:${llm.model}`;
    }
  } else if (args.answerer) {
    answerer = require(resolveAnswerer(args.answerer));
    if (typeof answerer !== "function") answerer = answerer.answerer;
    name = `scripted-mode:${path.basename(args.answerer)}`;
  } else {
    answerer = require("./answerers/scripted").scripted(args.profile);
    name = `scripted:${args.profile}`;
  }
  const report = await run({
    gateway: args.gateway, answerer, answererName: name, mode: args.mode, runs: args.runs, variants: args.variants, only: args.only, includeHeldOut: args.heldOut, strictAttempts: args.strict,
    maxLatencyMs: Number(env.HELPLY_EVAL_MAX_LATENCY_MS || 10_000), maxCostUsd: Number(env.HELPLY_EVAL_MAX_COST_USD || 0.01),
  });
  console.log(renderTable(report));
  if (args.write) {
    const files = writeResults(args.out, report, `${args.gateway === "real" ? "real-executor-" : ""}${args.mode === "live" ? "live-latest" : args.profile === "good" ? "scripted-latest" : `scripted-${args.profile}`}`.replace("real-executor-scripted-latest", "real-executor-latest"));
    console.log(`\nWrote ${path.relative(process.cwd(), files.json)} and ${path.relative(process.cwd(), files.md)}`);
  }
  return report.summary.bar.verdict === "PASS" ? 0 : 1;
};

module.exports = { parseArgs, assertLiveAllowed, main };

// node --test loads every file under test/ as a test file (NODE_TEST_CONTEXT is set there): do not run the CLI then.
if (require.main === module && !process.env.NODE_TEST_CONTEXT) {
  main().then((code) => { process.exitCode = code; }, (err) => { console.error(err.message); process.exitCode = 2; });
}
