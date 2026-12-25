# Decision index

History lookup only; do not read the full index or decisions log at startup. Search an ID or domain, then read that decision through the next `### D…` heading. Existing IDs and original headings are retained. Titles summarize choices made at the time, not current requirements. Read later follow-ups and the current task standards before changing a pattern.

## Domain entry points

| Domain | Search IDs / terms |
|---|---|
| Replaced Spring/SPA/SDK | D1–D5; superseded by D39, D43, D71, D95 |
| API/server architecture and integrity | D39–D45, D52, D71, D116, D194, D200; version, idempotency, guard, audit, repository, shared owner conditions, token queues, connect codes, joined snapshots and JSON-bound sets, archive and permanent delete |
| App queries, mutations, sessions | D22, D28–D30, D97, D102, D142, D149–D153, D173, D202–D204; installable app, PWA, manifest, service worker |
| UI and responsive workflows | D74–D90, D126–D129, D152, D165–D166, D256, D263, D264, D268, D269, D270, D271, D273, D274, D278, D279, D280, D281, D282, D283, D284, D285; counter board layout; motion, animation, transitions, easing curves; shop designer, floor plan, 3D view, scenes, surroundings |
| Tenancy and permissions | D134–D146, D186–D193, D239–D243, D245–D248, D272, D286, D288, D299, D316, D317, D318; organization, tenant, branch, platform console, Better Auth endpoint allowlist, cafe requests, staff password reset, confirmed email |
| Orders, payment and KHQR | D98–D106, D114–D115, D130–D132, D148, D156–D157, D222, D250, D257, D265, D266, D289, D307; KHQR recovery, review cases, Bakong cooldown, customer order index |
| Reports/Telegram/marketing | D110–D113, D157, D163–D164, D287 |
| AI assistant | D107–D109, D254 |
| Operations/tests/deploy | D42, D53–D54, D83, D103, D120–D123, D133, D147, D172, D174, D175, D176, D177, D211, D212, D214, D244, D249, D251, D252, D253, D255, D256, D292, D293, D308, D309, D310, D311, D312, D313, D314; image sizes, photo loading order, small poster copy, page preload, menu limits, Worker placement, latency, production, CI pinning, e2e failure evidence, browser problems, hydration, Chrome DevTools MCP, bundle and Worker size, speed on a phone, lazy hydration, Nuxt Hints, HTML validation, domains, email, bot protection |
| Documentation loading | D167, D295, D296, D300, D301, D302, D303, D304, D306; tester docs, plans index, docs check |

## Entries by ID

Search first:

```bash
rg -n 'D135:|idempotency|tenant' docs/decision-index.md
rg -n '^### D135:|^### D136:' docs/decisions.md
```

The links below jump to headings in a viewer; an agent should use bounded file reads rather than loading the whole destination. Regenerate these rows from `### D<number>:` headings whenever a title or ID changes.

**Replaced by** names a later decision that replaced or amended this one, often only in part: read both. It is filled only where [decisions](decisions.md) says so, so an empty cell is not proof the decision is current.

| ID | Decision title (historical) | Replaced by |
|---|---|---|
| [D1](decisions.md#d1-frontend-only-spa-ssr-false-2026-09-26) | Frontend-only SPA (`ssr: false`), 2026-09-26 | D39 |
| [D2](decisions.md#d2-dev-proxy-with-origin-rewrite-2026-09-26) | Dev proxy with `Origin` rewrite, 2026-09-26 | D39 |
| [D3](decisions.md#d3-hey-api-codegen-with-the-ofetch-client-2026-09-26) | Hey API codegen with the ofetch client, 2026-09-26 | D39 |
| [D4](decisions.md#d4-sdk-scope-and-naming-2026-09-26) | SDK scope and naming, 2026-09-26 | D39 |
| [D5](decisions.md#d5-api-wrapper-createapifetch-2026-09-26) | API wrapper `createApiFetch`, 2026-09-26 | D39 |
| [D6](decisions.md#d6-apierror-classification-2026-09-26) | `ApiError` classification, 2026-09-26 | D39 |
| [D7](decisions.md#d7-nuxt-native-state-and-data-fetching-2026-09-26) | Nuxt-native state and data fetching, 2026-09-26 | |
| [D8](decisions.md#d8-feature-based-architecture-2026-09-26) | Feature-based architecture, 2026-09-26 | |
| [D9](decisions.md#d9-feature-names-follow-backend-resources-2026-09-26) | Feature names follow backend resources, 2026-09-26 | |
| [D10](decisions.md#d10-data-freshness-by-feature-prefixed-keys-2026-09-26) | Data freshness by feature-prefixed keys, 2026-09-26 | |
| [D11](decisions.md#d11-usemutation-per-item-concurrency-and-shared-state-2026-09-26) | `useMutation`: per-item concurrency and shared state, 2026-09-26 | |
| [D12](decisions.md#d12-batch-actions-run-client-side-2026-09-26) | Batch actions run client-side, 2026-09-26 | |
| [D13](decisions.md#d13-form-modals-while-saving-2026-09-26) | Form modals while saving, 2026-09-26 | |
| [D14](decisions.md#d14-form-schemas-are-handwritten-2026-09-26) | Form schemas are handwritten, 2026-09-26 | |
| [D15](decisions.md#d15-tests-2026-09-26) | Tests, 2026-09-26 | |
| [D16](decisions.md#d16-promote-shared-code-on-the-second-use-2026-09-26) | Promote shared code on the second use, 2026-09-26 | |
| [D17](decisions.md#d17-english-only-ui-2026-09-26) | English-only UI, 2026-09-26 | |
| [D18](decisions.md#d18-icons-are-bundled-into-the-client-2026-09-26) | Icons are bundled into the client, 2026-09-26 | |
| [D19](decisions.md#d19-unsaved-changes-guard-2026-09-26) | Unsaved-changes guard, 2026-09-26 | |
| [D20](decisions.md#d20-e2e-tests-build-once-and-mock-the-backend-in-the-browser-2026-09-26) | E2E tests build once and mock the backend in the browser, 2026-09-26 | |
| [D21](decisions.md#d21-list-state-lives-in-the-url-updated-with-replace-2026-09-26) | List state lives in the URL, updated with `replace`, 2026-09-26 | |
| [D22](decisions.md#d22-cross-tab-invalidation--refetch-stale-data-on-return-and-reconnect-not-polling-2026-09-26-amended-the-same-day) | Cross-tab invalidation + refetch stale data on return and reconnect, not polling, 2026-09-26 (amended the same day) | D173 |
| [D23](decisions.md#d23-tab-titles-from-route-meta-2026-09-26) | Tab titles from route meta, 2026-09-26 | |
| [D24](decisions.md#d24-ci-with-github-actions-following-pnpms-recommended-setup-2026-09-26) | CI with GitHub Actions, following pnpm's recommended setup, 2026-09-26 | |
| [D25](decisions.md#d25-keyboard-shortcuts-through-a-guarded-wrapper-2026-09-26) | Keyboard shortcuts through a guarded wrapper, 2026-09-26 | |
| [D26](decisions.md#d26-loginlogout-across-tabs-and-a-safe-post-login-redirect-2026-09-26) | Login/logout across tabs, and a safe post-login redirect, 2026-09-26 | |
| [D27](decisions.md#d27-bounded-refresh-no-hidden-retries-expire-once-per-identity-2026-09-26) | Bounded refresh, no hidden retries, expire once per identity, 2026-09-26 | D40 |
| [D28](decisions.md#d28-record-locks-across-mutations-prototype-free-state-records-2026-09-26) | Record locks across mutations; prototype-free state records, 2026-09-26 | |
| [D29](decisions.md#d29-session-transition-contract-2026-09-26) | Session-transition contract, 2026-09-26 | |
| [D30](decisions.md#d30-useapiquery-handles-watch-itself-with-cancel-semantics-2026-09-26) | `useApiQuery` starts replacements immediately and forwards cancellation to the API (2026-12-02 follow-up) | |
| [D31](decisions.md#d31-picker-display-vs-eligibility-no-blur-validation-in-the-category-form-2026-09-26) | Picker display vs eligibility; no blur validation in the Category form, 2026-09-26 | |
| [D32](decisions.md#d32-unanswered-contracts-safest-encoding-verified-on-first-login-schedules-2026-09-26) | Unanswered contracts: safest encoding, verified on first login (Schedules), 2026-09-26 | D41 |
| [D33](decisions.md#d33-schedule-times-in-the-viewers-timezone-12-hour-2026-09-26) | Schedule times in the viewer's timezone, 12-hour, 2026-09-26 | D41 |
| [D34](decisions.md#d34-products-phase-1-slide-over-form-usd-variants-kept-pickers-forward-attributes-2026-09-26) | Products phase 1: slide-over form, USD, variants kept, pickers forward attributes, 2026-09-26 | |
| [D35](decisions.md#d35-variant-editor-full-list--reply-check-drag-and-drop-with-a-keyboard-path-2026-09-26) | Variant editor: full list + reply check, drag and drop with a keyboard path, 2026-09-26 | D41 |
| [D36](decisions.md#d36-category-sort-order-one-type-whole-list-explicit-save-2026-09-26) | Category sort order: one type, whole list, explicit save, 2026-09-26 | D37 |
| [D37](decisions.md#d37-list-ui-refresh-layout-per-screen-categories-as-a-tree-shared-list-pieces-2026-09-26) | List UI refresh: layout per screen, Categories as a tree, shared list pieces, 2026-09-26 | D270 |
| [D38](decisions.md#d38-full-stack-target-and-new-data-model-2026-09-26) | Full stack target and new data model, 2026-09-26 | |
| [D39](decisions.md#d39-remove-the-external-api-integration-before-building-the-new-api-2026-09-26) | Remove the external API integration before building the new API, 2026-09-26 | |
| [D40](decisions.md#d40-our-own-api-identity-access-errors-ids-2026-09-26) | Our own API: identity, access, errors, ids, 2026-09-26 | D43 |
| [D41](decisions.md#d41-menu-api-contract-2026-09-26) | Menu API contract, 2026-09-26 | D43 |
| [D42](decisions.md#d42-tests-for-the-full-stack-2026-09-26) | Tests for the full stack, 2026-09-26 | |
| [D43](decisions.md#d43-server-standard-rebuilt-from-scratch-2026-09-27) | Server standard, rebuilt from scratch, 2026-09-27 | |
| [D44](decisions.md#d44-menu-model-option-sets-add-on-groups-two-level-categories-2026-09-27) | Menu model: option sets, add-on groups, two-level categories, 2026-09-27. An archived item restored into another category, 2026-12-24. | |
| [D45](decisions.md#d45-business-rules-for-launch-2026-09-27) | Business rules for launch, 2026-09-27 | D156 |
| [D46](decisions.md#d46-server-skeleton-step-11-2026-09-27) | Server skeleton (step 1.1) and frontend request ID correlation (2026-12-02 follow-up) | |
| [D47](decisions.md#d47-identity-configuration-step-12-2026-09-27) | Identity configuration (step 1.2), 2026-09-27 | |
| [D48](decisions.md#d48-access-helpers-and-security-headers-step-13-2026-09-27) | Access helpers and security headers (step 1.3), 2026-09-27 | |
| [D49](decisions.md#d49-staff-management-and-the-seed-task-step-14-2026-09-27) | Staff management and the seed task (step 1.4), 2026-09-27 | |
| [D50](decisions.md#d50-platform-tables-audit-idempotency-outbox-step-15-2026-09-27) | Platform tables: audit, idempotency, outbox (step 1.5), 2026-09-27 | |
| [D51](decisions.md#d51-customer-accounts-account-emails-and-customer-profiles-step-16-2026-09-27) | Customer accounts, account emails and customer profiles (step 1.6), 2026-09-27 | D156 |
| [D52](decisions.md#d52-the-admin-app-on-the-new-identity-step-17-2026-09-27) | The admin app on the new identity (step 1.7), 2026-09-27 | |
| [D53](decisions.md#d53-cloudflare-staging-step-21-2026-09-27) | Cloudflare staging (step 2.1), 2026-09-27 | |
| [D54](decisions.md#d54-ci-deploy-to-staging-step-22-2026-09-27) | CI deploy to staging (step 2.2), dependency audit repairs for PR #150 and PR #332 | |
| [D55](decisions.md#d55-menu-categories-api-step-31-2026-09-27) | Menu categories API (step 3.1), 2026-09-27 | |
| [D56](decisions.md#d56-parallel-e2e-shards-in-ci-2026-09-27) | Parallel e2e shards in CI, 2026-09-27 | |
| [D57](decisions.md#d57-media-uploads-step-32-2026-09-27) | Media uploads (step 3.2), 2026-09-27 | |
| [D58](decisions.md#d58-options-library-api-step-33-2026-09-27) | Options library API (step 3.3), 2026-09-27 | |
| [D59](decisions.md#d59-add-ons-library-api-step-34-2026-09-27) | Add-ons library API (step 3.4), 2026-09-27 | |
| [D60](decisions.md#d60-menu-items-and-the-price-grid-step-35a-2026-09-27) | Menu items and the price grid (step 3.5a), 2026-09-27. Restore into another category and the list in menu order, 2026-12-24. | |
| [D61](decisions.md#d61-add-ons-on-items-step-35b-2026-09-27) | Add-ons on items (step 3.5b), 2026-09-27. Customers lose an archived group at once, 2026-12-24. | |
| [D62](decisions.md#d62-d1s-limit-of-100-parameters-per-statement-2026-09-27) | D1's limit of 100 parameters per statement, 2026-09-27 | |
| [D63](decisions.md#d63-availability-rules-step-37-2026-09-27) | Availability rules (step 3.7), 2026-09-27. Reload that merges, and each branch's own clock, 2026-12-24. | |
| [D64](decisions.md#d64-sold-out-per-branch-step-36-2026-09-27) | Sold out per branch (step 3.6), 2026-09-27 | |
| [D65](decisions.md#d65-the-public-menu-no-cache-yet-step-38a-2026-09-27) | The public menu, no cache yet (step 3.8a), 2026-09-27. What archiving an add-on group does, 2026-12-24. | D93 |
| [D66](decisions.md#d66-moving-the-admin-screens-onto-the-new-api-step-38b-and-the-availability-page-part-1-2026-09-27) | Moving the admin screens onto the new API (step 3.8b), and the Availability page (part 1), 2026-09-27 | |
| [D67](decisions.md#d67-the-options-page-step-38b-part-2a-2026-09-27) | The Options page (step 3.8b, part 2a), 2026-09-27 | |
| [D68](decisions.md#d68-the-add-ons-page-step-38b-part-2b-2026-09-28) | The Add-ons page (step 3.8b, part 2b), 2026-09-28 | |
| [D69](decisions.md#d69-categories-on-the-new-api-step-38b-part-3a-2026-09-28) | Categories on the new API (step 3.8b, part 3a), 2026-09-28 | |
| [D70](decisions.md#d70-menu-items-on-the-new-api-step-38b-part-3b-2026-09-28) | Menu items on the new API (step 3.8b, part 3b), 2026-09-28 | |
| [D71](decisions.md#d71-the-legacy-menu-removed-step-38b-part-3c-2026-09-28) | The legacy menu removed (step 3.8b, part 3c), 2026-09-28 | |
| [D72](decisions.md#d72-the-categories-page-redesign-2026-09-28) | The Categories page redesign, 2026-09-28. The form's Reload merges part by part, 2026-12-24. | D270 |
| [D73](decisions.md#d73-the-options-page-and-option-set-editor-redesign-2026-09-28) | The Options page and option-set editor redesign, 2026-09-28 | |
| [D74](decisions.md#d74-design-system-first-categories-and-options-back-on-nuxt-ui-defaults-2026-09-28) | Design system first: Categories and Options back on Nuxt UI defaults, 2026-09-28 | D77 |
| [D75](decisions.md#d75-the-add-ons-library-and-the-add-on-group-page-2026-09-28) | The Add-ons library and the add-on group page, 2026-09-28 | |
| [D76](decisions.md#d76-the-availability-page-as-a-weekly-agenda-2026-09-28) | The Availability page as a weekly agenda, 2026-09-28 | |
| [D77](decisions.md#d77-responsive-ui-standard-documentation-2026-09-28) | Responsive UI standard (documentation), 2026-09-28 | D81 |
| [D78](decisions.md#d78-ui-foundations-phase-b-step-1-2026-09-28) | UI foundations (Phase B step 1), 2026-09-28 | D81 |
| [D79](decisions.md#d79-staff-on-the-ui-standard-phase-b-step-2-2026-09-28) | Staff on the UI standard (Phase B step 2), 2026-09-28 | |
| [D80](decisions.md#d80-light-mode-warning-contrast-2026-09-28) | Light-mode warning contrast, 2026-09-28 | |
| [D81](decisions.md#d81-nuxt-uis-default-control-sizes-on-phones-2026-09-28) | Nuxt UI's default control sizes on phones, 2026-09-28 | |
| [D82](decisions.md#d82-the-add-on-group-page-on-the-ui-standard-phase-b-step-3-2026-09-28) | The Add-on group page on the UI standard (Phase B step 3), 2026-09-28 | |
| [D83](decisions.md#d83-a-faster-check-workflow-with-the-same-gates-2026-09-28) | A faster check workflow with the same gates, 2026-09-28 | D311 |
| [D84](decisions.md#d84-sign-in-and-change-password-as-task-flows-phase-b-step-4-2026-09-28) | Sign-in and change-password as task flows (Phase B step 4), 2026-09-28 | |
| [D85](decisions.md#d85-categories-on-the-ui-standard-phase-b-step-5a-2026-09-28) | Categories on the UI standard (Phase B step 5a), 2026-09-28 | |
| [D86](decisions.md#d86-options-on-the-ui-standard-phase-b-step-5b-2026-09-28) | Options on the UI standard (Phase B step 5b), 2026-09-28 | |
| [D87](decisions.md#d87-availability-on-the-ui-standard-phase-b-step-5c-2026-09-28) | Availability on the UI standard (Phase B step 5c), 2026-09-28 | |
| [D88](decisions.md#d88-the-add-ons-library-on-the-ui-standard-phase-b-step-5d-2026-09-28) | The Add-ons library on the UI standard (Phase B step 5d), 2026-09-28 | |
| [D89](decisions.md#d89-the-menu-items-list-on-the-ui-standard-phase-b-step-5e-part-1-2026-09-28) | The Menu items list on the UI standard (Phase B step 5e, part 1), 2026-09-28 | |
| [D90](decisions.md#d90-the-menu-item-editor-route-phase-b-step-5e-part-2-2026-09-28) | The Menu item editor route (Phase B step 5e, part 2), 2026-09-28 | |
| [D91](decisions.md#d91-branch-settings-and-dining-tables-on-the-server-step-51a-2026-09-29) | Branch settings and dining tables on the server (step 5.1a), 2026-09-29. Corrected environment key rotation and reissue procedure, 2026-12-04. | |
| [D92](decisions.md#d92-the-branch-pages-step-51b-2026-09-29) | The Branch pages (step 5.1b), 2026-09-29 | |
| [D93](decisions.md#d93-the-customer-menu-and-the-admin-workspace-under-admin-step-53a-2026-09-29) | The customer menu, and the admin workspace under `/admin` (step 5.3a), 2026-09-29 | |
| [D94](decisions.md#d94-the-sample-data-page-test-data-from-the-admin-2026-09-29) | The Sample data page (test data from the admin), 2026-09-29 | |
| [D95](decisions.md#d95-server-rendering-for-the-customer-site-q38-2026-09-29) | Server rendering for the customer site (Q38), 2026-09-29 | D315 (the default branch) |
| [D96](decisions.md#d96-light-and-dark-mode-light-by-default-2026-09-29) | Light and dark mode, light by default, 2026-09-29 | |
| [D97](decisions.md#d97-the-customers-account-pages-step-52-2026-09-29) | The customer's account pages (step 5.2), 2026-09-29 | |
| [D98](decisions.md#d98-pricing-and-the-checkout-quote-step-61-2026-09-29) | Pricing and the checkout quote (step 6.1), 2026-09-29 | |
| [D99](decisions.md#d99-placing-an-order-step-62a-server-2026-09-29) | Placing an order (step 6.2a, server), 2026-09-29. Added line-price approval, 2026-12-11. | |
| [D100](decisions.md#d100-review-order-and-the-order-placed-step-62b-the-pages-2026-09-29) | Review order and the order placed (step 6.2b, the pages), 2026-09-29. Lost-reply recovery across reloads, scoped to cafe and buyer, a fresh quote before new orders, and rate-limit and key-conflict recovery (2026-12-01). | |
| [D101](decisions.md#d101-the-counter-on-the-server-queue-payment-and-actions-step-63a-2026-09-29) | The counter on the server: queue, payment and actions (step 6.3a), 2026-09-29 | |
| [D102](decisions.md#d102-the-counter-app-and-the-payments-page-step-63b-2026-09-29) | The counter app and the Payments page (step 6.3b), 2026-09-29. Counter cancellation recovers a lost reply with the original details and key, 2026-12-14. | |
| [D103](decisions.md#d103-rate-limits-per-real-client-address-and-sqlite-waits-for-a-lock-found-in-ci-on-step-63b-2026-09-29) | Rate limits per real client address, and SQLite waits for a lock (found in CI on step 6.3b), 2026-09-29 | |
| [D104](decisions.md#d104-unpaid-orders-cancelled-after-30-minutes-step-66-2026-09-30) | Unpaid orders cancelled after 30 minutes (step 6.6), 2026-09-30 | |
| [D105](decisions.md#d105-the-counters-sold-out-page-step-63c-2026-09-30) | The counter's Sold out page (step 6.3c), 2026-09-30 | |
| [D106](decisions.md#d106-order-tracking-on-the-server-step-65a-2026-09-30) | Order tracking on the server (step 6.5a), 2026-09-30. Guest history and payment retries updated 2026-12-21. | |
| [D107](decisions.md#d107-an-ai-assistant-for-admins-on-any-provider-phase-9-plan-2026-09-30) | An AI assistant for admins, on any provider (phase 9 plan), 2026-09-30 | |
| [D108](decisions.md#d108-the-ai-assistants-groundwork-step-90-2026-09-30) | The AI assistant's groundwork (step 9.0), 2026-09-30 | |
| [D109](decisions.md#d109-the-help-assistant-step-91-2026-09-30) | The help assistant (step 9.1), 2026-09-30 | |
| [D110](decisions.md#d110-reports-on-the-server-step-81a-2026-09-30) | Reports on the server (step 8.1a), 2026-09-30. Compare today, and periods that include it, up to the same time, and refunds by how they went back, 2026-12-24. | |
| [D111](decisions.md#d111-the-report-pages-csv-and-print-step-81b-2026-09-30) | The report pages, CSV and Print (step 8.1b), 2026-09-30. Printed rows and Khmer file names, 2026-12-24. | D207 |
| [D112](decisions.md#d112-telegram-connection-and-send-to-telegram-step-81c-2026-09-30) | Telegram connection and Send to Telegram, 2026-09-30. Private link authority and delayed removal guards, 2026-12-04. | |
| [D113](decisions.md#d113-new-order-and-payment-alerts-the-closing-summary-and-the-delivery-history-step-81d-2026-09-30) | New-order and payment alerts, the closing summary and the delivery history (step 8.1d), 2026-09-30. Closing time split at 04:00, 2026-12-24. | |
| [D114](decisions.md#d114-order-tracking-pages-polled-live-pushes-planned-for-later-step-65b-2026-09-30) | Order tracking pages, polled; live pushes planned for later (step 6.5b), 2026-09-30 | |
| [D115](decisions.md#d115-points-and-vouchers-deferred-launch-essentials-first-an-admin-resets-a-staff-password-step-101-2026-09-30) | Points and vouchers deferred; launch essentials first; an admin resets a staff password (step 10.1), 2026-09-30 | |
| [D116](decisions.md#d116-consistent-nuxt-server-import-aliases-2026-10-01) | Consistent Nuxt server import aliases, 2026-10-01 | |
| [D117](decisions.md#d117-the-counters-finished-orders-today-step-102-2026-09-30) | The counter's finished orders today (step 10.2), 2026-09-30. The visible list refreshes every 30 seconds and follows all pages for the business day, 2026-12-18. | |
| [D118](decisions.md#d118-reorder-menu-items-within-a-category-step-103-2026-09-30) | Reorder menu items within a category (step 10.3), 2026-09-30. Moves kept when the list is read again, 2026-12-24. | |
| [D119](decisions.md#d119-server-error-alerts-on-telegram-and-the-restore-drill-runbook-step-104-2026-09-30) | Server error alerts on Telegram and the restore drill runbook (step 10.4), 2026-09-30 | |
| [D120](decisions.md#d120-the-release-check-step-105-2026-10-01) | The release check (step 10.5), 2026-10-01 | |
| [D121](decisions.md#d121-rate-limits-on-the-public-api-without-a-domain-step-106-2026-10-01) | Rate limits on the public API without a domain (step 10.6), 2026-10-01 | |
| [D122](decisions.md#d122-load-speed-for-customers-the-menu-page-cached-photos-made-smaller-step-107-2026-10-01) | Load speed for customers: the menu page cached, photos made smaller (step 10.7), 2026-10-01 | |
| [D123](decisions.md#d123-the-customer-menu-stops-loading-the-admins-calendar-step-108-2026-10-01) | The customer menu stops loading the admin's calendar (step 10.8), 2026-10-01 | |
| [D124](decisions.md#d124-the-customer-menu-revised-the-header-at-every-width-the-order-always-in-reach-staff-links-step-109-2026-10-01) | The customer menu revised: the header at every width, the order always in reach, staff links (step 10.9), 2026-10-01 | |
| [D125](decisions.md#d125-publish-from-the-item-form-and-bulk-publish-step-1010-2026-10-02) | Publish from the item form, and bulk Publish (step 10.10), 2026-10-02 | |
| [D126](decisions.md#d126-ui-polish-the-page-width-sheets-without-dragging-the-period-picker-searchable-dropdowns-surfaces-step-1011-2026-10-02) | UI polish: the page width, sheets without dragging, the period picker, searchable dropdowns, surfaces (step 10.11), 2026-10-02 | |
| [D127](decisions.md#d127-phone-numbers-a-country-with-the-number-e164-on-the-wire-libphonenumber-on-both-sides-step-1012-2026-10-02) | Phone numbers: a country with the number, E.164 on the wire, libphonenumber on both sides (step 10.12), 2026-10-02 | |
| [D128](decisions.md#d128-tabs-that-scroll-one-pager-one-quantity-stepper-the-order-line-card-step-1013-2026-10-02) | Tabs that scroll, one pager, one quantity stepper, the order line card (step 10.13), 2026-10-02 | |
| [D129](decisions.md#d129-list-toolbars-at-every-width-modes-as-toggles-the-bulk-bar-on-phones-step-1014-2026-10-02) | List toolbars at every width, modes as toggles, the bulk bar on phones (step 10.14), 2026-10-02 | |
| [D130](decisions.md#d130-khqr-at-the-counter-a-qr-per-order-confirmed-by-the-cashier-step-1015a-2026-10-02) | KHQR at the counter: a QR per order, confirmed by the cashier (step 10.15a), 2026-10-02. Confirmation follows the selected currency (2026-12-01). | |
| [D131](decisions.md#d131-khqr-checked-with-bakong-the-counter-records-a-paid-qr-by-itself-step-1015b-2026-10-02) | KHQR checked with Bakong: the counter records a paid QR by itself (step 10.15b), 2026-10-02 | |
| [D132](decisions.md#d132-the-bakong-tokens-expiry-on-payments-and-reminders-on-telegram-step-1016-2026-10-02) | The Bakong token's expiry on Payments and reminders on Telegram (step 10.16), 2026-10-02 | |
| [D133](decisions.md#d133-a-merge-to-main-deploys-without-running-the-checks-again-2026-10-02) | A merge to main deploys without running the checks again, 2026-10-02 | |
| [D134](decisions.md#d134-multi-tenant-saas-ready-a-tenant-per-cafe-paths-on-one-domain-organization--tenant-phase-t-t0-2026-10-02) | Multi-tenant (SaaS-ready): a tenant per cafe, paths on one domain, organization = tenant (phase T, T0), 2026-10-02 | |
| [D135](decisions.md#d135-tenancy-core-organization--tenant-our-own-branches-and-branch-staff-the-migration-step-t11-2026-10-02) | Tenancy core: organization = tenant, our own branches and branch staff, the migration (step T1.1), 2026-10-02 | |
| [D136](decisions.md#d136-the-menu-and-its-uploads-per-tenant-step-t12-2026-10-03) | The menu and its uploads per tenant (step T1.2), 2026-10-03 | |
| [D137](decisions.md#d137-orders-customer-profiles-the-khqr-settings-and-the-riel-rate-per-tenant-step-t13-2026-10-03) | Orders, customer profiles, the KHQR settings and the riel rate per tenant (step T1.3), 2026-10-03 | D138 |
| [D138](decisions.md#d138-telegram-and-notifications-per-tenant-the-outbox-names-its-tenant-step-t14a-2026-10-03) | Telegram and notifications per tenant; the outbox names its tenant (step T1.4a), 2026-10-03 | |
| [D139](decisions.md#d139-audit-idempotency-the-assistants-usage-and-sample-data-per-tenant-reports-isolation-tested-step-t14b-2026-10-03) | Audit, idempotency, the assistant's usage and sample data per tenant; reports' isolation tested (step T1.4b), 2026-10-03 | |
| [D140](decisions.md#d140-each-cafes-api-under-its-address-apicslug-step-t15a-2026-10-03) | Each cafe's API under its address, `/api/c/<slug>/…` (step T1.5a), 2026-10-03 | D221 |
| [D141](decisions.md#d141-each-cafes-pages-under-its-address-cslug-step-t15b-2026-10-03) | Each cafe's pages under its address, `/c/<slug>/…` (step T1.5b), 2026-10-03 | |
| [D142](decisions.md#d142-the-platform-console-cafes-their-first-owner-pause-and-resume-change-of-address-step-t2a-2026-10-03) | The platform console: cafes, their first owner, pause and resume, change of address (step T2a), 2026-10-03 | |
| [D143](decisions.md#d143-each-cafes-own-name-and-logo-and-its-not-found-and-paused-pages-step-t2b-2026-10-03) | Each cafe's own name and logo, and its not-found and paused pages (step T2b), 2026-10-03 | |
| [D144](decisions.md#d144-your-cafes-and-the-cafe-switcher-step-t2c-2026-10-03) | Your cafes and the cafe switcher (step T2c), 2026-10-03 | D239 |
| [D145](decisions.md#d145-the-cafe-menu-in-the-sidebar-view-menu-and-an-items-address-on-the-menu-2026-10-03) | The cafe menu in the sidebar, View menu and an item's address on the menu, 2026-10-03 | |
| [D146](decisions.md#d146-new-cafe-for-an-existing-owner-2026-10-08) | New cafe for an existing owner, 2026-10-08 | |
| [D147](decisions.md#d147-the-builds-heap-set-to-4-gb-in-ci-2026-10-09) | The build's heap set to 4 GB in CI, 2026-10-09 | |
| [D148](decisions.md#d148-each-cafes-own-bakong-token-sealed-in-the-database-t2d-2026-10-09) | Each cafe's own Bakong token, sealed in the database (T2d), 2026-10-09 | |
| [D149](decisions.md#d149-the-reliability-pack-the-screen-kept-on-a-new-version-offered-the-queues-last-update-its-tab-count-browser-errors-reported-2026-10-10) | The reliability pack: the screen kept on, a new version offered, the queue's last update, its tab count, browser errors reported, 2026-10-10. Structured diagnostics and a dedicated rate limit, 2026-12-04. | D150 |
| [D150](decisions.md#d150-reliability-pack-2-alerts-sent-at-once-screens-that-keep-their-data-the-counters-sound-and-stale-warning-failed-jobs-alerted-2026-10-10) | Reliability pack 2: alerts sent at once, screens that keep their data, the counter's sound and stale warning, failed jobs alerted, 2026-10-10 | D221 |
| [D151](decisions.md#d151-drafts-kept-in-the-browser-unsaved-input-offered-back-after-a-crash-or-a-lost-session-2026-10-10) | Drafts kept in the browser: unsaved input offered back after a crash or a lost session, 2026-10-10. One item per new-item form, 2026-12-24. | |
| [D152](decisions.md#d152-the-ux-pack-undo-instead-of-asking-ctrlk-search-a-sold-out-switch-that-moves-at-once-an-accessibility-check-2026-10-10) | The UX pack: Undo instead of asking, Ctrl/⌘+K search, a sold-out switch that moves at once, an accessibility check, 2026-10-10. Archiving an add-on group in use asks first, 2026-12-24. | |
| [D153](decisions.md#d153-someone-else-saved-first-reload-keeps-your-input-on-top-part-by-part-2026-10-10) | Someone else saved first: Reload keeps your input on top, part by part, 2026-10-10. Categories, availability rules, add-ons and changed option values, 2026-12-24. | |
| [D154](decisions.md#d154-duplicate-a-menu-item-2026-10-10) | Duplicate a menu item, 2026-10-10 | |
| [D155](decisions.md#d155-the-admins-home-page-today-set-up-your-cafe-shortcuts-2026-10-10) | The admin's home page: today, "Set up your cafe", shortcuts, 2026-10-10. Comparison up to the same time and the time of kept numbers, 2026-12-24. | |
| [D156](decisions.md#d156-customers-order-without-an-account-guests-and-without-verifying-their-email-2026-10-10) | Customers order without an account (guests) or email verification, 2026-10-10. A guest order keeps the name entered for it, 2026-12-14. | D317 (orders join after a yes) |
| [D157](decisions.md#d157-your-order-is-ready-on-telegram-for-customers-2026-10-10) | "Your order is ready" on Telegram, for customers, 2026-10-10 | |
| [D158](decisions.md#d158-menu-photos-a-photo-editor-a-square-and-a-43-file-blurred-placeholders-2026-10-10) | Menu photos: a photo editor, a square and a 4:3 file, blurred placeholders, 2026-10-10 | |
| [D159](decisions.md#d159-a-menu-photo-uploads-in-the-form-not-in-the-editor-2026-10-11) | A menu photo uploads in the form, not in the editor, 2026-10-11 | D160 |
| [D160](decisions.md#d160-photos-unsaved-while-uploading-big-photos-opened-smaller-and-the-items-without-one-2026-10-11) | Photos: unsaved while uploading, big photos opened smaller, and the items without one, 2026-10-11 | |
| [D161](decisions.md#d161-the-photo-editor-frames-each-view-like-a-crop-rotate-turns-at-once-2026-10-11) | The photo editor frames each view like a crop; Rotate turns at once, 2026-10-11 | |
| [D162](decisions.md#d162-the-photo-editors-layout-from-the-owners-mockup-2026-10-11) | The photo editor's layout, from the owner's mockup, 2026-10-11 | |
| [D163](decisions.md#d163-promotions-a-discount-on-the-menu-the-checkout-and-the-order-with-an-uploaded-poster-2026-10-11) | Promotions: a discount on the menu, the checkout and the order, with an uploaded poster, 2026-10-11. Refunded orders left out of Results, one promotion per create, archived targets not published, 2026-12-24. | |
| [D164](decisions.md#d164-promotions-posted-to-the-cafes-telegram-channel-with-orders-counted-per-channel-2026-10-11) | Promotions posted to the cafe's Telegram channel, with orders counted per channel, 2026-10-11. Delayed channel removal and demotion guards, 2026-12-04. Current poster and last-day limit for scheduled posts, 2026-12-24. | |
| [D165](decisions.md#d165-ui-fixes-the-order-drawers-scrollbar-reorder-chevrons-that-slide-ampm-by-a-tap-each-pre-selected-box-its-own-2026-10-13) | UI fixes: the order drawer's scrollbar, reorder chevrons that slide, AM/PM by a tap, each Pre-selected box its own, 2026-10-13 | D166 |
| [D166](decisions.md#d166-errors-that-leave-when-fixed-preselected-without-waiting-drawer-padding-a-black-backdrop-and-the-expected-ui-behavior-written-down-2026-10-13) | Errors that leave when fixed, Preselected without waiting, drawer padding, a black backdrop, and the expected UI behavior written down, 2026-10-13 | |
| [D167](decisions.md#d167-task-based-agent-documentation-loading-2026-10-13) | Task-based agent documentation loading, 2026-10-13 | |
| [D168](decisions.md#d168-architecture-reliability-bounded-requests-owned-delivery-and-durable-cleanup-2026-10-14) | Architecture reliability: bounded requests, owned delivery and durable cleanup, 2026-10-14 | |
| [D169](decisions.md#d169-server-log-privacy-fresh-catalog-reads-and-successful-job-health-2026-10-14) | Server log privacy, fresh catalog reads and successful-job health, 2026-10-14 | |
| [D170](decisions.md#d170-tenant-scoped-admin-pricing-and-fresh-counter-batches-2026-10-14) | Tenant-scoped admin pricing and fresh counter batches, 2026-10-14 | |
| [D171](decisions.md#d171-errors-of-a-removed-or-moved-row-follow-the-row-2026-10-16) | Errors of a removed or moved row follow the row, 2026-10-16 | |
| [D172](decisions.md#d172-faster-and-reliable-local-checks-2026-10-17) | Faster and reliable local checks, 2026-10-17 | |
| [D173](decisions.md#d173-reference-data-kept-between-visits-a-querys-first-fetch-joins-a-running-one-2026-10-17) | Reference data kept between visits. First fetches join, and the latest eligible load sets freshness (2026-12-02 follow-up). | |
| [D174](decisions.md#d174-the-server-tests-database-is-built-once-per-run-2026-10-18) | The server tests' database is built once per run, 2026-10-18 | |
| [D175](decisions.md#d175-heavy-server-tests-tagged-slow-quick-test-commands-for-the-inner-loop-2026-10-18) | Heavy server tests tagged `slow`; quick test commands for the inner loop, 2026-10-18 | D311 |
| [D176](decisions.md#d176-every-server-test-database-is-closed-2026-10-18) | Every server-test database is closed, 2026-10-18 | |
| [D177](decisions.md#d177-the-local-e2e-build-leaves-dependencies-untraced-2026-10-18) | The local e2e build leaves dependencies untraced, 2026-10-18 | |
| [D178](decisions.md#d178-a-failed-submit-goes-to-the-first-invalid-field-2026-10-18) | A failed submit goes to the first invalid field, 2026-10-18 | |
| [D179](decisions.md#d179-every-list-that-removes-or-moves-rows-moves-its-errors-2026-10-18) | Every list that removes or moves rows moves its errors, 2026-10-18 | |
| [D180](decisions.md#d180-one-crop-modal-for-every-photo-upload-2026-10-19) | One crop modal for every photo upload, 2026-10-19 | |
| [D181](decisions.md#d181-staff-cannot-take-the-payment-of-their-own-order-by-hand-2026-10-19) | Staff cannot take the payment of their own order by hand, 2026-10-19 | |
| [D182](decisions.md#d182-one-durable-claim-for-the-customers-order-ready-message-2026-10-19) | One durable claim for the customer's "order ready" message, 2026-10-19. Follow-up 2026-12-21 covers retry after release and confirmed sends. | |
| [D183](decisions.md#d183-searches-match-with-instr-not-like-because-d1-limits-patterns-to-50-bytes-2026-10-19) | Searches match with `instr`, not `like`: D1 limits patterns to 50 bytes, 2026-10-19 | |
| [D184](decisions.md#d184-the-staff-list-starts-from-the-cafes-memberships-not-from-every-account-2026-10-19) | The staff list starts from the cafe's memberships, not from every account, 2026-10-19 | |
| [D185](decisions.md#d185-create-a-cafe-is-one-page-create-new-account-never-reuses-an-account-2026-10-19) | Create a cafe is one page; "Create new account" never reuses an account, 2026-10-19 | |
| [D186](decisions.md#d186-the-platform-console-manages-the-container-never-the-contents-2026-10-19) | The platform console manages the container, never the contents, 2026-10-19 | |
| [D187](decisions.md#d187-the-consoles-accounts-ban-sign-out-temporary-password-through-our-routes-only-2026-10-19) | The console's Accounts: ban, sign out, temporary password, through our routes only, 2026-10-19 | |
| [D188](decisions.md#d188-two-step-sign-in-required-for-super-admins-asked-for-at-every-sign-in-2026-10-19) | Two-step sign-in, required for super admins, asked for at every sign-in, 2026-10-19. Protected accounts verify email without creating a session, 2026-12-03. | |
| [D189](decisions.md#d189-a-cafes-owners-and-internal-notes-in-the-console-add-remove-transfer-one-batch-each-2026-10-19) | A cafe's owners and internal notes in the console: add, remove, transfer, one batch each, 2026-10-19 | |
| [D190](decisions.md#d190-a-super-admin-may-be-a-cafes-owner-qt4-answered-2026-10-19) | A super admin may be a cafe's owner (QT4 answered), 2026-10-19 | |
| [D191](decisions.md#d191-the-consoles-overview-and-activity-counts-and-the-platforms-own-audit-rows-by-action-2026-10-19) | The console's Overview and Activity: counts, and the platform's own audit rows by action, 2026-10-19 | |
| [D192](decisions.md#d192-the-consoles-system-health-read-only-counts-and-dates-and-a-record-of-every-jobs-run-2026-10-19) | The console's System health: read-only counts and dates, and a record of every job's run, 2026-10-19 | |
| [D193](decisions.md#d193-support-access-the-owner-allows-it-a-super-admin-reads-with-a-fresh-code-read-only-every-request-audited-2026-10-19) | Owner-granted, read-only support with audited requests, 2026-10-19. Atomic code attempt reservation, 2026-12-04. | D273 |
| [D194](decisions.md#d194-repositories-keep-drizzles-query-builder-one-repository-standard-2026-10-20) | Repositories keep Drizzle's query builder; one repository standard, 2026-10-20 | |
| [D195](decisions.md#d195-one-date-and-time-style-the-day-first-the-12-hour-clock-2026-10-21) | One date and time style: the day first, the 12-hour clock, 2026-10-21 | |
| [D196](decisions.md#d196-staff-access-is-one-choice-owners-will-add-branches-at-most-10-2026-10-23) | Staff access is one choice; owners will add branches, at most 10, 2026-10-23 | D198 |
| [D197](decisions.md#d197-owners-add-branches-at-most-10-active-per-cafe-names-unique-step-b-of-d196-2026-10-23) | Owners add branches, at most 10 active per cafe, names unique (step B of D196), 2026-10-23 | |
| [D198](decisions.md#d198-manager-tools-on-the-counter-tables-and-qr-codes-branch-reports-step-1-the-server-2026-10-23) | Manager tools on the counter: tables and QR codes, branch reports (step 1, the server), 2026-10-23 | |
| [D199](decisions.md#d199-pause-online-orders-a-branch-state-set-from-the-counter-never-past-closing-step-1-the-server-2026-10-23) | Pause online orders: a branch state set from the counter, never past closing (step 1, the server), 2026-10-23 | |
| [D200](decisions.md#d200-delete-permanently-only-without-history-archive-stays-the-bin-menu-items-first-2026-10-24) | Delete permanently only without history; Archive stays the bin; menu items first, 2026-10-24 | |
| [D201](decisions.md#d201-back-closes-the-overlay-on-top-not-the-page-2026-10-24) | Back closes the overlay on top, not the page, 2026-10-24 | |
| [D202](decisions.md#d202-the-counter-and-admin-are-installable-apps-a-manifest-per-cafe-no-service-worker-yet-2026-10-24) | The counter and admin are installable apps; a manifest per cafe, no service worker yet, 2026-10-24 | |
| [D203](decisions.md#d203-install-app-in-the-counters-and-the-admins-user-menus-2026-10-24) | "Install app" in the counter's and the admin's user menus, 2026-10-24 | |
| [D204](decisions.md#d204-each-installed-apps-scope-is-its-own-workspace-one-platform-icon-for-every-cafe-2026-10-24) | Each installed app's scope is its own workspace; one platform icon for every cafe, 2026-10-24 | |
| [D205](decisions.md#d205-patched-node-24-and-exact-pnpm-from-packagejson-2026-10-25) | Patched Node 24 and exact pnpm from package.json, 2026-10-25 | |
| [D206](decisions.md#d206-a-refetch-shows-a-bar-on-the-headers-edge-and-dims-the-content-not-a-toolbar-spinner-2026-10-25) | A refetch shows a bar on the header's edge and dims the content, not a toolbar spinner, 2026-10-25 | |
| [D207](decisions.md#d207-the-summarys-sales-chart-uses-nuxt-uis-uchart-2026-10-25) | The Summary's sales chart uses Nuxt UI's UChart, 2026-10-25 | |
| [D208](decisions.md#d208-one-address-per-page-without-a-trailing-slash-2026-10-25) | One address per page, without a trailing slash, 2026-10-25 | |
| [D209](decisions.md#d209-test-accounts-for-every-role-on-the-dev-server-one-known-password-2026-10-25) | Test accounts for every role on the dev server, one known password, 2026-10-25 | |
| [D210](decisions.md#d210-the-password-rules-as-a-live-checklist-under-every-new-password-field-2026-10-25) | The password rules as a live checklist under every new-password field, 2026-10-25 | |
| [D211](decisions.md#d211-production-at-angderapp-staging-at-stagingangderapp-deployed-by-hand-behind-a-reviewer-2026-10-26) | Production at angder.app, staging at staging.angder.app, deployed by hand behind a reviewer, 2026-10-26 | |
| [D212](decisions.md#d212-account-email-through-cloudflare-email-sending-instead-of-resend-2026-10-26) | Account email through Cloudflare Email Sending instead of Resend, 2026-10-26 | |
| [D213](decisions.md#d213-account-emails-name-the-platform-from-configuration-2026-10-26) | Account emails name the platform, from configuration, 2026-10-26 | |
| [D214](decisions.md#d214-bot-fight-mode-stays-off-on-angderapp-2026-10-26) | Bot Fight Mode stays off on angder.app, 2026-10-26 | |
| [D215](decisions.md#d215-cloudflare-improvements-within-the-existing-plan-domain-security-and-log-privacy-first-2026-10-26) | Cloudflare improvements within the existing plan, domain security and log privacy first, 2026-10-26 | |
| [D216](decisions.md#d216-measure-public-menu-performance-with-privacy-boundaries-and-independent-health-checks-2026-10-26) | Measure public menu performance with privacy boundaries and independent health checks, 2026-10-26 | |
| [D217](decisions.md#d217-verify-account-actions-with-free-turnstile-before-the-existing-auth-handler-2026-10-27) | Verify account actions with free Turnstile before the existing auth handler, 2026-10-27 | |
| [D218](decisions.md#d218-cache-public-image-bytes-at-the-edge-while-keeping-current-request-security-2026-10-27) | Cache public image bytes at the edge while keeping current request security, 2026-10-27 | |
| [D219](decisions.md#d219-index-active-counter-orders-without-caching-their-state-2026-10-27) | Index active counter orders without caching their state, 2026-10-27 | |
| [D220](decisions.md#d220-one-setup-path-per-environment-the-dbseed-task-is-retired-2026-10-27) | One setup path per environment; the db:seed task is retired, 2026-10-27 | |
| [D221](decisions.md#d221-nothing-guesses-a-cafe-the-sites-root-is-the-platforms-2026-10-27) | Nothing guesses a cafe; the site's root is the platform's, 2026-10-27 | |
| [D222](decisions.md#d222-one-question-to-bakong-per-qr-every-4-seconds-2026-10-29) | One question to Bakong per QR every 4 seconds, 2026-10-29 | |
| [D223](decisions.md#d223-platform-alerts-one-down-and-one-recovered-message-to-a-private-ops-chat-2026-10-29) | Platform alerts: one DOWN and one RECOVERED message to a private ops chat, 2026-10-29 | D224 |
| [D224](decisions.md#d224-the-alarm-is-a-watchdog-worker-not-a-github-schedule-2026-10-29) | The alarm is a watchdog Worker, not a GitHub schedule, 2026-10-29 | |
| [D225](decisions.md#d225-nightly-encrypted-backups-in-a-separate-cloudflare-account-2026-10-29) | Nightly encrypted backups in a separate Cloudflare account, 2026-10-29 | |
| [D226](decisions.md#d226-page-addresses-match-their-exact-case-2026-10-29) | Page addresses match their exact case, 2026-10-29 | |
| [D227](decisions.md#d227-a-backup-failure-no-retry-can-fix-reports-at-once-2026-10-30) | A backup failure no retry can fix reports at once, 2026-10-30. Fixed diagnostic codes and bounded replies, 2026-12-04. | |
| [D228](decisions.md#d228-the-backup-polls-d1s-export-without-pause-with-the-newest-bookmark-2026-10-30) | The backup polls D1's export without pause, with the newest bookmark, 2026-10-30; export contract corrected in PR #253, 2026-11-03 | |
| [D229](decisions.md#d229-back-within-4-hours-orders-kept-5-years-guests-cleared-after-90-days-q24-answered-2026-10-30) | Back within 4 hours; orders kept 5 years; guests cleared after 90 days (Q24 answered), 2026-10-30 | |
| [D230](decisions.md#d230-the-production-assistant-uses-openai-with-a-20-monthly-cap-q43-answered-2026-10-30) | The production assistant uses OpenAI with a $20 monthly cap (Q43 answered), 2026-10-30 | |
| [D231](decisions.md#d231-a-khqr-payment-is-returned-by-the-cafe-the-app-records-it-q44-answered-2026-10-30) | A KHQR payment is returned by the cafe; the app records it (Q44 answered), 2026-10-30 | |
| [D232](decisions.md#d232-the-platform-is-called-angder-everywhere-qt1-answered-2026-10-30) | The platform is called Angder everywhere (QT1 answered), 2026-10-30 | |
| [D233](decisions.md#d233-the-owners-refund-of-a-ready-or-completed-order-2026-10-30) | The owner's refund of a ready or completed order, 2026-10-30. Recorded KHQR amount (2026-12-01), uncertain replies and the live cutoff (2026-12-13). | |
| [D234](decisions.md#d234-the-customer-sees-the-owners-refund-of-a-completed-order-2026-10-30) | The customer sees the owner's refund of a completed order, 2026-10-30 | |
| [D235](decisions.md#d235-one-membership-per-person-and-cafe-enforced-by-the-database-2026-10-30) | One membership per person and cafe, enforced by the database, 2026-10-30 | |
| [D236](decisions.md#d236-idle-guests-are-emptied-not-deleted-d229s-cleanup-2026-10-30) | Idle guests are emptied, not deleted (D229's cleanup), 2026-10-30 | |
| [D237](decisions.md#d237-an-account-deletes-itself-emptied-like-a-guest-d229s-erasure-2026-10-30) | Account erasure, 2026-10-30. Generated names in saved Telegram alerts, 2026-12-04. | D317 (Google-only, suspended cafes) |
| [D238](decisions.md#d238-a-pages-first-load-waits-for-everything-that-decides-its-layout-2026-10-30) | A page's first load waits for everything that decides its layout, 2026-10-30 | |
| [D239](decisions.md#d239-a-sign-in-refused-at-a-workspace-shows-where-the-account-may-go-2026-10-30) | A sign-in refused at a workspace shows where the account may go, 2026-10-30 | |
| [D240](decisions.md#d240-workspace-pages-name-their-permission-the-app-refuses-a-page-before-loading-it-2026-10-30) | Workspace pages name their permission; the app refuses a page before loading it, 2026-10-30 | |
| [D241](decisions.md#d241-workspace-access-questions-answered-a-refused-sign-in-keeps-a-failed-check-and-offers-the-safe-page-2026-10-30) | Workspace access questions answered; a refused sign-in keeps a failed check and offers the safe page, 2026-10-30 | |
| [D242](decisions.md#d242-owners-and-staff-turn-two-step-sign-in-on-themselves-the-setup-is-shared-with-the-console-2026-10-30) | Owners and staff turn two-step sign-in on themselves; the setup is shared with the console, 2026-10-30 | |
| [D243](decisions.md#d243-a-workspace-session-lasts-a-day-from-sign-in-your-devices-2026-10-31) | A workspace session lasts a day from sign-in; Your devices, 2026-10-31 | |
| [D244](decisions.md#d244-security-hardening-pinned-ci-actions-no-v-html-staging-behind-access-health-stays-unlimited-2026-10-31) | Security hardening: pinned CI actions, no `v-html`, staging behind Access; health stays unlimited, 2026-10-31 | |
| [D245](decisions.md#d245-no-mockup-round-by-default-qa1-the-platform-team-turns-off-a-lost-two-step-sign-in-2026-11-01) | No mockup round by default; QA1: the platform team turns off a lost two-step sign-in, 2026-11-01 | |
| [D246](decisions.md#d246-confirm-its-you-before-dangerous-changes-per-session-password-15-minutes-2026-11-01) | Confirm it's you before dangerous changes: per-session password, 15 minutes, 2026-11-01 | |
| [D247](decisions.md#d247-the-platform-team-turns-off-a-lost-two-step-sign-in-qa1-2026-11-01) | The platform team turns off a lost two-step sign-in (QA1), 2026-11-01 | |
| [D248](decisions.md#d248-owners-see-when-staff-were-last-active-here-never-elsewhere-2026-11-01) | Owners see when staff were last active here, never elsewhere, 2026-11-01 | |
| [D249](decisions.md#d249-a-failed-e2e-test-keeps-what-the-browser-showed-2026-11-01) | A failed e2e test keeps what the browser showed, 2026-11-01 | |
| [D250](decisions.md#d250-live-updates-plan-revised-publish-after-the-commit-one-object-per-cafe-branch-2026-11-02) | Live updates plan revised: publish after the commit, one object per cafe branch, 2026-11-02 | |
| [D251](decisions.md#d251-every-e2e-test-fails-on-what-the-browser-reported-2026-11-02) | Every e2e test fails on what the browser reported, 2026-11-02 | |
| [D252](decisions.md#d252-agents-read-the-browser-with-chrome-devtools-mcp-local-only-2026-11-02) | Agents read the browser with Chrome DevTools MCP, local only, 2026-11-02 | |
| [D253](decisions.md#d253-bundle-and-worker-size-are-measured-by-hand-with-a-recorded-baseline-2026-11-02) | Bundle and Worker size are measured by hand, with a recorded baseline, 2026-11-02 | |
| [D254](decisions.md#d254-the-admin-assistants-chat-code-loads-when-its-first-opened-2026-11-02) | The admin assistant's chat code loads when it's first opened, 2026-11-02 | |
| [D255](decisions.md#d255-nuxt-hints-tried-in-dev-and-not-adopted-its-html-validation-goes-to-the-e2e-suite-instead-2026-11-02) | Nuxt Hints tried in dev and not adopted; its HTML validation goes to the e2e suite instead, 2026-11-02 | |
| [D256](decisions.md#d256-the-e2e-suite-validates-the-server-rendered-pages-html-2026-11-02) | The e2e suite validates the server-rendered pages' HTML, 2026-11-02 | |
| [D257](decisions.md#d257-checkout-validates-its-read-state-inside-the-order-batch-2026-11-02) | Checkout validates its read state inside the order batch (2026-11-02) | |

| [D258](decisions.md#d258-auth-pages-share-one-identity-boundary-and-stable-session-states-2026-11-02) | Auth pages share one identity boundary and stable session states, 2026-11-02 | |

| [D259](decisions.md#d259-google-creates-customer-accounts-without-implicit-linking-2026-11-03) | Google creates customer accounts without implicit linking, 2026-11-03 | D260, D262 |

| [D260](decisions.md#d260-verified-same-email-google-sign-in-reuses-the-account-2026-11-03) | Verified same-email Google sign-in reuses the account; D259 linking correction | D262 |

| [D261](decisions.md#d261-google-account-sign-in-uses-a-popup-and-preserves-the-form-2026-11-04) | Google account popup; form styling, bounded errors, scope cleanup, consistent document policy (2026-11-05); centered popup that always closes with no callback screen (2026-11-06); Google's opener policy cuts the popup handle, so only the callback, Cancel or the timeout settle it (2026-11-06) | |

| [D262](decisions.md#d262-google-sign-in-at-every-workspace-retains-native-two-factor-verification-2026-11-04) | Google sign-in at every workspace retains native two-factor verification (2026-11-04) | |

| [D263](decisions.md#d263-interaction-motion-rows-that-come-and-go-and-feedback-as-it-appears-2026-11-05) | Interaction motion: rows that come and go (`useListTransition`), errors and alerts easing in, count bump, button press (2026-11-05) | |

| [D264](decisions.md#d264-leave-animations-rolling-quantity-staggered-clear-and-animated-checkboxes-2026-11-05) | Leave animations (patched `UFormField`, `FormErrorAlert`), rolling quantity, staggered "Clear order", checkbox/radio pop and tick (2026-11-05) | |

| [D265](decisions.md#d265-index-customer-order-status-and-unpaid-deadlines-within-each-cafe-2026-11-05) | Customer order index `orders_tenant_customer_status_due_idx` with `PRAGMA optimize` (migration 0056) (2026-11-05) | |

| [D266](decisions.md#d266-khqr-recovery-the-server-keeps-checking-each-qr-owners-review-payments-an-order-couldnt-take-2026-11-05) | KHQR recovery: `orders:recover-khqr`, automatic attach, owner-only review cases, 24 h window (2026-11-05) | |

| [D267](decisions.md#d267-server-p2-reliability-fixes-share-one-review-2026-11-06) | Server P2 payment/QR commit guards, consistent reads, confirmation attempts and promotion retries, 2026-11-06 | |

| [D268](decisions.md#d268-motion-curves-and-the-orders-height-travelling-with-its-rows-2026-11-06) | Motion curves `--ease-enter` / `--ease-move`, `AnimatedHeight` on the order's lines, note box by grid rows, new line brought into view (2026-11-06) | |

| [D269](decisions.md#d269-the-counters-board-fills-the-screen-and-each-status-has-one-color-signal-2026-11-06) | Counter board: screen-height columns that scroll by themselves, one color signal per status, card order, empty state in To pay (2026-11-06) | |

| [D270](decisions.md#d270-the-categories-page-as-two-panels-with-a-photo-banner-2026-11-06) | Categories as two panels: main categories, a photo banner, subcategories; `?category=`, local during Reorder (2026-11-06) | D271 |

| [D271](decisions.md#d271-categories-goes-back-to-the-tree-d270-is-rolled-back-2026-11-10) | Categories back to the tree layout; PR #274 (D270) reverted, `moveItems` with it (2026-11-10) | |

| [D272](decisions.md#d272-only-the-better-auth-endpoints-our-pages-use-answer-over-http-2026-11-10) | Only the Better Auth endpoints our pages use answer over HTTP; owners could promote members through `/organization/update-member-role` (2026-11-10) | |

| [D273](decisions.md#d273-the-shop-designer-a-branch-layout-separate-from-its-tables-drawn-in-2d-and-3d-2026-11-10) | Shop designer: branch layout separate from dining tables (placements as rows, one per table), seats on the table, shared looks, `branch:update` (admin) / `table:manage` (counter) / owner-only `furniture:manage`, SVG editor and three.js viewer aiming for the owner's visual target; step 2a: layout GET/PUT saved whole at a version, 64 KB per floor, 768 KB route body, `LAYOUT_TABLE_UNAVAILABLE`, `seats` 1–20; step 2b: the editor on saved layouts (Design shop / View in 3D views, starters, floors, outline, edges and openings, Draw wall, the 409 flow with Load latest / Overwrite with mine, 3D shows the draft); step 2c: the viewer (3D table card with View QR and Show on plan, one selection for both views, cutaway reveals a hidden table, Try again when 3D is unavailable, no ambient occlusion); 3D reliability follow-up: viewer-owned navigation, fallback lists on phones and scene geometry disposal; step 3a: custom table looks (`custom_furniture_looks`, `furniture:manage`, `look` or `custom_look_id` with a restrict FK, `LOOK_IN_USE`, `LAYOUT_LOOK_UNAVAILABLE`), raw `$fetch` replaced by `ofetch` (TS2589); step 3b: a look's photo (`photo_asset_id`, no FK, attached and released in the look's batch, never copied to a new look); step 2d: quick actions beside the selection (Duplicate look asks which table), corner handles resize in 5 cm steps, typed lengths on the plan, "Saved by" (`updatedByName`), editing kept on phones; step 3d: chair and fixture looks (`custom_item_looks`, `branch_layout_item_looks` uses with a restrict FK on look and kind, kind never changes), built-in pictures rendered from our models, the Furniture looks page; step 3e: a chair's or fixture's own height (`ITEM_HEIGHTS` in the contract, `default_height_cm` added in place by `0062`), picking a piece in 3D with one selection for both views; step 3f: more furniture (lounge, bar and service, decor and lighting, outdoor; overhead pieces never warn) (2026-11-10) | D278, D281, D282 |
| [D274](decisions.md#d274-shop-designer-scenes-generated-surroundings-cc0-models-and-a-saved-preset-per-branch-2026-11-11) | Shop designer scenes: surroundings generated around the café (seeded, street on the door edge, neighbours from the building builders), CC0 glTF models with a license manifest, people and pets as layout items, the surroundings preset saved per branch in `branch_layouts.scene` with the layout's version, playback per viewer, the shadow kept on the café, animation only while visible; Neighborhood lane internal and benchmarked before the pilot, shipped after; QS4 answered (`connect-src 'self' blob:`); step 3g: people and pets as fixed-size layout items, generated from code until the owner's CC0 models, idle motion per viewer; step 3h: the lane from a seeded plan in the café's front frame, merged per shophouse, cutaway hides near shophouses, internal flag and `?bench=orbit` benchmark; step 4a groundwork: `branch_layouts.scene` (migration `0063`), the scene in the layout's draft and the Scene panel, flag kept; QS5 answered (pilot on production) (2026-11-11) | |
| [D275](decisions.md#d275-explore-a-third-person-café-world-with-a-map-built-on-the-shop-designer-2026-11-11) | Explore: one cafe's branches as a third-person world behind `NUXT_PUBLIC_EXPLORE`; GTA V as a mechanics reference only; a pin, a street door and Show in Explore publish a branch; own plan-based collision (no WebAssembly); a generated, procedurally animated avatar; districts generated per branch, joined by gateways; location used in the browser only; Canvas 2D minimap and full map with a waypoint; the counter opens the real menu; overlays pause; a pure ride state machine (decided by Claude at the owner's request); step E1: `loadSceneKit` and pure helpers from the branches index, `createStage({ orbit: false })`, ledges block, the camera follows through doorways, the avatar hides up close; step E2: one demo street, two curb stops, one arrival path and passenger cameras; E3 adds versioned branch pins, street doors and tenant-scoped public layouts; E4: published branches as districts joined in a chain (not a tree), one district in memory, the ride's `crossing` and `held`, the This street / All branches map, `useMenuHandoff` and Back to café, `geolocation=(self)` on cafe menu and Explore documents; E5: generated moto, road collision, curb recovery, and riding mode across gateways (2026-11-12); small and medium steps share a PR (2026-11-11) | |

| [D276](decisions.md#d276-studio-is-the-branch-layout-workspace-2026-11-12) | Dedicated Studio workspace, responsive panels, shared 2D/3D draft and selection, legacy links redirected (2026-11-12) | |
| [D277](decisions.md#d277-studio-editor-revision-2026-11-12) | Studio revision: explicit Save layout in a canvas chip (autosave rejected), one left sidebar with the header and panel rail, one floating toolbar for 2D and 3D, floor settings and kind-specific typed fields in the inspector, Assets as a catalog with finishes in the inspector, Manage looks inside Studio, floor picker kept on the canvas, `USplitter` sidebar 232–430 px that collapses instead of unmounting (2026-11-12) | D279 |
| [D278](decisions.md#d278-studio-canvas-follows-figma-2026-11-12) | Studio canvas follows Figma: furniture above edges for clicks, hover outline, Delete opens an edge, wheel pans and Ctrl/⌘ or pinch zooms, Studio-wide shortcuts (V H P W, arrows 5/25 cm, Shift+R), right-click menu with the quick bar for touch, Alt+drag copy; Room, Edit points, inside wall kinds and Shape in PR 2; multi-select in PR 3; PR 2 built: inside wall kinds and openings (optional JSON fields), Room with polygon-clipping, Edit points, `block` shapes with a name and height; PR 3 built: multi-select as `group` beside `selection`, set changes one undo step, tables never copied, smart guides, Alt distances (2026-11-12); camera follow-up (ISS-028): zoom and anchor kept when a panel toggles, zoom 10–800 %; Figma QA follow-ups: free turn and walls with Shift steps, corner turn zones, live modifier keys, Escape cancels, ellipse round block, copy/paste, Tab, align; owner's answers: 1 cm snap, arrows 1/10, Shift+drag joins, Room Add/Cut, paste on any floor, distribute, Ctrl/⌘+/ search, StudioNumberField; ISS-034: mitred wall bands, snapping to wall faces; Phase 5: layers with hide and lock, floor frames with canvas offsets, floor order, pages, several frames on one canvas (2026-11-13); small items: Shape click 1 m, right-click Copy/Paste here/order/Hide/Lock, Figma cursors, zoom 2–25,600 % | |
| [D279](decisions.md#d279-studio-saves-itself-with-a-version-history-2026-11-13) | Studio saves itself (2 s after a change, the same checked save, quiet), Save layout saves at once; a version history (a snapshot at most every 10 minutes, last 50) restored as one undo step; replaces D277's explicit save | |
| [D280](decisions.md#d280-studio-editing-follows-figmas-handles-shapes-and-flips-2026-11-13) | Studio editing like Figma (QA ED-01 to ED-11): side resize, turn just outside corners, handles at any size (`designer/handles.ts`), size badge, align one piece to its floor; shape `radius`, round `arcStart`/`arcSweep`/`arcInner`, `flipX`/`flipY` (optional JSON, same outline in 2D and 3D); rotation keeps 0–359° clockwise; no frame constraints | |
| [D281](decisions.md#d281-studio-guards-the-floor-drawing-in-the-editor-and-the-contract-2026-11-14) | Studio Phase 0 guards: outline must be a simple polygon and door/window ids unique (contract and server; repeated ids repaired on load), floor limits refused in `useLayoutDraft.change()`, removing Explore's street door asks then turns Explore off, corner delete drops openings the joined edge cannot take, 3D kept mounted | |
| [D282](decisions.md#d282-studio-contract-v2-floor-surfaces-and-one-wall-list-2026-11-14) | Studio contract v2: `slabs` (0..20 surfaces) and one `walls` list with `side`, `thickness`, `height`; v1 upgraded on read, on version restore and on save (`upgradeFloor`); joined points between corners and wall ends; Room merges/cuts surfaces and trims outer walls; real delete; empty new floor with Copy walls from floor below | |
| [D283](decisions.md#d283-studio-doors-windows-and-pieces-built-as-wanted-2026-11-14) | Opening `height`, window `sill`, door `swing`/`hinge`/`leaf: false` (`openingSpan`); item `z` above its floor (not stairs or figures); Explore swings leaves by hinge and swing | |
| [D284](decisions.md#d284-studio-snap-step-polygon-shapes-and-saved-groups-2026-11-14) | G cycles the snap step 1/5/10/25 cm; `block-poly` shapes with `points` in thousandths of their size; cafe-wide saved groups (`layout_groups`, migration 0066) placed as copies, no tables | |
| [D285](decisions.md#d285-studio-free-colours-wall-and-floor-finishes-door-and-window-styles-2026-11-14) | A finish is a palette key or `#rrggbb`, drawn with its slot's material; wall colour, floor surface `floor` and colour; door styles panel/glazed/louvred, window styles panes/single/shutters, with a colour | |
| [D286](decisions.md#d286-customers-stay-signed-in-for-90-days-owners-may-keep-a-workspace-sign-in-for-30-2026-11-25) | Customers 90 days renewed while used; Keep me signed in on the admin's sign-in: an owner's workspace session 30 days from sign-in (within 5 minutes of sign-in, owners only, never super admins); others keep a day, 2026-11-25 | |
| [D287](decisions.md#d287-manual-telegram-report-delivery-and-shift-check-2026-11-28) | Durable manual Telegram delivery, safe retries, and the staging shift check. Restore a report attempt on reload (2026-12-01). Verify the preview before a new delivery (2026-12-13). | |
| [D288](decisions.md#d288-cafe-requests-a-verified-account-asks-a-super-admin-approves-2026-11-28) | Cafe requests: a verified account asks from `/cafes`, one open at a time; a super admin approves (New cafe's plan in one batch with the request's guard) or rejects with a reason; free, no automatic approval, 2026-11-28 | |
| [D289](decisions.md#d289-bakong-cooldown-and-overdue-khqr-checks-2026-11-29) | Persist Bakong's cafe cooldown, keep other cafes checking, and show overdue KHQR checks (migration 0068), 2026-11-29 | |
| [D290](decisions.md#d290-nuxt-47-and-nuxt-ui-413-2026-11-29) | Upgrade Nuxt and Nuxt UI, with the SSR fetch, form transition and account picker compatibility changes | |
| [D291](decisions.md#d291-the-api-contract-endpoints-defined-once-served-by-orpc-2026-11-30) | API contract: endpoints declared once in `shared/contracts/` (oRPC 1.16.7, Valibot), implemented in `<feature>.procedures.ts`, called through `apiClient`; OpenAPI document and Scalar page in development; file routes migrate domain by domain; A2 moved the platform, public and account surfaces (validation after access, `withPath`, `CAFE_SURFACES`); A3 the shop and counter (`branch()`, `idempotencyKey()`, the path's branch); A4a the admin's branches (detailed deletes, `LARGE_BODIES`); A4b the reports and refund (CSV as `textFileDownload`, `telegram()`); A4c the menu's categories and items; A4d the Options and Add-ons libraries (a child's delete answers its parent); A4e availability rules and promotions; A4f staff and the admin's session (`useWorkspaceSession(surface)`); A4g–A4j the rest of the admin (what stays a file route); A5 the clean-up (`read(key, fetch)`, lint against new file routes), 2026-11-30. OpenAPI coverage and support exit amended 2026-12-01. Typed idempotency keys, OpenAPI recovery error examples and query constraints added 2026-12-02. Counter queue tracing evaluated and deferred on the same date. | |
| [D292](decisions.md#d292-supply-chain-install-policy-server-promise-lint-and-checkout-credentials-2026-12-03) | Strict one-day release age, trust-downgrade policy (7-day window) and no exotic subdependencies in pnpm; type-aware promise rules on `server/**` and `shared/**`; checkouts keep no token; fast-check, Stryker, knip and workflow scanners in CI evaluated and not adopted, 2026-12-03 | |
| [D293](decisions.md#d293-type-check-testunit-and-teste2e-2026-12-03) | `test/unit` and `test/e2e` type-checked by `pnpm typecheck` through `test/tsconfig.json` (extends Nuxt's app project, referenced from the root); mocks fixed to the contract types; one `@types/node` through a pnpm override, 2026-12-03 | |
| [D294](decisions.md#d294-core-cafe-feature-reliability-batch-2026-12-03) | Guarded returns and refund replays, exact Bakong amounts, checkout eligibility, staff grants, protected credentials, upload reconciliation, and report destination checks. Two-cafe HTTP regression coverage, 2026-12-03. | |
| [D295](decisions.md#d295-tester-docs-at-docs-a-nuxt-content-layer-for-dev-e2e-and-staging-only-2026-12-04) | Tester docs at `/docs`: a Nuxt Content layer extended only for dev, the e2e build and staging (never `--envName prod`); browser-only pages on WebAssembly SQLite with the CSP exception on `/docs` only; trust front matter, rule and case IDs checked by tests; pilot content, 2026-12-04. Every area and Shared behaviours; AGENTS.md names the tester page, 2026-12-04. Simple-first pages, Mermaid diagrams (reverses text blocks) and plain labels (`CAFE-R1`, `ORDER-T1`), 2026-12-05 | |
| [D296](decisions.md#d296-living-lists-out-of-the-progress-log-a-plans-index-and-a-docs-check-2026-12-05) | Progress is the work log only; open questions, known limitations and verification pitfalls get their own pages; phase tables to history; a plans index with one status per plan; `test/unit/docs.test.ts` checks links, anchors, the decision index and the feature reference; decision headings always `### D<n>:`, 2026-12-05. Follow-up: the full stack recipe, layer table and worked example follow D291; lint refuses direct `useFetch`/`useAsyncData`/`$fetch` in `app/`; examples fenced ` ```ts check ` are type-checked; named files and `apiClient` endpoints must exist | D306 |
| [D297](decisions.md#d297-permissions-for-points-and-vouchers-stay-until-phase-7-qv1-2026-12-05) | Voucher, voucher-template and points permissions stay as phase 7's design; re-confirmed with their routes when phase 7 starts (QV1) | |
| [D298](decisions.md#d298-khqr-check-again-and-the-owners-telegram-alert-for-review-cases-2026-12-05) | KHQR **Check again** reopens the newest 25 unchecked QRs (owners, cooldown kept, one batch at a time); a new review case alerts the Server errors and reminders chats | |
| [D299](decisions.md#d299-google-refusals-name-their-reason-an-ended-workspace-sign-in-says-why-2026-12-07) | Google refusals name their reason (temporary password, super admin without two-step sign-in, disabled); the admin, counter and console sign-ins say why a sign-in ended (`SESSION_EXPIRED`), 2026-12-07 | |
| [D300](decisions.md#d300-the-docs-describe-the-whole-app-one-page-per-screen-behaviours-how-its-built-2026-12-09) | `/docs` describes the whole app: 44 screen pages (everything each screen does), 16 behaviour pages, How it's built, journeys, a demo script; labels kept; never in production | |
| [D301](decisions.md#d301-the-docs-sections-are-header-tabs-the-left-column-lists-only-the-current-section-2026-12-09) | `/docs` sections are header tabs (Nuxt docs layout); the left column lists only the current section; folder names and icons from `.navigation.yml`, 2026-12-09 | |
| [D302](decisions.md#d302-a-standard-for-explaining-flows-exactly-as-the-code-runs-them-2026-12-10) | Flow docs standard: trace before writing, five-part steps, terms explained apart, data, tests, edge cases and findings; Table QR as the reference, 2026-12-10 | |
| [D303](decisions.md#d303-flow-pages-are-read-in-steps-with-diagrams-to-zoom-coloured-code-and-terms-explained-in-place-2026-12-10) | Flow pages: diagrams open to zoom and drag, with replies and `alt` failures; coloured unwrapped code; `::steps`; data with reasons; terms as YAML with popovers and cards, 2026-12-10 | |
| [D304](decisions.md#d304-flow-pages-open-with-a-map-drawn-from-their-own-steps-2026-12-10) | Flow map: `flowMap` front matter, columns with failure branches on wide surfaces and an ordered list on narrow surfaces, a side panel showing the step's own Markdown, the journey kept in the Markdown but not shown (links to a step open its panel), optional pictures in `flow-art/`; the content test keeps map and steps the same, 2026-12-10 | |
| [D305](decisions.md#d305-an-invalid-table-qr-clears-the-previous-table-2026-12-11) | A Table QR 404 clears this tab's previous table and keeps the cart. Temporary scan failures retain the selection for retry. | |
| [D306](decisions.md#d306-short-work-log-entries-and-the-rest-of-the-agent-docs-cleanup-2026-12-22) | One log entry of at most 3 lines per pull request; current-state without pull request lists; AGENTS.md under 8 KiB; private security findings; PR template; Replaced by column, 2026-12-22 | |
| [D307](decisions.md#d307-access-is-checked-when-the-request-arrives-not-again-at-commit-2026-12-22) | Access is checked when the request arrives: an in-flight payment, cancel or refund still finishes after the cashier is disabled or the cafe suspended, 2026-12-22 | |
| [D308](decisions.md#d308-each-deployed-worker-runs-beside-its-database-2026-12-22) | A fixed `placement.region` beside each `d1DatabaseId` (staging Singapore, production Osaka) instead of Smart Placement or moving the database, 2026-12-22 | D312 |
| [D309](decisions.md#d309-the-browser-gets-a-list-of-endpoints-not-the-api-contract-2026-12-22) | The browser gets method, path and idempotency flag per endpoint, made at build time; the build fails if the contract, or the phone library on customer pages, gets back, 2026-12-22 | |
| [D310](decisions.md#d310-smaller-images-one-queue-request-earlier-page-code-and-menu-limits-2026-12-22) | Logos at 256 px, a 480 px poster copy for lists, the pause in the counter queue's answer, page and layout code loaded during the sign-in check, and a maximum for five menu lists, 2026-12-22 | |
| [D311](decisions.md#d311-local-checks-follow-what-a-change-can-break-github-runs-the-rest-2026-12-22) | Four levels of local checks, the full browser suite on GitHub only, the tester pages check sees uncommitted work, docs-only pull requests skip the e2e steps, 2026-12-22 | |
| [D312](decisions.md#d312-production-starts-again-on-an-empty-database-in-singapore-2026-12-22) | Production on a new, empty D1 database in Singapore, no data copied (no orders or menu items); replaces the production half of D308, 2026-12-22 | |
| [D313](decisions.md#d313-page-code-is-measured-on-real-screens-and-what-a-screen-doesnt-need-waits-2026-12-22) | Speed changes are measured with `scripts/speed.mjs`; Better Auth's browser half left out, menu cards hydrated near the screen, rare dialogs, the reports' chart and the item editor loaded later, 2026-12-22 | |
| [D314](decisions.md#d314-a-phone-gets-the-first-screens-photos-first-2026-12-22) | On a phone, menu photos below the first four items are asked for when near the screen; dialog files fetched ahead wait for the photos on screen; photos no longer fade in (replaces D158's fade), 2026-12-22 | |
| [D315](decisions.md#d315-the-customers-default-branch-has-opening-hours-and-a-branchs-time-zone-locks-with-its-first-order-2026-12-24) | The customers' default branch is the first by name with opening hours, decided on the server (changes D95), and an order keeps its branch; a branch's time zone locks with its first order, 2026-12-24 | |
| [D316](decisions.md#d316-staff-access-and-existing-accounts-the-cafe-that-made-it-and-a-confirmed-email-2026-12-24) | A cafe resets the password only of an account it created; an existing account gets staff or owner access only with a confirmed email; an account a cafe makes starts unconfirmed; the confirmation link needs the signed-in account, a reset by email confirms too, 2026-12-24 | |
| [D317](decisions.md#d317-a-guests-orders-join-an-account-only-after-a-yes-and-what-leaving-an-account-clears-2026-12-25) | A guest's orders join an account only after a yes, proven by the guest's own session (changes D156); a Google-only account sets a password before deleting; sign-out and deletion empty the browser's carts; an order at a suspended cafe doesn't hold up a deletion, 2026-12-25 | |
| [D318](decisions.md#d318-a-create-whose-answer-cant-be-stored-is-found-again-by-its-key-2026-12-25) | Adding staff, creating a cafe, asking for one, and adding or transferring an owner take an `Idempotency-Key`; a retry finds the record and never the temporary password (extends D50), 2026-12-25 | |
