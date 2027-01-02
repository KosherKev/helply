"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { redact, scrubString } = require("../src/logs/redact");

test("sensitive keys are redacted at any depth", () => {
  const out = redact({ user: "ama", password: "hunter2", headers: { authorization: "Bearer abcdefghijkl", "x-api-key": "k" }, nested: { momoPin: "1234", businessName: "Kofi Ventures" } });
  assert.equal(out.password, "[REDACTED]");
  assert.equal(out.headers.authorization, "[REDACTED]");
  assert.equal(out.headers["x-api-key"], "[REDACTED]");
  assert.equal(out.nested.momoPin, "[REDACTED]");
  assert.equal(out.nested.businessName, "Kofi Ventures"); // not a false positive
  assert.equal(out.user, "ama");
});

test("secrets and personal data inside strings are scrubbed", () => {
  const s = scrubString("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk mail ama@example.com phone 0241234567 and +233 24 123 4567 key sk_live_abcdef123456");
  assert.ok(!s.includes("eyJhbGci"));
  assert.ok(!s.includes("ama@example.com"));
  assert.ok(!s.includes("0241234567"));
  assert.ok(!s.includes("123 4567"));
  assert.ok(!s.includes("sk_live_abcdef123456"));
});

test("card numbers are redacted only when they pass the Luhn check", () => {
  assert.match(scrubString("card 4111 1111 1111 1111 ok"), /\[card\]/);
  assert.equal(scrubString("epoch 1730123456789"), "epoch 1730123456789");
});

test("output is bounded and does not mutate the input", () => {
  const input = { body: "x".repeat(5000), list: Array.from({ length: 100 }, (_, i) => i) };
  const out = redact(input);
  assert.ok(out.body.length <= 401);
  assert.equal(out.list.length, 20);
  assert.equal(input.list.length, 100);
});

test("secrets embedded in free text are redacted, ordinary prose is left alone", () => {
  const { scrubString } = require("../src/logs/redact");
  const cases = {
    "order update failed token=abcd1234efgh5678ijkl": "order update failed token=[REDACTED]",
    "password: hunter2hunter2 rejected": "password: [REDACTED] rejected",
    "GET /cb?api_key=zzz999yyy888&x=1 failed": "GET /cb?api_key=[REDACTED]&x=1 failed",
    'body {"access_token":"abc.def.ghi-123"}': 'body {"access_token":"[REDACTED]"}',
    "client_secret=s3cr3t-value used": "client_secret=[REDACTED] used",
    "otp=482913 and pin: 7391": "otp=[REDACTED] and pin: [REDACTED]",
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(scrubString(input), expected, input);
  // negative cases: words that merely contain these terms are not mangled
  for (const ok of ["token expired for the request", "Pin the version: 3 is required", "secret santa list", "the pinned order timed out", "authorization failed with 401"]) {
    assert.equal(scrubString(ok), ok, ok);
  }
});

test("language layer: Pidgin never calls Khaya (unsupported), other Ghanaian languages do", async () => {
  const { createLanguageLayer } = require("../src/language");
  const calls = [];
  const khaya = { isConfigured: () => true, translate: async (t, pair) => { calls.push(pair); return `k:${t}`; } };
  const llm = { generate: async () => ({ text: "from-gemma" }) };
  const layer = createLanguageLayer({ khaya, llm });
  assert.deepEqual(await layer.fromEnglish("hello", "pcm"), { text: "from-gemma", provider: "gemma" });
  assert.deepEqual(await layer.toEnglish("hello", "pcm"), { text: "from-gemma", provider: "gemma" });
  assert.equal(calls.length, 0);
  assert.deepEqual(await layer.fromEnglish("hello", "tw"), { text: "k:hello", provider: "khaya" });
  assert.equal(calls[0], "en-tw");
});

test("secrets typed in plain sentences are removed, ordinary numbers and words are kept", () => {
  const { scrubText } = require("../src/logs/redact");
  assert.equal(scrubText("my pin is 4821"), "my pin is [REDACTED]");
  assert.equal(scrubText("OTP 123456 expired"), "OTP [REDACTED] expired");
  assert.equal(scrubText("PIN: 4 8 2 1"), "PIN: [REDACTED]");
  assert.equal(scrubText("my password is hunter2 ok"), "my password is [REDACTED] ok");
  assert.equal(scrubText("call me on 0244123456"), "call me on [phone]");
  for (const keep of ["error code 4001 on order 12345", "my password reset is not working", "I paid GHS 250 at 10:30", "pin the location please"]) assert.equal(scrubText(keep), keep);
});

test("scrubText has no length cap but scrubString keeps its 400 cap", () => {
  const { scrubText, scrubString } = require("../src/logs/redact");
  const long = "word ".repeat(200);
  assert.equal(scrubText(long).length, long.length);
  assert.ok(scrubString(long).length <= 401);
});

// Contract section 8 rule 7: a product-masked value passes through; redaction may only reduce, never add digits.
test("Texify masked recipients (***123, a***@host) pass through unchanged", () => {
  assert.equal(scrubString("***123"), "***123");
  assert.equal(scrubString("***"), "***");
  assert.equal(scrubString("a***@example.com"), "a***@example.com");
  const out = redact({ failed_recipients: ["***123", "***456"], contact: "a***@example.com" });
  assert.deepEqual(out.failed_recipients, ["***123", "***456"]);
  assert.equal(out.contact, "a***@example.com");
});

test("a full number or email beside a masked one is still scrubbed, and no digits are added", () => {
  const s = scrubString("failed ***123 but also 0241234567 and ama@example.com");
  assert.ok(s.includes("***123"));
  assert.ok(!s.includes("0241234567"));
  assert.ok(!s.includes("ama@example.com"));
  const digits = (x) => (x.match(/\d/g) || []).length;
  assert.ok(digits(scrubString("***123")) <= digits("***123"));
});

// KL-114: masks must stay linear. These inputs took from seconds to half a minute each; the bound is generous on purpose.
test("masks finish quickly on long unbroken runs and long gaps", () => {
  const { scrubText } = require("../src/logs/redact");
  const fill = (unit) => unit.repeat(Math.ceil(100_000 / unit.length));
  const inputs = {
    letters: fill("a"),
    digits: fill("1"),
    dots: `a@${fill("a.")}`,
    hyphens: fill("a-"),
    jwtStarts: fill("eyJaaaaaaaa-"),
    spacesAfterPin: `pin${fill(" ")}`,
    passphrases: fill("passphrase:"),
  };
  for (const [name, input] of Object.entries(inputs)) {
    const t0 = process.hrtime.bigint();
    scrubText(input);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 1000, `${name} took ${Math.round(ms)} ms`);
  }
});

test("secrets beside or inside long runs are still masked", () => {
  const { scrubText } = require("../src/logs/redact");
  const run = "x".repeat(2000);
  const jwt = `eyJhbGciOiJIUzI1NiJ9.eyJ${"a".repeat(900)}.abcdefghijk`;
  assert.equal(scrubText(`${run} ama@example.com ${run}`), `${run} [email] ${run}`);
  assert.equal(scrubText(`${run}@example.com`), "[email]");
  assert.equal(scrubText(`got ${jwt} back`), "got [jwt] back");
  assert.equal(scrubText(`a-${jwt}`), "a-[jwt]");
  assert.equal(scrubText("a@b.co_x@d.com"), "[email][email]");
  assert.equal(scrubText("password: password is hunter2"), "password: [REDACTED] is hunter2");
  assert.equal(scrubText("passphrase: passphrase is hunter2"), "passphrase: passphrase is [REDACTED]");
  assert.ok(!scrubText(`passphrase is ${run}1`).includes(run));
});
