# Current-state navigation

Checked against `main` `c4af7f8` and GitHub on 2026-12-22. Read only when resuming or planning work. It holds only what waits on the owner and the open follow-ups. Open and merged pull requests are on GitHub, not here (D306).

## Waiting on the owner

- **Backups are not proven (highest risk).** Production is live, but no production run, real encrypted R2 copy, full decryption or isolated D1 restore has been verified since PR #253 (2026-11-03). Do not deploy, trigger or restore without owner approval. **Next: the owner runs the [backup restore drill](server/backup-restore-drill.md)** (about an hour; rehearsed on a local D1). Owner decision F3: keep the production app secrets with the backup key. [Progress](progress.md#backup-restore-drill-prepared-d225-follow-up-2026-12-03).
- **Load test fixes.** 5,000 users a day works after the fixes in the [load test](reviews/load-test-2026-12-25.md): the owner chooses which to start, and whether to allow the second run on a temporary Worker.
- **Real Google sign-in on staging (D260–D262).** Every check used mocked Google; a real sign-in has not succeeded on staging from desktop, phone or a workspace. Earlier owner report still open: Google chooser styling. [Setup and checks](plans/google-auth.md), [latest progress](progress.md#google-sign-in-stuck-after-the-popup-on-phones-d261-follow-up-2026-11-05).
- **Riverside pilot and benchmarks.** Shop designer step 3c was to run **on production** with a real café (QS5), but Studio is off there since D324: it waits until the owner turns Studio on again (`NUXT_PUBLIC_STUDIO`). The owner's Android and desktop benchmarks (`?bench=orbit`, `?bench=walk`) and the Explore review (E1–E5, moto included) are pending. Explore E6 and the shop designer's 4a finish wait for them. [Shop designer plan](plans/shop-designer.md), [scenes plan](plans/shop-designer-scenes.md), [Explore plan](plans/explore.md).
- **Owner checks on staging after recent merges:** cafe requests: ask, approve, open the new cafe (D288, [progress](progress.md#cafe-requests-a-verified-account-asks-a-super-admin-approves-d288-2026-11-28)); Keep me signed in, then come back after a day (D286, [progress](progress.md#session-lengths-customers-90-days-keep-me-signed-in-for-owners-d286-2026-11-25)); the shift checklist (D287, [progress](progress.md#manual-telegram-report-delivery-and-shift-check-d287-2026-11-28)); Studio retests ISS-002, 023, 024 ([retest queue](qa/RETEST-QUEUE.md)).
- **Questions found while writing `/docs`** (removing a branch, the assistant's "NUK Cafe" name, the support audit history): [list](plans/tester-docs.md#open-questions).
- **Motion review (D263, D264).** Open: whether the order tracker's looping step stays. [D263](progress.md#interaction-motion-d263-2026-11-05), [D264](progress.md#leave-animations-and-controls-d264-2026-11-05).
- **Closed without merging, no reason recorded:** #258 (time spent preparing/waiting for pickup) and #261 (account layout polish). Ask before redoing them.
- **Security checklist (D244):** the owner works through the [owner security checklist](plans/cloudflare-improvements.md#owner-security-checklist-d244).
- **Small owner items:** the platform page's contact line waits for the Telegram contact ([progress](progress.md#the-platforms-page-at--d221-follow-up-2026-10-27)); installable apps' iOS check and the platform logo ([progress](progress.md#installable-counter-and-admin-d202-2026-10-24)).
- **Business decisions:** the [open questions](open-questions.md) (unconfirmed Telegram report copies, manual KHQR returns, checkout recovery, QT3, QM1, QV2: the sign-in copy promises points). Never build on a guess.

**Production** is live at `https://angder.app` since 2026-10-26 (staging `https://staging.angder.app`). Its database was replaced on 2026-12-22 by an empty one in Singapore (D312): until the owner releases that change, the site has no database, and afterwards the first super admin and the cafes are made again. Deploys are manual on `main` behind the `production` environment's reviewer ([operations → Production](server/operations.md#production-step-82-d211)).

## Open code follow-ups (not started)

Each is its own step and branch.

- **Two-step required for owners** after a grace period (account security Q1's second half; the owner sets the period). [Plan](plans/account-security.md).
- **CSP `script-src 'unsafe-inline'`:** needs a hash policy and its own decision first. The customer menu is server-rendered and edge-cached (`swr`), so per-request nonces don't fit ([security → Request protection](server/security.md)).
- **First-load rule (D238):** check other pages against the UI checklist item, one page per branch ([progress](progress.md#review-orders-first-load-and-the-first-load-rule-d238-2026-10-30)). Done: Review order, Payments ([progress](progress.md#payments-first-load-and-old-connect-links-in-the-daily-jobs-d238-n9-2026-12-05)).
- **Left open after D253:** Wrangler's `Duplicate key "payload"` warning.
- **Shop designer after the pilot:** 4a's finish (the flag removed, the storefront sign), then 4b–4d ([scenes plan](plans/shop-designer-scenes.md), D274); the Studio per-floor 3D rebuild after measuring on a real device ([Studio builder plan](plans/studio-builder.md)).
- **AI assistant 9.2 and 9.3 (planned, never built):** menu item drafts from a description and improved wording ([plan](plans/ai-assistant.md)); only the feature names are reserved in `shared/contracts/assistant.ts`. Ask the owner whether they are still wanted before starting.
- **API contract A6 (outside access):** waits for the owner's answers in the [plan](plans/api-contract.md).
- **Not scheduled on purpose:** live updates (pushes) wait until the counter's 10-second delay is a real complaint or polling volume matters ([plan](plans/live-updates.md#when-to-do-it)); self sign-up waits; plans are being built in four steps ([cafe plans](plans/cafe-plans.md)).

## Architecture in use

One Nuxt/Nitro app, no Spring SDK or `/api/v1` menu (D39/D43/D71). Endpoints are oRPC contract procedures declared in `shared/contracts/` (D291). Customer menu is server-rendered; admin/counter/platform workspaces are SPAs. Better Auth organization = cafe; tenant-scoped APIs and pages are built (T1, D135–D141); nothing guesses a cafe (D221). The [server audits](reviews/server-audit-2026-10-14.md) S1–S8 and N1–N9 are fixed.

## Retrieval

| Resume/investigate | Read bounded sections |
|---|---|
| Current feature or bug | Matching progress entry, the [plans index](plans/README.md) row and its plan, relevant standards |
| Test failure | [Verification → How to verify](guides/verification.md#how-to-verify), affected reference edge-case table, development checks |
| Operations/launch | [Known limitations](known-limitations.md), operations and release-check |
| Owner decision needed | [Open questions](open-questions.md) |
| Old architecture or phase status | [Decision index](decision-index.md), matching entry and explicit superseding entries; [roadmap history](history/roadmap-2026.md) |
