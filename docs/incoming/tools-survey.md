# Diagnostic tool survey across Kevin's products (2026-12-13)

Source: a read-only survey agent that read each repo's docs, models and status enums. Nothing here was verified by running code. P = a stored row proves it, I = inferred from current state, N = nothing stored. Items the agent was unsure of are marked GUESS. Repos are under `~/Documents/GitHub/`.

## 1. Per project

### Turbo (student ride-hailing and wallet, Postgres; `turbo-api-emails` is a copy with no new code)
Customers: students (wallet, rides) and drivers. Student identity: `users.id` = `students.user_id`.

| Question | Data | P/I/N | bevin-core | Tool, tier |
|---|---|---|---|---|
| Topped up, no money | `topups` (status, `validation`, `flagged`, `refused_by_provider`, `resolution`), `provider_events` | P | payments, money (GUESS: Payaza not Conduit) | get_recent_payments S1 |
| Balance wrong / fare held | `wallets.balance_pesewas`, `reserved_pesewas`, `holds`, `ledger_entries` | P | ledger, money | get_wallet_state S2, get_recent_ledger S2 |
| Driver never came / cancelled | `rides.status`, `cancel_by`, `cancel_reason_code`, `flags`, `ride_events` | P | fulfillment | get_order_status S1 |
| Charged for cancelled ride | `holds.status`, `ledger_entries` | P | ledger | get_refund_status S2 |
| Cannot book | `students.verification_status`, `users.status` | P | none | get_account_standing S1 (suspension reason S3) |
| No push / receipt / SMS | `notifications`, `email_outbox`, `devices.failures` | P | telemetry | get_notification_deliveries S1 |
| SOS incident | `incidents`, `incident_events` | P | none | S3 human only |
| Change phone / lost SIM | none | N | none | S3 human only |

Notes: money is integer pesewas. Never return the ride PIN.

### Pharma (multi-branch distributor, Postgres, TypeScript)
Customers: pharmacies, clinics, wholesalers (`customer_users` linked to `customers`; every table has `org_id`).

| Question | Data | P/I/N | bevin-core | Tool, tier |
|---|---|---|---|---|
| Paid, order not confirmed | `payments`, `customer_orders.payment_status`, `fulfilment_status`, `receivable_entries` | P | payments, fulfillment | get_recent_payments S1 |
| Where is my delivery | `deliveries.status`, `delivery_events`, `customer_orders.status` | P | fulfillment | get_order_status S1 |
| Refund / credit note | `refunds`, `credit_notes` | P | payments, ledger | get_refund_status S2 |
| Prescription order held | `prescriptions.status` | P | none | S3 (health data) |
| Cannot log in / pending | `customer_users.status` | P | auth | get_account_standing S1 (rejection reason S3) |
| Credit limit / invoice balance | `customers.credit_limit_pesewa`, `invoices`, `receivable_entries` | P | ledger, money | get_wallet_state S2 variant |
| Did I get the SMS/email | `notification_outbox` | P | none | get_notification_deliveries S1 |
| Recalled / out of stock | `recalls`, `stock_lots.status` | P | none | S0/S1, low value (GUESS) |

Notes: Cloud Run background jobs run unreliably (PROGRESS #72), so "pending" may be job lag. Paystack has only run against a stub (#49). Two pending payments on one order can both succeed (#51).

### Academicx (school management, Mongoose, one service and DB per school)
Customers: parents, pupils, teachers, school admins.

| Question | Data | P/I/N | bevin-core | Tool, tier |
|---|---|---|---|---|
| Paid fees, not reflected | `Transaction` (`status` free string, `payment_processor`, `kind`, `review.*`, `expiry.reason`, `reversal.failure`, `conduit_ref`) | P | conduit-client, payments, ledger | get_recent_payments S1 |
| Payment held / pending forever | `Transaction.status='Review'`, `expiry` | P | payments | same, class held_for_review |
| Pay link broken | `PayLink` (`token_hash`, `revoked_reason`, `inits[]`) | P | none | get_pay_link_state S1 (never the token) |
| What do I owe | `Invoice`, `Fee`, `studentFinance` | P | money | get_wallet_state S2 |
| SMS credits / SMS not received | `SmsLedger`, `Notification.delivery_status` | P | ledger | get_notification_deliveries S1, get_sms_credit_state S2 |
| Report card / OTP not arriving | `ReportCardAccess` (TTL, row vanishes), `Parent.account_status` | P short-lived | auth | get_account_standing S1 |
| Exam submitted, no result | `ExamResult.status`, `approval_status`, `Exam.status` | P | none | get_exam_attempt_status S1 (status only, never scores) |
| Child withdrawn | `Student.profile.enrollment_status` | P | none | account standing S1 |

Notes: `Transaction.student_id` is a string, sometimes an application id. Ownership is by relation (`Parent.children[].student`). Scores and report cards are minors' data, S3.

### Conduit and payment-gatway (internal payment hubs, Mongoose)
Customers: Bevin products and their developers. payment-gatway is older (GUESS: lower priority).

| Question | Data | P/I/N | bevin-core | Tool, tier |
|---|---|---|---|---|
| Payment stuck / failed | `Transaction.status`, `providerRef`, `method`, `disbursementStatus` | P | conduit-client, payments | get_recent_payments S1 |
| Webhook not received | `WebhookDelivery` | P | conduit-client (signature verify) | get_webhook_deliveries S1 |
| Disbursement not arrived | `Disbursement.status`, `attempts`, `failureReason` | P | ledger | get_disbursement_status S2 |
| Refund status | `RefundRequest.status` | P | conduit-client | get_refund_status S2 |
| Pay code not working | `PayCode.status` | P | conduit-client | get_order_status S1 |
| API key rejected | `ApiKey` scopes, `Product.status` | P state, N event | auth | get_api_access_state S2 (deferred) |
| Org suspended | payment-gatway `Organization.subscription.status` | P | none | state only, reason S3 |

Notes: the owner is a product, not a person. Never output split or commission fields (`platformMargin`).

### Ghana-Tiktok-Backend / RIVO (FastAPI + Beanie/Mongo)
| Question | Data | P/I/N | Tool, tier |
|---|---|---|---|
| Subscribed, still paywalled | `User.subscriptionStatus`, `Subscription` | P (current state only) | get_subscription_state S2 |
| Webhook never matched | `process_revenuecat_event` returns None silently | N | gap |
| Video not showing | `Reel.status`, no reason field | P state / N reason | get_content_status S1, reason S3 |
| Payout not received | `CreatorPayout` (`amountOwed` float USD) | P | get_payout_status S2 (creators off for launch) |

### fyp-management-system (university FYP portal, Mongoose, multi-school via `schoolId`)
`FYP_SUPPORT_CHAT_FLOW.md` is already a written support script and the best direct source.

| Question | Data | P/I/N | Tool, tier |
|---|---|---|---|
| Did not get the email | `EmailLog` (90-day TTL), `EmailRetry` | P ("sent" = provider accepted only) | get_notification_deliveries S1 |
| SMS OTP missing | `SmsLog` | P | same |
| Cannot sign in | `User.status`, `failedLoginAttempts`, `lockedUntil`, `School.isActive` | P | get_account_standing S1 (suspension reason S3) |
| Help request status | `HelpRequest` (customer supplies HELP-xxxx) | P | get_support_request_status S1 |
| Proposal / supervisor request / milestone | `ProjectProposal.status`, `SupervisorRequest.status`, `Milestone.status` | P | get_order_status (workflow item) S1 |
| Marks, grades, corrections | `Project` grade fields, `RecordCorrection` | P | S3 |

### Texify (confirmation only)
Doc families map onto: `Transaction`, `CheckoutLink`, `Message`/`EmailMessage` (bounced, complained, suppressed), `Suppression`, `WebhookEndpoint`/`WebhookDelivery`, `ScheduledMessage`, `SenderId`, org wallet. Two additions to the Texify doc: a payments tool over `Transaction`/`CheckoutLink` (the doc defers payments to S3), and a suppression check.

## 2. Cross-project families
Common inputs: `window_hours` (1..168), `status` (enum), `limit` (1..10), opaque `reference` the customer gave. Never an identity field.

- **A. payments_and_refunds** (Turbo, Pharma, Academicx, Conduit, payment-gatway, Texify). Tools: get_recent_payments S1, get_refund_status S2. Facts: normalised `state` (pending, processing, succeeded, failed, abandoned, held_for_review, refunded, reversed), `amount_pesewas` integer, `currency`, `channel`, `credited` boolean, `age_minutes`. Failure classes: not_completed_by_payer, provider_refused, provider_unavailable, amount_mismatch, expired, duplicate, reversed_by_network, awaiting_review, unknown. Builds on payments, conduit-client, money, fulfillment.
- **B. wallet_and_balance** (Turbo, Texify, Academicx, Pharma credit). Tools: get_wallet_state S2, get_recent_ledger S2. Facts: balance, reserved, `low_balance`, ledger entries with closed type enum (topup, debit, hold, release, charge, refund, adjustment, reversal). Builds on ledger, money. Adjustment notes never passed through.
- **C. orders_deliveries_workflow_items** (Turbo, Pharma, Conduit, FYP, Academicx). Tool: get_order_status S1. State enum: placed, in_progress, awaiting_party, completed, cancelled, failed; `awaiting` (customer, staff, provider, system); up to 5 timeline entries. Builds on fulfillment. Most manual mapping.
- **D. account_standing** (all). get_account_standing S1 (S2 variant adds balance and limits). `account_state` (active, pending_approval, restricted, locked_temporarily, deactivated), `email_verified`, `locked_until`, `verification_state`, `organisation_active`. No reason ever. Builds on auth.
- **E. messages_sent** (all). get_notification_deliveries / get_recent_sends S1, get_sender_or_domain_status S1. Inputs add `channel`, `kind` (closed template ids), `recipient_last4`. Failure classes: provider_refused, invalid_recipient, suppressed, bounced, no_credits, no_device_token, skipped_by_preference, gave_up_after_retries, accepted_not_confirmed, unknown. No existing package: the biggest new shared piece. "Sent" must never be output as "delivered".
- **F. webhooks_and_integrations** (Texify, Conduit, payment-gatway). get_webhook_deliveries S1. Endpoint host only.
- **G. scheduled_jobs** (Texify only today). Do not build generically yet.
- **H. platform_status** (all). get_platform_status S0. Needs a customer-safe endpoint in each product.
- **I. subscription_state** (RIVO, payment-gatway). get_subscription_state S2. Small, skip in wave one.

## 3. Gaps (nothing stored)
- Turbo: provider prompt timeouts only partly recorded; no per-request API logs; no phone-change flow; `notifications.sent` means FCM accepted only.
- Pharma: no audit-log read endpoint (#22); no stored reason for failed `fulfilment_status`; no recipient-side proof for simple-confirm deliveries (#76); claim status never leaves `recorded` (#34). Add a `failure_class` column on `payments` and `deliveries` if wanted.
- Academicx: `ReportCardAccess` rows self-delete (TTL); `Transaction.status` unvalidated; no log when a pay link is rejected; Paystack MoMo failures only in free text.
- Conduit / payment-gatway: no request-level log for rejected API calls (bad key, 429); idempotency store may keep only the last response.
- RIVO: RevenueCat events not stored; unmatched webhooks dropped silently.
- FYP: `EmailLog` has a 90-day TTL; bounces invisible; no password-reset audit beyond lockout fields.
- All: money that left the customer but has not yet reached us has no row until the webhook arrives. Return `none_found` plus coverage only.

## 4. Risks and oddities
- **Ownership differs per product:** Turbo `student_id`; Pharma `customer_users` to `customers.id` plus `org_id`; Academicx parent to children by relation; Conduit/payment-gatway owner is a product or organisation; FYP `User` plus `schoolId`; RIVO `userId` string; Texify user then organisation. Adapters must compute `owner_ref` per row.
- **Money types:** Turbo, Pharma, Academicx mostly integer pesewas. Conduit and conduit-client use major units. RIVO `amountOwed` is a USD float. Academicx still has float fields on `Transaction` (migration F2 pending). Normalise to integer minor units plus currency with `@bevingh/money` and refuse floats.
- **Free text never passed through:** Turbo `topups.resolution_note`, `cancel_note`, `rating_comment`, `support_messages.body`; Pharma `notification_outbox.last_error`, `payload`; Academicx `Transaction.payment_details.gateway_response`, `review`, `reversal.failure`, `Complaint`; Conduit `Disbursement.failureReason`, `WebhookDelivery.response`; FYP `EmailLog.error`, `SmsLog.error`; payment-gatway `gatewayResponse.rawResponse`; Texify `errorMessage`.
- **S3 by data type:** Pharma prescriptions and product names; pupil scores, report cards, conduct; FYP grades; Turbo SOS incidents, Ghana Card fields, trusted contacts, live location; suspension reasons everywhere; account numbers and API key secrets.
- **Tenancy:** Academicx one service and DB per school (isolation by deployment, test anyway). FYP multi-school in one DB. Pharma multi-org. The executor's `ws` claim must map to these.
- **Status inconsistencies:** Conduit `permanently_failed` in docs but only 4 `Transaction` statuses; payment-gatway has `cancelled`; Turbo topups have `abandoned`. A normalised enum with a mapping table in each adapter is required.
- **Identity:** Pharma customers log in via `customer_users` (separate JWT secrets, WP22), so tokens must name which login table the id belongs to. Turbo drivers and students share `users`, so role must be a claim.
- **Eventual consistency:** Turbo, Pharma, Academicx use outboxes and background jobs. "Pending" can be normal for minutes. Include `age_minutes` and an expected-delay constant.
- **Existence leak:** FYP's support flow says never confirm whether an account exists. The tool layer must not leak existence either (same `none_found`).

## 5. Recommended first wave (agent's view)
1. payments_and_refunds (6 of 8 products, builds on existing code).
2. messages_sent (all 8, highest P ratio).
3. account_standing (cheap, S1, builds on auth).
4. wallet_and_balance (S2, needs the step-up decision).
5. orders_deliveries_workflow_items (last: most manual mapping).
Wave two: webhooks, subscription_state, platform_status, scheduled jobs, API-access state.

Note: for the January Texify deadline the plan in `TOOLS_PLAN.md` reorders this: messages_sent, account_standing (with balance), platform_status and scheduled jobs first, because those are Texify's five tools.
