# Current-state navigation

Checked against `main` `e95630d` and GitHub on 2026-12-05: one pull request is open (below); every branch this page named before is merged. Read only when resuming or planning work. This is a compact summary, not evidence: follow the links for verification and deployment details. Keep it short: when an item merges, move it to "Recently merged" in one line and drop the oldest lines there.

## In review

- **Owner refunds:** check an uncertain reply, stop issuing new refunds at the cutoff, and show the return once on the counter timeline. [Progress](progress.md#owner-refund-recovery-and-cutoff-2026-12-13).

- **Table QR (D305):** rejected scans clear the previous table selection. [Progress](progress.md#invalid-table-qr-clears-the-previous-table-d305-2026-12-11).
- **#350:** old Telegram and channel connect links cleared by daily jobs instead of another cafe's Connect request (audit N9), and the Payments page's first load (D238). [Progress](progress.md#payments-first-load-and-old-connect-links-in-the-daily-jobs-d238-n9-2026-12-05).

## Waiting on the owner

- **Backups are not proven (highest risk).** Production is live, but no production run, real encrypted R2 copy, full decryption or isolated D1 restore has been verified since PR #253 (2026-11-03). Do not deploy, trigger or restore without owner approval. **Next: the owner runs the [backup restore drill](server/backup-restore-drill.md)** (about an hour; rehearsed on a local D1). Owner decision F3: keep the production app secrets with the backup key. [Progress](progress.md#backup-restore-drill-prepared-d225-follow-up-2026-12-03).
- **Real Google sign-in on staging (D260–D262).** Every check used mocked Google; a real sign-in has not succeeded on staging from desktop, phone or a workspace. Earlier owner report still open: Google chooser styling. [Setup and checks](plans/google-auth.md), [latest progress](progress.md#google-sign-in-stuck-after-the-popup-on-phones-d261-follow-up-2026-11-05).
- **Riverside pilot and benchmarks.** Shop designer step 3c runs **on production** with a real café (QS5). The owner's Android and desktop benchmarks (`?bench=orbit`, `?bench=walk`) and the Explore review (E1–E5, moto included) are pending. Explore E6 and the shop designer's 4a finish wait for them. [Shop designer plan](plans/shop-designer.md), [scenes plan](plans/shop-designer-scenes.md), [Explore plan](plans/explore.md).
- **Owner checks on staging after recent merges:** `/docs` and its open questions (removing a branch, the assistant's "NUK Cafe" name, the support audit history) ([progress](progress.md#tester-docs-simple-first-pages-diagrams-and-plain-labels-d295-2026-12-05)); cafe requests: ask, approve, open the new cafe (D288, [progress](progress.md#cafe-requests-a-verified-account-asks-a-super-admin-approves-d288-2026-11-28)); Keep me signed in, then come back after a day (D286, [progress](progress.md#session-lengths-customers-90-days-keep-me-signed-in-for-owners-d286-2026-11-25)); the shift checklist (D287, [progress](progress.md#manual-telegram-report-delivery-and-shift-check-d287-2026-11-28)); Studio retests ISS-002, 023, 024 ([retest queue](qa/RETEST-QUEUE.md)).
- **Motion review (D263, D264).** Open: whether the order tracker's looping step stays. [D263](progress.md#interaction-motion-d263-2026-11-05), [D264](progress.md#leave-animations-and-controls-d264-2026-11-05).
- **Closed without merging, no reason recorded:** #258 (time spent preparing/waiting for pickup) and #261 (account layout polish). Ask before redoing them.
- **Security checklist (D244):** the owner works through the [owner security checklist](plans/cloudflare-improvements.md#owner-security-checklist-d244).
- **Small owner items:** the platform page's contact line waits for the Telegram contact ([progress](progress.md#the-platforms-page-at--d221-follow-up-2026-10-27)); installable apps' iOS check and the platform logo ([progress](progress.md#installable-counter-and-admin-d202-2026-10-24)).
- **Business decisions:** the [open questions](open-questions.md) (authorization at commit, unconfirmed Telegram report copies, manual KHQR returns, checkout recovery, QT2, QT3, QM1, QV2: the sign-in copy promises points). Never build on a guess.

**Production** is live at `https://angder.app` since 2026-10-26 (staging `https://staging.angder.app`). Deploys are manual on `main` behind the `production` environment's reviewer ([operations → Production](server/operations.md#production-step-82-d211)).

## Open code follow-ups (not started)

Each is its own step and branch.

- **Two-step required for owners** after a grace period (account security Q1's second half; the owner sets the period). [Plan](plans/account-security.md).
- **CSP `script-src 'unsafe-inline'`:** needs a hash policy and its own decision first. The customer menu is server-rendered and edge-cached (`swr`), so per-request nonces don't fit ([security → Request protection](server/security.md)).
- **First-load rule (D238):** check other pages against the UI checklist item, one page per branch ([progress](progress.md#review-orders-first-load-and-the-first-load-rule-d238-2026-10-30)). Done: Review order, Payments ([progress](progress.md#payments-first-load-and-old-connect-links-in-the-daily-jobs-d238-n9-2026-12-05)).
- **Left open after D253:** the menu's lazy-load candidates (measure first) and Wrangler's `Duplicate key "payload"` warning.
- **Shop designer after the pilot:** 4a's finish (the flag removed, the storefront sign), then 4b–4d ([scenes plan](plans/shop-designer-scenes.md), D274); the Studio per-floor 3D rebuild after measuring on a real device ([Studio builder plan](plans/studio-builder.md)).
- **AI assistant 9.2 and 9.3 (planned, never built):** menu item drafts from a description and improved wording ([plan](plans/ai-assistant.md)); only the feature names are reserved in `shared/contracts/assistant.ts`. Ask the owner whether they are still wanted before starting.
- **API contract A6 (outside access):** waits for the owner's answers in the [plan](plans/api-contract.md).
- **Not scheduled on purpose:** live updates (pushes) wait until the counter's 10-second delay is a real complaint or polling volume matters ([plan](plans/live-updates.md#when-to-do-it)); self sign-up and billing wait for QT2.

## Recently merged (for orientation)

- **2026-12-12:** cash stops at pay-by, delayed responses stay scoped to their order, and stale cancellations ask the cashier to review (#373). [Progress](progress.md#counter-payment-and-cancellation-follow-the-current-order-2026-12-12).

- **2026-12-12:** the counter offers **Until closing** only when a branch has a scheduled closing time (#372). [Progress](progress.md#until-closing-requires-a-scheduled-closing-time-2026-12-12).

- **2026-12-12:** reorders check the current add-on rules (#371). [Progress](progress.md#order-again-checks-the-current-add-on-rules-2026-12-12).

- **2026-12-12:** reorders report the number of units that fit in the cart (#370). [Progress](progress.md#order-again-reports-how-many-items-fit-2026-12-12).

- **2026-12-12:** the customer cancel sheet shows the current paid or cancelled status (#369). [Progress](progress.md#customer-cancel-sheet-follows-the-current-order-status-2026-12-12).

- **2026-12-12:** the menu keeps in-stock combinations reachable and late stock saves preserve other rows (#368). [Progress](progress.md#sold-out-keeps-available-choices-and-concurrent-switches-accurate-2026-12-12).

- **2026-12-12:** the counter still warns about payments that arrive after a reload (#367). [Progress](progress.md#counter-keeps-later-payment-warnings-after-reload-2026-12-12).

- **2026-12-11:** the counter clears the payment retry once a refresh shows the order is paid (#366). [Progress](progress.md#counter-clears-the-payment-retry-once-the-order-is-paid-2026-12-11).

- **2026-12-11:** the counter keeps typed USD cents when calculating change (#365). [Progress](progress.md#counter-preserves-cents-entered-for-usd-cash-2026-12-11).

- **2026-12-10 (branch, not merged):** flow pages open with a map drawn from their own steps: boxes per step, failure branches, a side panel with the step's words, pictures for Table QR (D304).
- **2026-12-10:** flow pages read in steps, diagrams open to zoom, coloured code, data with reasons, terms in place (D303, #356).
- **2026-12-10:** a standard for explaining flows exactly as the code runs them, Table QR rewritten as its example, a shared Terms page (D302, #355, [flow docs](guides/flow-docs.md)). Next: Review order to the standard.
- **2026-12-09:** `/docs` layout like the Nuxt docs: section tabs in the header, the left column lists only the current section (D301, #354).
- **2026-12-09:** `/docs` describes the whole app: 44 screen pages, 16 behaviours, How it's built, journeys, a demo script (D300, #353, [plan](plans/app-docs.md)). Next: e2e screenshots; the owner's review on staging.
- **2026-12-05:** KHQR **Check again** and the review alert (D298), and the docs checked against the code (#349); tester pages name their screens (#348).
- **2026-12-05:** docs checks: stale tester pages, signature sketches and doc examples type-checked, codes and members, the Explore door test fixed, QV1 answered (D296, D295 follow-ups, D297; #345–#347); tester docs simple-first pages with diagrams (D295, #342, #344); cross-spawn 7.1.1 (#343).
- **2026-12-04:** tester docs at `/docs` (D295, #340, #341); core cafe feature reliability batch: payment returns, Bakong confirmation, checkout eligibility, staff access, uploads, report delivery, two-cafe HTTP permissions, and the D227/D91/D149/D237/D112/D164/D193/D188 follow-ups (D294, #339).
- **2026-12-03:** type-checked tests (D293, #338); backup restore drill runbook (#337); payment validation at commit reproduced (#336); install policy and server promise lint (D292, #334).
- **2026-12-02:** checkout and API reliability audit fixes, OpenAPI constraints and error examples, typed idempotency keys, request IDs, overlapping refreshes (#332).
- **2026-12-01:** OpenAPI coverage and support exit (D291, #330); every endpoint is an oRPC contract procedure.
- **2026-11-28/29:** cafe requests (D288, #323); Bakong rate limits during KHQR recovery (D289, #324); Overview request reduction (D155, #325); Nuxt 4.7 and Nuxt UI 4.13 (D290, #327); session lengths (D286, #321).
- **Earlier:** search the [progress log](progress.md) (newest first) and the [decision index](decision-index.md).

## Architecture in use

One Nuxt/Nitro app, no Spring SDK or `/api/v1` menu (D39/D43/D71). Endpoints are oRPC contract procedures declared in `shared/contracts/` (D291). Customer menu is server-rendered; admin/counter/platform workspaces are SPAs. Better Auth organization = cafe; tenant-scoped APIs and pages are built (T1, D135–D141); nothing guesses a cafe (D221). The [server audits](reviews/server-audit-2026-10-14.md) S1–S8 and N1–N8 are fixed; N9 is partly fixed (above).

## Retrieval

| Resume/investigate | Read bounded sections |
|---|---|
| Current feature or bug | Matching progress entry, the [plans index](plans/README.md) row and its plan, relevant standards |
| Test failure | [Verification → How to verify](guides/verification.md#how-to-verify), affected reference edge-case table, development checks |
| Operations/launch | [Known limitations](known-limitations.md), operations and release-check |
| Owner decision needed | [Open questions](open-questions.md) |
| Old architecture or phase status | [Decision index](decision-index.md), matching entry and explicit superseding entries; [roadmap history](history/roadmap-2026.md) |
