# Core cafe feature reliability batch

Prepared 2026-12-03. This handoff defines **one implementation branch and one PR** for the small and medium fixes below. Complete the active batch before handing it back for review. Use one commit per numbered step. A step that groups closely related findings is one commit. The audit remains the source of findings and evidence. [Project delivery rules](../../AGENTS.md#verification-and-completion) · [Server audit](../reviews/server-security-audit-2026-12-03.md)

## Start here

- Use the current `main` checkout of `nuk-cafe-admin` as the implementation base. The audit and local feature verification used `09a775cb`. Check each finding against the selected base before editing. If existing code and tests already satisfy an acceptance check, cite them and continue with the batch.
- Read [AGENTS.md](../../AGENTS.md) and follow its task-specific reading list. For this batch, start with [atomic writes and idempotency](../server/architecture.md#writing-data), [route permissions](../server/security.md#checklist-for-every-route), [tenant-scoped repositories](../server/repositories.md#the-tenant-rule) and the affected [order and payment rules](../server/data-model.md#orders--payment).
- The reference run passed **187 browser and HTTP tests** and **287 server tests**. That run covered the ordinary feature paths. The check list below adds the missing cases identified in the audit. [Local feature verification](../progress.md#core-cafe-workflow-verification-2026-12-03)
- If an item needs a business or authorization decision, a data repair, or a change that exceeds the agreed batch, record the exact blocker and evidence and continue with the independent steps. Keep the disposition of every active item visible in the final review. Publish a single PR only when authorized. Stop for review before merging or deploying.

## Active batch

### 1. Counter returns and owner refund retries

Use the existing guarded payment return for a paid counter cancellation. Require one cash or KHQR payment row that has no return recorded. Keep the order transition, payment update, event, audit and idempotency reservation in one batch. Check the requested branch on owner refund replay and on the final order read. Preserve compatible replays for keys written before this change and reuse the current wrong-branch refusal. [Paid cancellation finding](../reviews/server-security-audit-2026-12-03.md#paid-counter-cancellation-can-commit-without-returning-a-payment-row) · [Refund replay finding](../reviews/server-security-audit-2026-12-03.md#refund-retries-omit-the-branch-from-the-request-fingerprint) · [Refund policy](admin-refund.md#behaviour)

- A valid paid cancellation or refund records one return. A paid cancellation with a missing payment or a recorded return leaves the order, prior payment details and audit history intact.
- A correct-branch refund replay returns the same order and recorded return without writing again. A different-branch retry returns the existing refusal and no order details. Cover a key stored before this change.
- Verify the [counter tests](../../server/features/orders/tests/counter.service.test.ts), [refund tests](../../server/features/orders/tests/refund.service.test.ts), [counter HTTP flow](../../test/e2e/counter-orders-api.test.ts) and [reports browser tests](../../test/e2e/reports.test.ts).

### 2. Bakong validation and recovery progress

Validate a provider confirmation before either the counter or recovery can treat it as paid. Reject inconsistent success and error responses and amounts that cannot be represented as positive cents or whole riel. Use the established payment matching and review rules for valid transactions. Record a safe outcome for an individual unusable response so the scheduled pass can keep working through other due charges. [Response validation finding](../reviews/server-security-audit-2026-12-03.md#bakong-can-report-both-success-and-an-error) · [Recovery interruption finding](../reviews/server-security-audit-2026-12-03.md#one-invalid-provider-amount-can-interrupt-recovery-for-other-cafes) · [KHQR recovery policy](khqr-recovery.md)

- Invalid provider data produces no financial write. A valid exact match still pays the order, and a valid mismatch still reaches review under the established rules.
- In a local recovery pass with two cafes, an unusable response for one charge leaves a visible non-success outcome and the other cafe's valid charge still settles. Preserve the existing retry window and provider cooldown.
- Verify the [Bakong parser](../../server/features/orders/tests/bakong.test.ts), [counter KHQR check](../../server/features/orders/tests/khqr-check.service.test.ts) and [recovery](../../server/features/orders/tests/khqr-recovery.service.test.ts) tests with fixture provider responses.

### 3. Checkout eligibility at commit

Apply the existing cafe and buyer eligibility rules inside the order creation batch, alongside the existing price, branch, table and time guards. Preserve valid guest checkout, account checkout and an authorized retry of an order that already committed. [Checkout finding](../reviews/server-security-audit-2026-12-03.md#cafe-suspension-and-account-erasure-are-checked-outside-the-final-checkout-write) · [Checkout write](../../server/features/orders/orders.service.ts#L104)

- If the cafe is suspended or the buyer is erased before a new order commits, the current refusal applies and there is no order, line, event, outbox entry or reserved key from that attempt.
- A valid guest or signed-in buyer can still place an order. An authorized replay returns the same order. A table-linked order still requires the active table in the same branch and cafe.
- Verify the [checkout write tests](../../server/features/orders/tests/checkout-d1.test.ts), [shop HTTP tests](../../test/e2e/shop-orders-api.test.ts) and [checkout browser tests](../../test/e2e/shop-checkout.test.ts).

### 4. Staff access and protected accounts

Guard staff creation as a new membership grant and preserve existing staff edits as the path for role and branch changes. Apply erased-account eligibility consistently to credential recovery, owner selection and grants, and active owner checks. Recheck protected target status inside the platform sign-out batch. [Staff creation finding](../reviews/server-security-audit-2026-12-03.md#staff-creation-can-replace-access-granted-concurrently) · [Erased-account finding](../reviews/server-security-audit-2026-12-03.md#erased-accounts-remain-eligible-for-credential-recovery-and-ownership) · [Sign-out finding](../reviews/server-security-audit-2026-12-03.md#account-sign-out-checks-the-protected-role-before-the-batch)

- A conflicting staff grant preserves the first committed role, branch memberships and audit history. Ordinary staff creation, access edits and last-owner guards still work.
- An erased account stays visible in historical reads and cannot acquire new credentials or cafe access. It cannot count as an active owner. Refused writes leave credentials, memberships and audit history intact.
- An account protected as a superadmin by commit time keeps its sessions. Signing out an eligible account with zero sessions retains its existing behavior.
- Verify the [staff service tests](../../server/features/identity/tests/staff.service.test.ts), [platform account tests](../../server/features/identity/tests/accounts.service.test.ts) and [cafe owner tests](../../server/features/tenants/tests/tenants.owners.test.ts).

### 5. Uploaded photos

Reconcile uncertain database acknowledgements before deleting stored objects. Follow the existing cleanup path for confirmed uncommitted uploads. [Upload cleanup finding](../reviews/server-security-audit-2026-12-03.md#media-upload-cleanup-assumes-a-failed-database-call-did-not-commit)

- A committed upload stays usable after an uncertain acknowledgement. A confirmed failed upload still gets cleaned up. Exercise both upload paths with local storage fixtures.
- Verify the [media service tests](../../server/features/media/tests/media.service.test.ts) and [photo browser tests](../../test/e2e/photos.test.ts).

### 6. Report delivery

Recheck the current destination before starting each outbound part and preserve the text checkpoint and original idempotency key. [Telegram report finding](../reviews/server-security-audit-2026-12-03.md#a-report-can-still-start-sending-its-csv-after-a-disconnect)

- A saved disconnect stops a later outbound part from starting. Text already delivered stays checkpointed and a retry preserves that record. A connected destination can still receive the report and CSV. Use the existing behavior for a send already in progress.
- Verify the [notification service tests](../../server/features/notifications/tests/notifications.service.test.ts) and [reports browser tests](../../test/e2e/reports.test.ts).

### 7. Two-cafe HTTP coverage and integrated verification

Use the full [two-cafe HTTP permission matrix](../reviews/server-security-audit-2026-12-03.md#two-cafe-http-permission-coverage) as the checklist. It covers reports and exports, orders and branch roles, customer ownership, staff and private photos, support visits, temporary passwords, Telegram destinations and table QR checkout. Reuse existing real HTTP fixtures and count equivalent cases already present. For each missing case, pair a permitted action with the expected refusal and verify that refused writes leave related records intact. Keep feature-specific cases with their owning tests and share the two-cafe setup where it reduces duplication. Steps 1–6 should pass their focused checks before the integrated run. [Counter HTTP setup](../../test/e2e/counter-orders-api.test.ts) · [Shop HTTP setup](../../test/e2e/shop-orders-api.test.ts)

## Whole-batch completion

1. Exercise new safeguards in focused tests, including the project's guard-removal check. Preserve existing permissions, tenant scope, version and retry behavior, financial records and atomic audit writes.
2. Run `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm audit --audit-level high` and the affected e2e suites. Run the full local e2e suite when a shared or app-wide change calls for it. Use seeded accounts, temporary databases and provider fixtures. Follow the [development checks](../guides/development.md#tests) and keep the real HTTP shift scenario in the regression set.
3. Record each item's outcome and supporting tests in [progress](../progress.md). Separate local, CI and live evidence. List any skipped or blocked checks with their specific reason. Submit the completed batch for a single review and stop at the project review boundary.

## Findings held for later

These findings remain in the audit. The reasons below tell the implementation agent when to stop expanding the active batch.

| Area | Follow-up |
| --- | --- |
| Sign-in and support | Review the high-priority email verification and two-step session finding against the installed Better Auth behavior, including existing signed-in and Google flows. Review the support code attempt reservation under its own rolling-window rules. The owner decides recent password confirmation for temporary credentials. [Sign-in, support and password findings](../reviews/server-security-audit-2026-12-03.md#findings) |
| Guest identity and table QR rotation | Coordinate guest retirement, checkout and historical cancellation attribution as one larger change. Treat environment QR key rotation as an operational procedure with a coordinated revocation and reissue plan. [Guest and table findings](../reviews/server-security-audit-2026-12-03.md#public-checkout-and-table-qr-follow-up) |
| KHQR reconciliation and cooldown | Plan the change that gives each charge a consistent outcome across manual confirmation, provider confirmation and scheduled recovery. Include a policy for existing conflicting records. Review alerting and operator recovery for long cooldowns separately from provider response validation. [Charge reconciliation](../reviews/server-security-audit-2026-12-03.md#a-khqr-charge-can-appear-as-both-an-accepted-payment-and-a-review-case) · [Cooldown finding](../reviews/server-security-audit-2026-12-03.md#bakong-can-report-both-success-and-an-error) |
| Telegram linking and history | Keep private-link authority at redemption, late removal events and erasure of generated names together for the next notification review. The owner decides whether reconnecting should resume old queued reports. [Telegram findings](../reviews/server-security-audit-2026-12-03.md#telegram-and-delivery-follow-up) |
| Cafe requests | The owner decides which applicant eligibility rules apply at approval and what queued or failed decision email may retain after erasure or an address change. [Platform findings](../reviews/server-security-audit-2026-12-03.md#platform-administration-follow-up) |
| Logging and backups | Keep live token-path logging verification, the browser diagnostic payload and rate limit, and the backup and restore findings in operational follow-up. [Logging findings](../reviews/server-security-audit-2026-12-03.md#findings) · [Backup findings](../reviews/server-security-audit-2026-12-03.md#backup-and-recovery-follow-up) |
| Owner-deferred areas | The assistant and deployment workflow reviews stay deferred at the owner's request. Loyalty and vouchers remain a deferred feature phase. [Assistant audit](../reviews/server-security-audit-2026-12-03.md#admin-assistant-follow-up) · [Deployment audit](../reviews/server-security-audit-2026-12-03.md#deployment-workflow-follow-up) · [Phase 7](../progress.md#phase-7-loyalty-and-vouchers-deferred-by-the-owner-2026-09-30-d115) |

## Prompt for the implementation agent

> Read `AGENTS.md` and `docs/plans/core-feature-reliability-batch.md` in the selected NUK Cafe Admin checkout. Verify the active findings against current `main`, then complete the active batch on one branch with one commit per numbered step. Use `docs/reviews/server-security-audit-2026-12-03.md` for evidence and follow the acceptance checks in the handoff. Continue independent work if an owner decision blocks a step. Run the final verification for the batch and return a single review summary. Keep deferred work out of the branch. Publish one PR only if I authorize it and stop before merge or deployment.
