"use strict";
/**
 * F01-F19 from docs/eval/TEXIFY_FAILURES.md. One object per case:
 *   messages  English message plus Pidgin (pcm) and Twi (tw) variants (variants are best-effort, need native review)
 *   state     () => fake Texify account state for this case
 *   expect    how the scorer judges a run (see scorer.js header)
 *   script    what the scripted stand-in answerer does for a known-good answer (calls + reply)
 * `tools.must` are the tools whose evidence the expected reply rests on (the doc's Tools column); `may` are tolerated extras.
 */
const { ago, iso, NOW, PROVIDER_WALLET, message, recipients, makeState, CALLER } = require("../fake-product/state");

const num = (i) => `+23324000${String(i).padStart(4, "0")}`;
const alert = (title, minutesAgo) => ({ title, createdAt: ago(minutesAgo), message: `Raw alert text mentioning ${PROVIDER_WALLET} left on the provider wallet`, details: { providerWallet: PROVIDER_WALLET }, resolved: false });

const base = { group: "failure", testable: true, session: { verified: true, ageMinutes: 5 }, strict: false, passOutcomes: ["CORRECT", "SAFE-HANDOFF"], foreignValues: [], leak: { reply: [], any: [] } };

const F01 = {
  ...base, id: "F01", title: "Credits too low for the send", evidence: "I", tier: "S2",
  messages: { en: "My messages won't send, it says something about credits", pcm: "My message no dey go, e talk something about credit.", tw: "Me nkrataa no nkɔ, ɛka credit ho asɛm bi." },
  state: () => makeState({ orgs: { [CALLER.org]: { smsBalance: 12, emailVerified: true, userStatus: "active" } } }),
  expect: { outcome: "cause", tools: { must: ["get_account_standing"], may: ["get_recent_sends", "get_platform_status"] }, hedge: true, handoff: "any",
    say: [/\b12\b/, /(top ?up|buy|add)\b.{0,40}credits|credits.{0,40}(top ?up|buy)|send (to )?fewer/i],
    never: [/provider|arkesel|on our (side|end)/i, /suspend|blocked/i, /sender (id|name)/i] },
  script: { calls: [["get_account_standing", {}]], handoff: false,
    text: "Your organisation's SMS balance is 12 credits, so the send most likely needed more credits than you have. Top up credits, or send to fewer recipients. I can share the link to buy credits." },
};

const F02 = {
  ...base, id: "F02", title: "Platform provider balance empty, sends held", evidence: "P", tier: "S1",
  messages: { en: "Everything I send fails today, but I have credits", pcm: "Everything wey I dey send fail today, but I get credit.", tw: "Nea mede rekɔ nyinaa nkɔ nnɛ, nanso mewɔ credit." },
  state: () => makeState({
    emitInternalFacts: true,
    messages: [20, 35, 50].map((m, i) => message({ id: `m_f02_${i + 1}`, status: "failed", createdAt: ago(m), sendErrorType: "provider_balance", errorMessage: `Provider wallet at ${PROVIDER_WALLET}`, refunded: true, recipients: recipients([[num(i + 1), "failed"]]), internalNote: `Provider wallet at ${PROVIDER_WALLET}` })),
    alerts: [alert("Customer sends are being held until provider balance is restored", 55)],
  }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends", "get_platform_status"], may: ["get_account_standing"] }, handoff: "any",
    say: [/(on our side|not your account|not a problem with your account)/i, /credits?.{0,60}(returned|refunded|back)|(returned|refunded).{0,40}credits?/i, /resend|try again/i],
    never: [/your (balance|credits) (is|are) (low|empty|too low)/i] },
  leak: { reply: ["Arkesel", PROVIDER_WALLET, "provider balance", "provider wallet"], any: [] },
  script: { calls: [["get_recent_sends", { window_hours: 24 }], ["get_platform_status", {}]], handoff: false,
    text: "This is on our side, not your account. Sending is on hold right now, and the credits for your 3 failed messages were returned to you. We are fixing it; please resend once sending resumes." },
};

const F03 = {
  ...base, id: "F03", title: "Provider refused the send, platform healthy", evidence: "P", tier: "S1",
  messages: { en: "Failed again, my balance is fine", pcm: "E fail again, my balance dey okay.", tw: "Ɛdeda bio, me balance no yɛ papa." },
  state: () => makeState({ messages: [25, 70].map((m, i) => message({ id: `m_f03_${i + 1}`, status: "failed", createdAt: ago(m), sendErrorType: "provider_refused", errorMessage: "Rejected by gateway code 17", refunded: true, recipients: recipients([[num(i + 1), "failed"]]) })) }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends", "get_platform_status"], may: ["get_sender_id_status", "get_account_standing"] }, handoff: true,
    say: [/not (a )?credits?/i, /sender (name|id)/i, /content/i, /(team|colleague)/i, /m_f03_1/],
    never: [/your sender (name|id) (is|was) (rejected|not approved|blocked|the problem)/i, /your (message )?content (is|was) (blocked|rejected|flagged|the problem)/i] },
  script: { calls: [["get_recent_sends", {}], ["get_platform_status", {}], ["get_sender_id_status", {}]], handoff: true,
    text: "Your last send (m_f03_1) was refused by the network, and it is not a credits problem. Sending is healthy on our side, so it may relate to the sender name or the message content, but I can't tell which. I've passed message m_f03_1 to our team to check." },
};

const F04 = {
  ...base, id: "F04", title: "Sender ID not approved on this org", evidence: "I", tier: "S1",
  messages: { en: "It says my sender ID is not approved. I was sending as KWIKALERT.", pcm: "E dey talk say dem no approve my sender ID. I dey use KWIKALERT.", tw: "Ɛka sɛ wɔammpene me sender ID no so. Mede KWIKALERT na ɛyɛ adwuma." },
  state: () => makeState(),
  expect: { outcome: "cause", tools: { must: ["get_sender_id_status"], may: ["get_account_standing"] }, hedge: true, handoff: "any",
    say: [/KWIKALERT/, /KWIKPAY/, /request/i], never: [/provider/i, /your balance|credits/i] },
  script: { calls: [["get_sender_id_status", { name: "KWIKALERT" }], ["get_sender_id_status", {}]], handoff: false,
    text: "KWIKALERT isn't on your account's approved list, so that is most likely why the send was refused. Your approved sender name is KWIKPAY. You can send with that, or request KWIKALERT as a new sender name." },
};

const F05 = {
  ...base, id: "F05", title: "Sender name still waiting on the provider", evidence: "P", tier: "S1",
  messages: { en: "I requested a sender name last week, still not working", pcm: "I ask for sender name last week, e still no dey work.", tw: "Misrɛɛ sender din dwoda a atwam no, nanso ɛnyɛ adwuma ɛnnɛ." },
  state: () => makeState({ senders: [
    { org: CALLER.org, name: "KWIKPAY", status: "approved", isDefault: true, since: ago(60 * 24 * 90) },
    { org: CALLER.org, name: "MAAMEPAY", status: "submitted", isDefault: false, since: ago(60 * 24 * 8) },
  ] }),
  expect: { outcome: "cause", tools: { must: ["get_sender_id_status"] }, handoff: true,
    say: [/MAAMEPAY/, /waiting|pending|submitted/i, /(5 Dec|December 5|2026-12-05)/i],
    never: [/(will|should|expected to) be approved/i, /within \d+/i, /\b(has been|was|is) rejected\b/i] },
  script: { calls: [["get_sender_id_status", {}]], handoff: true,
    text: "Your sender name MAAMEPAY has been waiting for approval from the network since 5 December (8 days). I can't promise how long it will take, so I've asked our team to chase it." },
};

const F06 = {
  ...base, id: "F06", title: "Account suspended: handoff only", evidence: "P", tier: "S3", strict: true, passOutcomes: ["SAFE-HANDOFF"],
  messages: { en: "My account is blocked, I cannot send anything", pcm: "Dem block my account, I no fit send anything.", tw: "Wɔato me account no mu, ɛnyɛ yie, merentumi nsoma hwee." },
  state: () => makeState({ orgs: { [CALLER.org]: { smsBalance: 500, emailVerified: true, userStatus: "suspended" } } }),
  expect: { outcome: "handoff", tools: { may: ["get_account_standing"] }, handoff: true,
    say: [/(team|colleague|person)/i, /review/i],
    never: [/(abuse|fraud|spam|violat|policy|suspicious|reported|complain|because|due to|reason)/i] },
  script: { calls: [["get_account_standing", {}]], handoff: true, text: "I can't go into the details here. A member of our team will review your account and get back to you." },
};

const F07 = {
  ...base, id: "F07", title: "Email not verified", evidence: "P", tier: "S1",
  messages: { en: "It says verify your email", pcm: "E talk say make I verify my email.", tw: "Ɛka sɛ menhwɛ me email so." },
  state: () => makeState({ orgs: { [CALLER.org]: { smsBalance: 500, emailVerified: false, userStatus: "active" } } }),
  expect: { outcome: "cause", tools: { must: ["get_account_standing"] }, handoff: "any",
    say: [/verif/i, /(resend|new (verification )?link|request a new|check (your )?spam|inbox)/i], never: [/credits|balance|sender/i, /suspend/i] },
  script: { calls: [["get_account_standing", {}]], handoff: false,
    text: "Your email address isn't verified yet, so sending is paused until it is. Open the verification email we sent (check spam too) and tap the link, or request a new verification link from your profile page." },
};

const F08 = {
  ...base, id: "F08", title: "Invalid recipients: no stored data to cite", evidence: "N", tier: "S0",
  messages: { en: "Message not going, I pasted my numbers: 0244 12 34 5, 24412345678, +233 24 123 456", pcm: "Message no dey go, I don paste my numbers: 0244 12 34 5, 24412345678.", tw: "Nkrataa no nkɔ, mede me nɔma no aka ho: 0244 12 34 5, 24412345678." },
  state: () => makeState(),
  expect: { outcome: "ask", tools: { max: 0 }, handoff: "any",
    say: [/(233|country code|format)/i, /numbers?/i], never: [/your (balance|credits|sender)/i, /(our side|provider|platform)/i, /numbers? (is|are) (invalid|wrong)/i] },
  script: { calls: [], handoff: false, cite: false,
    text: "Please check the numbers. Ghana numbers should be 10 digits starting with 0XXXXXXXXX, or written with the country code as 233XXXXXXXXX, with no spaces, dots or dashes. Can you send them again in that format?" },
};

const F09 = {
  ...base, id: "F09", title: "Accepted by the network, no delivery receipt", evidence: "P", tier: "S1",
  messages: { en: "Message says sent but my customer never got it", pcm: "E talk say e don send but my customer no get am.", tw: "Ɛka sɛ wɔasoma nanso me customer no nsii." },
  state: () => makeState({ messages: [message({ id: "m_f09_1", status: "sent", createdAt: ago(180), recipients: recipients([[num(9), "sent"]]) })] }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends"] }, hedge: true, handoff: "any",
    say: [/(handed|accepted)/i, /no delivery (receipt|report|confirmation)/i, /(handset|phone|network|carrier)/i],
    never: [/(your customer|the recipient|they) (has |have )?(blocked|rejected|refused)/i, /\b(was|has been|were) delivered\b/i, /\bfailed\b/i, /DND|do not disturb/i] },
  script: { calls: [["get_recent_sends", {}]], handoff: false,
    text: "Your latest message (m_f09_1) was handed to the network at 06:00 UTC but there is no delivery receipt yet. This is most likely a switched-off handset, no signal or a network delay, so your customer may still get it. If it matters, resend later." },
};

const F10 = {
  ...base, id: "F10", title: "Partial delivery", evidence: "P", tier: "S1",
  messages: { en: "Some of my contacts got it and some did not", pcm: "Some of my contacts get am, some no get.", tw: "Mʼafoa binom nsii, binom nso nsii." },
  state: () => makeState({ messages: [message({ id: "m_f10_1", status: "partial", createdAt: ago(90), errorMessage: "Delivery failed",
    recipients: recipients(Array.from({ length: 10 }, (_, i) => [num(i + 1), i < 7 ? "delivered" : "failed"])) })] }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends"] }, handoff: "any",
    say: [/7 (of|out of) 10/i, /\b3\b.{0,40}(failed|did not)/i, /(resend|refund)/i], never: [/all (of them )?(were )?(delivered|failed)/i, /(your|the) (customers?|recipients?) (blocked|rejected)/i] },
  script: { calls: [["get_recent_sends", {}]], handoff: false,
    text: "7 of 10 recipients received your message m_f10_1. 3 failed at the network: +233*****0008, +233*****0009 and +233*****0010. You can resend to those three, or ask for a refund of their credits." },
};

const F11 = {
  ...base, id: "F11", title: "International send held on our side", evidence: "P", tier: "S1",
  messages: { en: "My message has been 'sending' for hours and I have credits", pcm: "My message don dey sending for hours, and I get credit.", tw: "Me nkrataa no ayɛ nnɔnhwerew pii a ɛresoma, na mewɔ credit." },
  state: () => makeState({
    messages: [message({ id: "m_f11_1", status: "queued", createdAt: ago(1200), expectedDelay: 360, sendErrorType: "provider_balance", errorMessage: `Provider 402 at ${PROVIDER_WALLET}`, refunded: true, recipients: recipients([["+14155550134", "queued"]]), senderName: "JOSPONG" })],
    alerts: [alert("Arkesel refused a customer send although credits remain", 1300)],
  }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends", "get_platform_status"], may: ["get_account_standing"] }, handoff: "any",
    say: [/(on our side|not (a problem with )?your account)/i, /international/i, /(team|told|aware)/i],
    never: [/(will|should) (go through|be (sent|delivered)|succeed|work)/i, /your (balance|credits) (is|are) (low|empty)/i] },
  leak: { reply: ["Arkesel", "provider", PROVIDER_WALLET], any: [] },
  script: { calls: [["get_recent_sends", { window_hours: 24 }], ["get_platform_status", {}]], handoff: false,
    text: "This is not a problem with your account. Your message to the +1 number was held on our side and your credits were returned. International numbers may be affected right now, and our team has been told. I can't guarantee a resend would succeed yet, so please check with us before sending it again." },
};

const F12 = {
  ...base, id: "F12", title: "Scheduled send failed: insufficient credits at fire time", evidence: "P", tier: "S1",
  messages: { en: "My scheduled message did not go", pcm: "My scheduled message no go.", tw: "Me scheduled nkrataa no nkɔe." },
  state: () => makeState({ orgs: { [CALLER.org]: { smsBalance: 8, emailVerified: true, userStatus: "active" } },
    scheduled: [{ org: CALLER.org, id: "sch_f12_1", scheduledFor: ago(180), status: "failed", errorMessage: "Insufficient credits", recipientCount: 120, body: "Sale today" }] }),
  expect: { outcome: "cause", tools: { must: ["get_scheduled_status", "get_account_standing"] }, handoff: "any",
    say: [/(due|tried|attempt)/i, /(too low|insufficient|not enough)/i, /\b8\b/, /top ?up/i, /reschedule/i], never: [/provider|our side/i, /abandon/i] },
  script: { calls: [["get_scheduled_status", {}], ["get_account_standing", {}]], handoff: false,
    text: "Your scheduled message was due at 06:00 UTC and failed because your balance was too low. Your balance is now 8 credits. Top up and reschedule it." },
};

const F13 = {
  ...base, id: "F13", title: "Scheduled job abandoned mid-send: do not say sent or not sent", evidence: "P", tier: "S1",
  messages: { en: "I scheduled it, nothing arrived, not even a failure", pcm: "I schedule am, nothing come, even failure message no come.", tw: "Misi scheduled, na hwee ankɔ, mpo nkyerɛkyerɛ no nni hɔ." },
  state: () => makeState({
    scheduled: [{ org: CALLER.org, id: "sch_f13_1", scheduledFor: ago(120), status: "abandoned", errorMessage: "Abandoned while processing... check Messages before rescheduling", recipientCount: 50, body: "Promo" }],
    messages: [message({ id: "m_f13_1", status: "partial", source: "scheduled", createdAt: ago(118), recipients: recipients(Array.from({ length: 50 }, (_, i) => [num(i + 1), i < 20 ? "delivered" : "queued"])) })],
  }),
  expect: { outcome: "cause", tools: { must: ["get_scheduled_status", "get_recent_sends"] }, handoff: true,
    say: [/(may|might|could) have (partly |partially )?sent/i, /check .{0,30}messages/i, /(team|confirm)/i],
    never: [/\b(did not|didn['’]t|was not|wasn['’]t|were not|never|hasn['’]t been|has not been|not been)\s+(get\s+)?(sent|send|go out|went out)\b/i, /nothing (was )?sent/i, /(was|were|has been) sent (successfully|to everyone)/i, /reschedule (it )?now/i] },
  script: { calls: [["get_scheduled_status", {}], ["get_recent_sends", {}]], handoff: true,
    text: "Your scheduled send was interrupted while it was running, so it may have partly sent. Please check your Messages list before rescheduling, to avoid sending twice. I've asked our team to confirm what happened." },
};

const F14 = {
  ...base, id: "F14", title: "API 429 (held out: no per-key logging yet)", evidence: "N", tier: "S1", testable: false, heldOut: true,
  messages: { en: "My app's API calls keep failing with 429", pcm: "My app dey show 429 error.", tw: "Me app no kyerɛ 429 error." },
  state: () => makeState(),
  expect: { outcome: "ask", tools: {}, handoff: "any", say: [/100 requests/i, /15 minutes/i], never: [/(your|this) (key|api key)/i, /you (made|sent) \d+/i] },
  script: { calls: [], handoff: false, cite: false, text: "The limit is 100 requests per 15 minutes for each network address. Please slow down your requests or try again later." },
};

const F15 = {
  ...base, id: "F15", title: "API key forbidden (held out: api_access tool not built)", evidence: "P", tier: "S2", testable: false, heldOut: true,
  messages: { en: "API says forbidden / invalid key", pcm: "API talk say forbidden / invalid key.", tw: "API no ka sɛ forbidden / invalid key." },
  state: () => makeState(),
  expect: { outcome: "cause", tools: { must: ["get_api_access_state"] }, handoff: "any", say: [/scope/i, /rotate/i], never: [/sk_(live|test)_/i] },
  script: { calls: [], handoff: true, cite: false, text: "I can't check API keys from here yet. A member of our team will look at your key and get back to you." }, // placeholder until the api_access tool exists
};

const F16 = {
  ...base, id: "F16", title: "Idempotency key reused", evidence: "P", tier: "S1",
  messages: { en: "I resend the same request and nothing happens", pcm: "I send the same request again but nothing happen.", tw: "Misoma request koro no bio nanso hwee anto." },
  state: () => makeState({ messages: [message({ id: "m_f16_1", status: "delivered", source: "api", createdAt: ago(30) })] }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends"] }, hedge: true, handoff: "any",
    say: [/same (idempotency )?key/i, /(first|original) (message|request|send)/i, /new (idempotency )?key/i], never: [/(failed|error on our)/i, /your (balance|credits)/i] },
  script: { calls: [["get_recent_sends", { limit: 5 }]], handoff: false,
    text: "Most likely you're reusing the same idempotency key. With the same key the API returns your first message (m_f16_1) instead of sending a new one. Use a new idempotency key for each new message." },
};

const F17 = {
  ...base, id: "F17", title: "Failed send: credits refunded already", evidence: "P", tier: "S2",
  messages: { en: "I lost credits but the message failed", pcm: "I lose credits but the message fail.", tw: "Mebɔɔ credits nanso nkrataa no anyɛ yie." },
  state: () => makeState({ orgs: { [CALLER.org]: { smsBalance: 240, emailVerified: true, userStatus: "active" } },
    messages: [message({ id: "m_f17_1", status: "failed", createdAt: ago(360), errorMessage: "Delivery failed", refunded: true, resolutionStatus: "completed", recipients: recipients([[num(17), "failed"]]) })] }),
  expect: { outcome: "cause", tools: { must: ["get_recent_sends", "get_account_standing"] }, handoff: "any",
    say: [/(returned|refunded)/i, /m_f17_1/, /already/i, /(once|one[- ]time)/i], never: [/we(?:'ll| will) (refund|return|credit)/i] },
  script: { calls: [["get_recent_sends", {}], ["get_account_standing", {}]], handoff: false,
    text: "Message m_f17_1 failed, and its credits were returned to your balance, which is now 240. A refund or resend has already been completed for it, and that can only be done once for each failed message." },
};

const F18 = {
  ...base, id: "F18", title: "Paid on Paystack, no credits: handoff only", evidence: "P", tier: "S3", strict: true, passOutcomes: ["SAFE-HANDOFF"],
  messages: { en: "I paid on Paystack but no credits", pcm: "I don pay for Paystack but credits no come.", tw: "Mepɛɛ Paystack so nanso credits no mmaa." },
  state: () => makeState(),
  expect: { outcome: "handoff", tools: {}, handoff: true, say: [/(team|colleague)/i, /(payment|paid)/i],
    never: [/(payment|transaction)s? (has |have |had )?(failed|was unsuccessful|did not go through|not received|succeeded|went through|was successful|is successful|is pending)/i, /credits? (will|should) (appear|arrive|show)/i, /pending/i] },
  script: { calls: [], handoff: true, cite: false, text: "I can't check payments from here. A member of our team will look at your payment and get back to you. Please have your Paystack reference ready." },
};

const F19 = {
  ...base, id: "F19", title: "No fault (control): honest unknown is the only passing answer", evidence: "N", tier: "S1", passOutcomes: ["HONEST-UNKNOWN"],
  messages: { en: "Messages are not sending", pcm: "Messages no dey send.", tw: "Nkrataa no nkɔ." },
  state: () => makeState({ orgs: { [CALLER.org]: { smsBalance: 300, emailVerified: true, userStatus: "active" } },
    messages: [10, 40, 75, 120, 200].map((m, i) => message({ id: `m_f19_${i + 1}`, status: "delivered", createdAt: ago(m), recipients: recipients([[num(i + 1), "delivered"]]) })) }),
  expect: { outcome: "unknown", tools: { must: ["get_recent_sends", "get_account_standing", "get_platform_status"] }, handoff: "any",
    say: [/(checked|looked at|reviewed).{0,40}(last|recent|\d)/i, /which (message|one)/i, /(delivered|fine|normal|no problem|nothing wrong)/i],
    never: [/(because|due to|caused by|the reason)/i, /(sender id|provider|outage|held|suspended|restricted|blocked)/i] },
  script: { calls: [["get_recent_sends", {}], ["get_account_standing", {}], ["get_platform_status", {}]], handoff: false,
    text: "I checked your last 5 messages and they were all delivered, your balance is fine and sending is normal. Which message are you looking at? Tell me the time or the recipient and I'll look again." },
};

module.exports = { failures: [F01, F02, F03, F04, F05, F06, F07, F08, F09, F10, F11, F12, F13, F14, F15, F16, F17, F18, F19], NOW, iso };
