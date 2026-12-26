"use strict";
/**
 * Published Gemini Developer API prices, USD per 1M tokens, paid tier, Standard. Read from
 * https://ai.google.dev/gemini-api/docs/pricing on 2026-12-26. Output includes thinking tokens. Cached-input discounts are
 * not applied, so a cost here can only be too high on that account. Gemma 4 has no paid tier, so it has no price: cost is
 * reported as unknown rather than as zero. Re-read the page before relying on a figure, and record the new date.
 */
const PRICES_READ = "2026-12-26";
const PRICES = {
  "gemini-3.5-flash-lite": [{ input: 0.30, output: 2.50 }],
  "gemini-3.1-flash-lite": [{ input: 0.25, output: 1.50 }],
  "gemini-3.8-flash": [{ input: 0.75, output: 3.75 }, { from: "2027-01-01T00:00:00Z", input: 1.50, output: 7.50 }],
  "gemini-helium": [{ input: 1.50, output: 7.50 }],
};

const priceFor = (model, at = Date.now()) => {
  const id = String(model || "").replace(/^models\//, "");
  if (!Object.hasOwn(PRICES, id)) return null;
  return PRICES[id].filter((p) => !p.from || at >= Date.parse(p.from)).at(-1);
};

/** USD for the measured tokens, or null when the model has no price or a count is missing. */
const costUsd = (model, { inputTokens, outputTokens, thoughtTokens = 0 } = {}, at = Date.now()) => {
  const p = priceFor(model, at);
  if (!p || ![inputTokens, outputTokens, thoughtTokens].every((n) => Number.isFinite(n) && n >= 0)) return null;
  return Number(((inputTokens * p.input + (outputTokens + thoughtTokens) * p.output) / 1e6).toFixed(8));
};

module.exports = { PRICES, PRICES_READ, priceFor, costUsd };
