# Current-state navigation

Snapshot reviewed against main `ff2ca27` and GitHub's PR list, 2026-11-06. Read only when resuming or planning work. This is a compact navigation summary, not evidence of a deployment or replacement for the relevant progress row. Update it when active work changes.

## In review

- **Tester docs at `/docs` (D295):** the layer, every area and Shared behaviours merged ([#340](https://github.com/kimsourly1912/nuk-cafe-admin/pull/340), [#341](https://github.com/kimsourly1912/nuk-cafe-admin/pull/341)). In review, [#342](https://github.com/kimsourly1912/nuk-cafe-admin/pull/342): every page simple-first with Mermaid diagrams and plain labels (`CAFE-R1`). Owner check on staging: `/docs`, and the open questions (removing a branch, the assistant's "NUK Cafe" name, the support audit history). [Progress](progress.md#tester-docs-simple-first-pages-diagrams-and-plain-labels-d295-2026-12-05).

- **Backup failure diagnostics (D227 follow-up).** Fixed codes and bounded provider responses keep raw provider text and signed URLs out of Workflow errors and Ops alerts. [Progress](progress.md#backup-failure-diagnostics-d227-follow-up-2026-12-04).

- **Table QR key rotation (D91 correction).** The runbook coordinates an environment key change with per-table reissue, scan checks and replacement of printed copies. [Progress](progress.md#table-qr-key-rotation-d91-correction-2026-12-04).

- **Browser diagnostics (D149 follow-up).** Browser reports carry a fixed error code, app area and optional validated build ID. A dedicated Worker rate limit keeps the reports independent of menu traffic. [Progress](progress.md#structured-browser-diagnostics-d149-follow-up-2026-12-04).

- **Telegram alert names on account erasure (D237 follow-up).** Account deletion redacts generated customer names in saved order and payment alerts. Migration `0071` covers accounts erased before the migration. [Progress](progress.md#telegram-alert-names-on-account-erasure-d237-follow-up-2026-12-04).

- **Delayed Telegram removals (D112 and D164 follow-up).** A webhook removal or demotion changes only matching connections that predate the event. Cafes sharing a chat or channel keep their own connection history. [Progress](progress.md#delayed-telegram-removals-d112-and-d164-follow-up-2026-12-04).

- **Private Telegram link authority (D112 follow-up).** Redemption checks that the issuer still owns the active cafe in the same batch that connects the chat. [Progress](progress.md#private-telegram-link-authority-d112-follow-up-2026-12-04).

- **Support code attempt limits (D193 follow-up).** Code checks reserve a slot before verification. The five-slot rolling limit applies per super admin across cafes and sessions. [Progress](progress.md#atomic-support-code-attempt-limits-d193-follow-up-2026-12-04).

- **Email verification with two-step sign-in (D188 follow-up).** Email links confirm the address and preserve any existing browser session. Password and Google sign-in still require the code before establishing a new session for a two-step account. [Progress](progress.md#email-verification-with-two-step-sign-in-d188-follow-up-2026-12-03).

- **Core cafe feature reliability batch (D294).** Seven steps cover payment returns, Bakong confirmation, checkout eligibility, staff and account access, upload reconciliation, report delivery, and two-cafe HTTP permissions. [Progress](progress.md#core-cafe-feature-reliability-batch-d294-2026-12-03).

- **Payment validation at commit (checkout review follow-up 2).** Commit-time rate and deadline checks, and the competing pay/cancel/ready/complete/refund commands, were reproduced and found protected; tests only. A command already in flight still commits after its staff member is disabled or the cafe is suspended. That is now an owner question. [Progress](progress.md#payment-validation-at-commit-checkout-review-follow-up-2-2026-12-03).

- **Type-checked unit and e2e tests (D293).** `pnpm typecheck` now checks `test/unit` and `test/e2e` through `test/tsconfig.json`; 32 errors fixed, mostly mock drift from the contracts and `NuxtPage` typing; one `@types/node` through a pnpm override. [Progress](progress.md#type-checked-unit-and-e2e-tests-d293-2026-12-03).

- **Counter queue trace evaluation (D291 follow-up).** A seeded HTTP probe separated branch authorization, validation and the queue service. The local timings support keeping tracing off until there is a measured shift-latency problem to diagnose. [Progress](progress.md#counter-queue-trace-evaluation-d291-follow-up-2026-12-02).

- **OpenAPI query constraints (D291 follow-up).** The generated spec describes enum filters, pagination and required delete versions. All eleven required API reliability audit fixes are in [draft PR #332](https://github.com/kimsourly1912/nuk-cafe-admin/pull/332). [Progress](progress.md#openapi-query-constraints-d291-follow-up-2026-12-02).

- **OpenAPI error examples (D291 follow-up).** Checkout, counter payment and refund responses document their recovery codes and the standard HTTP error body. [Progress](progress.md#openapi-error-examples-d291-follow-up-2026-12-02).

- **Typed idempotency keys (D291 follow-up).** The client requires a key for every API procedure that checks one on the server. [Progress](progress.md#typed-idempotency-keys-d291-follow-up-2026-12-02).

- **Frontend request IDs (D46 follow-up).** API errors carry the request ID through wrapping. Load alerts show the ID for server failures when available. [Progress](progress.md#frontend-request-ids-d46-follow-up-2026-12-02).

- **Overlapping query refreshes (D30 and D173 follow-up).** The newest eligible read sets freshness, and cancelled reads cannot change the session. [Progress](progress.md#overlapping-query-refreshes-d30-and-d173-follow-up-2026-12-02).

- **Manual Telegram report recovery (D287 follow-up):** check or continue the saved send after closing the dialog or reloading the same tab. [Progress](progress.md#recover-manual-telegram-report-delivery-d287-follow-up-2026-12-01).

- **Recorded KHQR return amounts (D233 follow-up):** payment detail and returns use the issued charge’s currency and amount. [Progress](progress.md#recorded-khqr-amounts-on-payment-returns-d233-follow-up-2026-12-01).

- **KHQR currency switching (D130 follow-up):** the counter can confirm only the active currency’s current QR. [Progress](progress.md#khqr-confirmation-follows-the-selected-currency-d130-follow-up-2026-12-01).

- **Checkout reliability (D100 follow-up):** a fresh quote is required for a new order. A reload in the same tab, cafe and buyer recovers the original order when the customer retries the same submission. Rate limits show a wait and key conflicts link to Your orders. [Progress](progress.md#checkout-recovery-after-a-lost-reply-d100-follow-up-2026-12-01).

- **Nuxt and Nuxt UI upgrade (D290), branch `chore/upgrade-nuxt-4-7-ui-4-13`:** Nuxt 4.7.0 and Nuxt UI 4.13.1, including the SSR fetch type update, the form-error animation patch, and the platform account picker fix. [Progress](progress.md#nuxt-47-and-nuxt-ui-413-d290-2026-11-29).

- **Cafe requests (D288), PR #323:** a verified account asks for a cafe on Your cafes; a super admin approves (New cafe's plan in one batch with the request's guard) or rejects in the console's Requests. Migration `0069` (renumbered after main took `0068`). Owner check on staging: ask, approve, open the new cafe. [Progress](progress.md#cafe-requests-a-verified-account-asks-a-super-admin-approves-d288-2026-11-28).

- **Telegram report retries and staging shift check (D287):** reserve manual sends before contacting Telegram, retry only definite failures, and expose uncertain delivery in the existing dialog and Telegram history. The staging shift checklist covers Google, the table QR, two counters and the report. See [progress](progress.md#manual-telegram-report-delivery-and-shift-check-d287-2026-11-28).

- **Server P2 reliability fixes (D267), PR #268:** B3–B7 payment/QR guards, consistent order/report reads, atomic confirmation attempts and promotion-scoped retries. Updated against main `ff2ca27`; preserves the customer-order index and KHQR recovery from merged PR #267 (D265/D266). Original head CI passed all six browser shards; the integrated revision must pass fresh PR checks before merging. [Progress](progress.md#server-p2-reliability-fixes-d267-2026-11-06).

- **Session lengths (D286), branch `ccr-7be58e3e-cmcyfi`:** customers 90 days renewed while used; Keep me signed in on the admin's sign-in (owners, 30 days from sign-in). Migration `0067`. Owner check on staging: tick it, come back after a day. [Progress](progress.md#session-lengths-customers-90-days-keep-me-signed-in-for-owners-d286-2026-11-25).

- **Fewer Overview requests (D155 amendment), branch `ccr-61ebb4f4-q02euu`:** request-reduction plan step 5. Today and the opening-hours step one read each, one read per address per checklist run, only the required checks while hidden: 9 + 2 × branches reads → 8 (4 hidden). [Progress](progress.md#fewer-api-requests-step-5-the-overview-d155-amendment-2026-11-28)

## Waiting on the owner

- **Backups are not proven (highest risk).** PR #253 (export polling contract) merged 2026-11-03; no production run, real encrypted R2 copy, full decryption or isolated D1 restore has been verified since. Do not deploy, trigger or restore without owner approval. **Next: the owner runs the [backup restore drill](server/backup-restore-drill.md)** (about an hour). Prepared 2026-12-03 and rehearsed on a local D1. The old restore steps would have failed (F1: a raw dump doesn't load with foreign keys enforced; fixed by `ops/backup/restore/order-dump.mjs`). Owner decision F3: keep the production app secrets with the backup key. [Progress](progress.md#backup-restore-drill-prepared-d225-follow-up-2026-12-03).
- **Google sign-in on staging (D260–D262).** Merged: #255, #256, #257 (popup), #259 (admin/counter/platform + two-step), #260 (app-wide COOP), #264 (phone popup returning to the original tab). Every one was checked with mocked Google only; a real Google sign-in has not succeeded on staging from desktop, phone or a workspace. Earlier owner reports still open: Google chooser styling. [Setup and checks](plans/google-auth.md), [latest progress](progress.md#google-sign-in-stuck-after-the-popup-on-phones-d261-follow-up-2026-11-05).
- **Motion review on staging (D263, D264; #262, #263, #265).** Cart and counter board feel, field error leave, quantity roll, Clear order, checkbox tick. Open: whether the order tracker's looping step stays. [D263](progress.md#interaction-motion-d263-2026-11-05), [D264](progress.md#leave-animations-and-controls-d264-2026-11-05).
- **Closed without merging, no reason recorded:** #258 (time spent preparing/waiting for pickup) and #261 (account layout polish). Ask before redoing them. (#254 and #196 were redone at the owner's request: D265, D266.)
- **Security checklist (D244):** the owner works through the [owner security checklist](plans/cloudflare-improvements.md#owner-security-checklist-d244).
- **Small owner items:** the platform page's contact line waits for the Telegram contact ([progress](progress.md#the-platforms-page-at--d221-follow-up-2026-10-27)); installable apps' iOS check, platform logo (QT1) ([progress](progress.md#installable-counter-and-admin-d202-2026-10-24)).
- **Production** is live at `https://angder.app` since 2026-10-26 (D211–D214; staging `https://staging.angder.app`). Deploys are manual on `main` behind the `production` environment's reviewer ([operations → Production](server/operations.md#production-step-82-d211)). Left of 8.2: the backups above. [Phase 8](progress.md#phase-8-launch).

## Open code follow-ups (not started)

Each is its own step and branch.

- **Shop designer (D273):** step 1 (the prototype) approved by the owner on staging and step 2a (the server) merged (2026-11-10). Step 2b, the editor on saved layouts (Dining tables → Design shop and View in 3D), merged (2026-11-10). Steps 2c (the viewer) and 3a (custom table looks, `furniture:manage`, migration `0059_custom_looks`) merged (PR #281). Step 3b, look photos (migration `0060_look_photos`), merged (PR #282). Step 2d, the editor finish (quick actions beside the selection, corner handles to resize, lengths typed on the plan, "Saved by"; editing kept on phones; no migration), merged (PR #284). Step 3d, chair and fixture looks that save (migration `0061_item_looks`), their photo, pictures on the built-in looks and the **Furniture looks** page, merged (PR #285); support visits read looks (QS3 answered, D193 amended). Open: QS1 (renders or photos for built-in looks). The editor and viewer polish merged in PR #287. The 3D reliability follow-up comes before expansion ([progress](progress.md#shop-designer-3d-reliability-d273-2026-11-11)). Steps 3g (people and pets, generated from code until the owner's CC0 models; QS4 answered) merged (PR #289) and 3h (Neighborhood lane as an internal test scene with its benchmark, `?bench=orbit`) merged (PR #290), waiting for the owner's Android and desktop benchmark. Steps 3e (a chair's or fixture's own height, QS2, migration `0062_item_look_heights`; picking a piece in 3D) and 3f (more furniture) merged in one PR (PR #291). Step 4a's groundwork (the scene saved per branch with the layout, migration `0063_layout_scene`, and View in 3D's Scene panel, still behind the scenes flag) built before the pilot at the owner's choice, waiting for review on staging. Next: 3c, the pilot with a real café at the Riverside branch, **on production** (QS5 answered); after it and the owner's benchmark, 4a's finish (the flag removed, the storefront sign), then 4b–4d ([scenes plan](plans/shop-designer-scenes.md), D274). [Shop designer plan](plans/shop-designer.md).
- **Shop Studio (D276):** dedicated workspace for layout editing and 3D preview, merged (PR #298). [Progress](progress.md#shop-studio-d276-2026-11-12).
- **Studio editor revision (D277):** sidebar shell, one toolbar, panels and Properties revised from the owner's editor reference, built for review on `ccr-9ecc4383-28ktu8`. [Progress](progress.md#studio-editor-revision-d277-2026-11-12).
- **Studio canvas like Figma (D278):** PR 1 and PR 2 merged (PRs #303, #304). PR 3 (multi-select, smart guides, Alt distances) built on `claude/practical-heisenberg-lixhue`; D278 is then complete. [Progress](progress.md#studio-canvas-like-figma-pr-3-several-at-once-d278-2026-11-12).
- **Studio follows Figma QA:** [retest queue](qa/RETEST-QUEUE.md). PRs #307–#310 merged (Phase 5 with D279 in #310). Fifth PR (the remaining small items) merged in #311. ISS-002, 023, 024 wait for the tester. [Progress](progress.md#studio-follows-figma-qa-fifth-pr-the-remaining-small-items-d278-2026-11-13).
- **Explore (D275):** planned 2026-11-11 (decisions delegated by the owner, [plan](plans/explore.md)); **E1 (walk and map) merged** in PR #293 and deployed to staging, behind `NUXT_PUBLIC_EXPLORE`. **E2 (tuk-tuk) merged** in PR #294 and deployed to staging. **E3 (branch data) merged** in PR #295. **E4 (real branches) merged** in PR #296. **E5 (moto) built for review** on `codex/explore-e5-moto` ([progress](progress.md#explore-e5-moto-d275-2026-11-12)). The owner's Android benchmark (`?bench=walk`) and hands-on review, including the moto, are pending before E6. Shipping waits for the Riverside pilot (3c).
- **Account security:** steps 1–4 merged (D242, D243, D246–D248); step 5 (Switch person on the counter) built on `claude/bold-hypatia-sx8nkl`, in review. Later: two-step required for owners after a grace period. [Plan](plans/account-security.md).
- **First-load rule (D238):** check other pages against the UI checklist item, one page per branch ([progress](progress.md#review-orders-first-load-and-the-first-load-rule-d238-2026-10-30)).
- **KHQR recovery follow-ups (D266):** an owner "check again" action and a Telegram alert for new review cases. The [Bakong cooldown and overdue warnings](progress.md#bakong-cooldown-and-overdue-khqr-checks-d289-2026-11-29) are in review.
- **CSP `script-src 'unsafe-inline'`:** still pending a hash/nonce policy ([security → Request protection](server/security.md)). The customer menu is server-rendered and edge-cached (`swr`), so per-request nonces don't fit; a hash policy needs its own decision.
- **Left open after D253:** the menu's lazy-load candidates (measure first) and Wrangler's `Duplicate key "payload"` warning.
- **Audit N9 remainder:** expired Telegram/marketing link cleanup is bounded (500 per call) but still runs in the Connect request across cafes, not in scheduled maintenance. Low priority.
- **Live updates:** other devices' changes show on tab return or navigation; pushes are planned ([plan](plans/live-updates.md)).

## Server audit status (2026-10-14 reports)

[Server audit](reviews/server-audit-2026-10-14.md) S1–S8 and [follow-up audit](reviews/server-followup-audit-2026-10-14.md) N1–N8 are fixed in the code (S2/S3/S4/S7/S8 in D169; N1 D181; N2 D183; N3 D182; N4/N8 D170; N5 D184; N6, S1, S5 (D222), S6 on 2026-10-29; N7 by chunked reads in `notifications.deliveries.repository.ts`). N9 is partly fixed (above). S9 is the operational work under "Waiting on the owner". Checked against the source on 2026-10-29; the reports themselves describe the original findings.

## Recently merged (for orientation)

See each progress entry for verification and deployment evidence.

- **2026-12-01:** OpenAPI coverage and support exit (D291, PR #330) merged at `b1806efb`. [Progress](progress.md#openapi-coverage-and-support-exit-d291-2026-12-01).
- **2026-11-06:** customer-order index and KHQR recovery (D265/D266, #267); live Bakong remains unverified. In review, not merged: centered Google popup that always closes (D261, `fix/google-sign-in-popup`).
- **2026-11-05:** interaction motion (D263, #262/#263) and leave animations (D264, #265); Google phone popup fix (#264); app-wide Google popup COOP (D261, #260).
- **2026-11-03/04:** Google sign-in and sign-up (D260, #255/#256), popup (D261, #257), at all workspaces with two-step (D262, #259); D1 backup export repair (#253, not production verified); platform UI fixes (#250); auth page state consistency (D258, #249); checkout validates at commit (D257, #248).
- **2026-11-01/02:** e2e HTML validation (D256, #247); Nuxt Hints not adopted (D255, #246); platform order activity indexed reads (#238); e2e failure evidence (D249, #237); account security steps 1–4 (D242, D243, D246–D248, #231–#236); security hardening (D244, #233); signed-in site root (#240).
- **2026-10-30:** first-load rule (D238, #225); workspace doors (D239–D241, #226–#229); account erasure (D237, #224); idle guests emptied (D236, #223); Angder console and production assistant (D232, D230, #222); one membership per person and cafe (D235, #221); owner refunds (D233/D234, #218/#219, deployed).
- **2026-10-29:** watchdog Worker (D224, deployed, delivery confirmed by the owner; [operations → Alerts](server/operations.md#alerts-d223-d224)); platform alerts (D223); option-set and add-on usage indexes (`0051_menu_usage_indexes`, PR #209); audit S1/S5/S6/N6 fixes and no rate limit on the session check (PRs #200–#204).
- **2026-10-28:** better-auth 1.7.7 patch and two flaky e2e fixes (PR #198); shared error views and sign-in state (PR #197).
- **2026-10-27:** no default cafe (D221) and one setup path per environment (D220) (PR #193); the platform's page at `/` and production health thresholds (PR #195); D1 counter queue index (D219, PR #192); public image edge cache (D218, PR #191); Turnstile bot protection (D217, PR #190).
- **2026-10-26:** monitoring baseline (D216, PR #189); Cloudflare security baseline (D215, PR #188); production at angder.app (D211–D214, PRs #186, #187).
- **2026-10-25:** password rules checklist (D210, #184); dev accounts (D209, #183); one address per page (D208, #182); UChart sales chart (D207, #181); Node 24/pnpm 12 toolchain (D205, #179).
- **2026-10-24 and earlier:** installable apps (D202–D204, #175–#178); Back closes the overlay (D201, #174); delete permanently and its staging fix (D200, #167–#173); pause orders (D199, #163–#165); manager tools (D198, #160–#162); staff access and branches (D196/D197, #158, #159); repository standard (D194, #150); platform console phase P complete (P1–P5, #140–#149); create a cafe on one page (D185, #137, #139); fewer API requests (#123–#128); D170 (#117), D169 (#116), D168 (#115); documentation routing (#114).

## Architecture in use

One Nuxt/Nitro app, no Spring SDK or `/api/v1` menu (D39/D43/D71). Customer menu is server-rendered; admin/counter/platform workspaces are SPAs. Better Auth organization = cafe; tenant-scoped APIs and pages are built (T1, D135–D141); nothing guesses a cafe (D221). Self sign-up/billing remain deferred (T3/QT2).

## Blockers and retrieval

The [open-question table](progress.md#open-questions--waiting-on-others) holds what is still open: QT2 commercial plan (deferred), QT3 shared Bakong token (test deferred), QM1 Facebook (Telegram only for now). Answered 2026-10-30: Q24 → D229, Q43 → D230, Q44 → D231, QT1 → D232. No new answers are inferred here.

| Resume/investigate | Read bounded sections |
|---|---|
| Current feature or bug | Matching progress phase or feature row, relevant plan and standards |
| Test failure | Progress "How to verify", affected reference edge-case table, development checks |
| Operations/launch | Progress "Known limitations" / "Environment notes", operations and release-check |
| Old architecture | Decision index search, matching entry and explicit superseding entries |

## Documentation conflicts to resolve with evidence

Progress's current-state tables list early migrations/features and describe phased work as still pending; the long header contains later completion notes. M1 promotions and M2a Telegram posting are merged (PRs #110, #111), but M1 wording says both "checked on staging" and "To check on staging", and M2a's row still says "awaiting review"; M2b Facebook is blocked on QM1/Q4 ([Phase M](progress.md#phase-m-marketing-owner-2026-10-11-d163-plan)). T2d per-cafe Bakong tokens are merged (PR #97), but its row still says awaiting review/staging setup; check [Phase T](progress.md#phase-t-multi-tenant-saas-ready-owner-2026-10-02-d134-plan) and operations KHQR before changing secrets or declaring rollout complete. Categories/Branch/Cafe conflict-reload behavior is described differently in progress's limitations and D153. The data-model cancel endpoint still says "verified customer", while security's D156 rule says shop writes allow guests/unverified users; verify that endpoint narrowly before changing it. Treat these as historical/verification ambiguities, consult the exact affected entries and verify narrowly if a task depends on them. This summary does not settle application behavior or review status.
