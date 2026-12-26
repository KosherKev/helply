"use strict";
/**
 * One retry for a busy model, behind the same `generate` interface as the client it wraps (docs/API_CONTRACT.md, "Busy model").
 * Only an HTTP "busy" answer that came back quickly is retried. A 429 is rate limit or quota and a timeout has already cost
 * the customer the whole wait, so neither is: the caller's normal failure path (a hand-off) takes over at once.
 */
const BUSY = new Set([500, 502, 503, 504]);

const withBusyRetry = (llm, { waitMs = 1000, maxFirstMs = 10_000, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), now = () => Date.now() } = {}) => ({
  get model() { return llm.model; },
  generate: async (request) => {
    const started = now();
    try {
      return await llm.generate(request);
    } catch (err) {
      if (!err || !err.retryable || !BUSY.has(err.status) || now() - started > maxFirstMs) throw err;
      await sleep(waitMs);
      return llm.generate(request);
    }
  },
});

module.exports = { withBusyRetry, BUSY };
