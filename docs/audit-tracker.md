# Feature audit tracker

Track one observable outcome per row. A merge proves that code landed. It does not prove the fix was deployed, that the original failure was replayed, or that other paths through the feature work.

## Coverage by business journey

Use this index to choose work. The scenario tables below hold the evidence. A reference covers only the named outcome. “No row” means this tracker has no matching scenario. Search code, tests, progress and closed PRs before treating it as a gap.

| Journey | Recorded scope | Where to go next |
|---|---|---|
| Sign-in and account recovery | Workspace sign-out, account switching, two-step sign-in and password recovery (#416, #420–#426) | Pause similar interruption checks unless a specific gap matters to a user or a regression is reported. |
| Staff and counter access | Role edits, disable, branch selection and reconnect (#417–#419) | Follow the reconnect test evidence on #418 separately from access policy. |
| Menu and offers | Search, open offers, choices and sold-out items (#382–#385, #398–#399) | See the required add-on and badge scenarios (#428) before repeating a price display audit. |
| Promotions | Editing, creating, publishing and posting to Telegram (#433). Setup to a paid order, and a start or end at midnight. | See the checked rows: one browser journey from setup to a paid order, and a menu left open through midnight, remain untested. |
| Checkout and customer history | Placement, edits, cancellation, order tracking and reorder (#376, #380, #384, #388). Solved refusals, the old total and reorder with a scanned table (#432). | Check the existing rows before another order retry audit. |
| Counter fulfilment and cash | Payment deadline, preparation, cancellation, pickup and completion (#377–#381, #386, #394–#397). Opening, closing and Resume now (#432). | Prefer other journeys unless new evidence changes the risk. |
| Refunds and payment reconciliation | Refund cutoff and recorded returns (#374, #388). KHQR has separate rows (#390–#392). | KHQR deferred for the current review. |
| Telegram | Report delivery, order alerts and order links (#375, #387, #395) | Distinguish message delivery from report accuracy. |
| Reports | Sales by item search and CSV (#427). See the merged and checked rows. | See the immediate download scenario before repeating search timing tests. |
| Branch operations | Ordering pauses (#381), overnight hours and checkout cutoff (#427). | See #431 for overnight display and concurrent edits, and the checked row for a live close with an open cart. |
| Catalog administration | Required add-on pricing from catalog to quote (#428). An add-on price edit through to a placed order over HTTP. | A single browser journey from admin publication to a placed order remains untested. |
| Platform cafe management | Owner selection (#429) and Your cafes after session loss (#430). | Check a transfer with both accounts open against the same seeded database. |

Maintain one line per journey. Update its scope when a scenario adds meaningful coverage. Mark a gap as covered only when a scenario records the result. Recheck deferred scope against the current request.

## Before starting an audit

1. Read this file on latest main. Check the previous PR and any **PR in progress** rows against GitHub. Reconcile merged, closed and reverted work in the next authorized update. Search open and closed PRs (including unmerged audits), issues and [progress](progress.md) by role, symptom and operation. Check again before starting a fix.
2. Match the actor, action, timing and expected result. Two reports of the same failure share one row. A different failure point, role or outcome is a new scenario even if the feature has a merged fix. Coordinate with an active PR instead of starting another.
3. Follow the requested scope. Otherwise prioritize a reported recurrence, unresolved work, then the highest-impact untested path. Look for gaps around permissions, competing edits, offline retries, deadlines and what other screens show. Skip an identical check only when its evidence still applies.

4. For an open-ended “next”, state the new user outcome and why it outranks a different journey. Rotate to another business area after related fixes. A different button or another lost response alone is a weak reason to repeat an audit. Return for a report, a relevant code change or a named gap with material impact.
5. Keep intermittent test failures with the scenario they exercised. Inspect the failing screen and distinguish a test assumption from a product regression before opening another feature audit.

## When a bug comes back

Reopen the original row as **Open** and keep the earlier PR and test reference. Record the new date, affected build or environment if known, symptom and next check. A user report is enough to reopen. Mark it **Reported** until reproduced. Check whether the affected build contains the fix before calling it a regression.

Run a **Regression check** on the current revision. Replay the original failure and a nearby variation, then check why the old test missed it. Record the trigger, outcome and remaining gap. If the original path passes but another fails, keep the original evidence and link the new row. A passing mock alone cannot close a report from a real device.

## After an audit

- Update the same row in the audit or fix PR, including a scoped **Checked** result when nothing failed. For read-only work, give the proposed row privately and carry it into the next authorized edit. Keep unresolved security details out of this public repository per [AGENTS.md](../AGENTS.md).
- Use **Open** for unresolved findings, **PR in progress** for proposed fixes and **Merged** after confirming inclusion on main. Closed without a fix or reverted goes back to **Open**. Move rows between sections without copying them.
- Keep evidence separate from status. Record **Reported**, **Inferred** or **Reproduced**, the revision, a test or PR link, and what still needs checking. Distinguish isolated logic, mocked browser, database, staging and production. Add **Verified** only with the build, environment and result for the specific replay. A green deploy smoke check alone is insufficient.
- In the final handoff name the rows changed, any blocked checks and the next uncovered case. Keep detailed steps and logs in the PR.

## Active scenarios

| Scenario | Last audited | Status | Evidence and next check |
|---|---|---|---|
| Promotions · Reload after a concurrent edit | 2026-12-24 | PR in progress | [#433](https://github.com/kimsourly1912/nuk-cafe-admin/pull/433) · Reproduced on 1a294096 in Chromium with mocked responses. Reload kept the whole old form at the new version, so saving put the old discount back. See promotion-form.test.ts and promotions.test.ts. Two admin sessions sharing a database remain untested. |
| Promotions · scheduled Telegram post after the promotion changes | 2026-12-24 | PR in progress | [#433](https://github.com/kimsourly1912/nuk-cafe-admin/pull/433) · Reproduced on 1a294096 with real services, local SQLite and a fake Telegram. It sent the old poster, and nothing said posts were waiting. See marketing.service.test.ts and promotions.test.ts. A real channel remains untested. |
| Promotions · create with a lost reply | 2026-12-24 | PR in progress | [#433](https://github.com/kimsourly1912/nuk-cafe-admin/pull/433) · Reproduced on 1a294096 in Chromium with mocked responses. The create had no key, so a second press made a second one. See promotions.service.test.ts and promotions.test.ts. A real network drop on a phone remains untested. |
| Promotions · post dates against the promotion’s own | 2026-12-24 | PR in progress | [#433](https://github.com/kimsourly1912/nuk-cafe-admin/pull/433) · Reproduced on 1a294096 with real services and in Chromium. The caption left out a future first day, a time after the last day was accepted, and the menu said an offer not started yet may have ended. See marketing.service.test.ts, channels.test.ts and shop-marketing.test.ts. An admin’s device in another time zone than the cafe remains untested. |
| Promotions · publish a draft that names an archived item | 2026-12-24 | PR in progress | [#433](https://github.com/kimsourly1912/nuk-cafe-admin/pull/433) · Reproduced on 1a294096 with real services and local SQLite, also with the archive at the same moment. See promotions.service.test.ts. The editor’s message was not replayed in a browser. |
| Promotions · day it was ended by hand | 2026-12-24 | PR in progress | [#433](https://github.com/kimsourly1912/nuk-cafe-admin/pull/433) · Reproduced on 1a294096 in isolated logic with the device in Phnom Penh and New York. See promotion-form.test.ts. |

## Checked scenarios

| Scenario | Last audited | Status | Evidence and remaining coverage |
|---|---|---|---|
| Promotions · setup to a paid order | 2026-12-24 | Checked | Audited on 1a294096 over HTTP on the built server with local SQLite: publish, price edit, end, payment, refund and permissions. A full browser journey is untested. |
| Promotions · starting or ending at midnight with checkout open | 2026-12-24 | Checked | Audited on 1a294096 with real services and local SQLite. A menu page left open through midnight is untested. |
| Branch hours · live branch closes with an open cart | 2026-12-24 | Checked | Audited on 49034757 with the built server and local SQLite, plus the mounted checkout page. A real phone left open through closing remains untested. |
| Catalog to order · published item with an add-on price edit | 2026-12-24 | Checked | Audited on 49034757 over HTTP on the built server with local SQLite, from publication and the price edit to a placed order. One full browser journey remains untested. |
| Platform · cafe lists after ownership changes | 2026-12-24 | Checked | [#430](https://github.com/kimsourly1912/nuk-cafe-admin/pull/430) · Isolated role and list functions on 199916af with synthetic memberships. New owner gained Admin and Counter. Former owner kept unrelated cafes and Counter only with active branch duties. Database write and live sessions were outside this replay. |
| Branch hours · menu and checkout at overnight closing | 2026-12-23 | Checked | Isolated bc6b973b replay allowed orders at 01:44, stopped them at 01:45 and reported closed at 02:00. See the live close with an open cart above. |
| Sales by item · CSV after filters settle | 2026-12-23 | Checked | [#427](https://github.com/kimsourly1912/nuk-cafe-admin/pull/427) · Isolated bc6b973b replay kept all 22 matching rows across pages, the newer item name and the refund. A concurrent payment during export remains untested. |
| Staff · real branch reassignment or disable ends an existing session | 2026-12-23 | Checked | [Database tests](../server/features/identity/tests/staff.service.test.ts) on 0bc74d81 used Better Auth and local SQLite. The customer account survived disable. See the separate queue and branch picker reconnect cases. |
| Staff · two saves start from one version | 2026-12-23 | Checked | Same database suite on 0bc74d81 accepted one write and rejected the other. This covers storage only. The second owner's editor is tracked under merged fixes. |
| Counter · queue refresh after reconnect | 2026-12-23 | Checked | Isolated replay on 794c8a36 cleared the queue on 401, retained the session on a temporary failure and cleared it on the next 401. Next check a real tablet with an order panel open. |

## Merged fixes

| Scenario | Last audited | Status | Evidence and remaining coverage |
|---|---|---|---|
| Counter · branch opens or closes while the queue stays open | 2026-12-24 | Merged | [#432](https://github.com/kimsourly1912/nuk-cafe-admin/pull/432) · Reproduced on 49034757 in Chromium against the built server with local SQLite. The badge, banner and Pause kept the status from page load and hid another tablet's pause. See pause-orders.test.ts and counter.service.test.ts. A real tablet left open through opening time remains untested. |
| Checkout · refusal stays after the order can be placed again | 2026-12-24 | Merged | [#432](https://github.com/kimsourly1912/nuk-cafe-admin/pull/432) · Reproduced on 49034757 in Chromium with a real sold-out switch and a real pause. A lost reply and a key conflict must stay after a good quote. See shop-checkout.test.ts and pause-orders.test.ts. Last orders passing during a refusal remains untested. |
| Order again · table scanned at another branch | 2026-12-24 | Merged | [#432](https://github.com/kimsourly1912/nuk-cafe-admin/pull/432) · Reproduced on 49034757 in Chromium with seeded branches. The table still decides the menu (D141). The message names the branch and offers Switch to pickup. See shop-tracking.test.ts. A table from another cafe in the same tab remains untested. |
| Checkout · crossed-out total after a quantity change | 2026-12-24 | Merged | [#432](https://github.com/kimsourly1912/nuk-cafe-admin/pull/432) · Reproduced on 49034757 in Chromium with a real price change. The charged total was right. See shop-checkout.test.ts and checkout.test.ts. Two price changes during one review remain untested. |
| Counter · Resume now for an owner with the Staff role | 2026-12-24 | Merged | [#432](https://github.com/kimsourly1912/nuk-cafe-admin/pull/432) · Reproduced on 49034757 in Chromium with a real branch_staff row. See pause-orders.test.ts. Plain staff were checked with a mocked pause. A permission change while the queue is open remains untested. |
| Branch settings · today’s hours after midnight | 2026-12-24 | Merged | [#427](https://github.com/kimsourly1912/nuk-cafe-admin/pull/427) · Reproduced in isolated handlers on bc6b973b. Friday 18:00–02:00 shows Open now and Closed today at 01:00 Saturday in Phnom Penh. Sunday into Monday also fails. [#431](https://github.com/kimsourly1912/nuk-cafe-admin/pull/431) · [Chrome baseline](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51493939969) with mocked responses on 92eb7a20. Check a tab left open through midnight separately. |
| Branch settings · Reload after a concurrent hours edit | 2026-12-24 | Merged | [#431](https://github.com/kimsourly1912/nuk-cafe-admin/pull/431) · Reproduced stale hours and address in the retry body on 0530ff62 and in the [Chrome baseline](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51493939969) on 92eb7a20. See branches.test.ts. Two owner sessions sharing a database remain untested. |
| Your cafes · session ends while the page is open | 2026-12-24 | Merged | [#430](https://github.com/kimsourly1912/nuk-cafe-admin/pull/430) · Reproduced in [mocked Chrome CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51489873511/job/159122783316) on db407754 before the fix. Merged on 0530ff62. [PR CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51490982604/job/159126674817) passed reconnect and Retry with mocked responses. A real two-account transfer remains untested. |
| Platform · owner choice during account lookup | 2026-12-24 | Merged | [#429](https://github.com/kimsourly1912/nuk-cafe-admin/pull/429) · Merged on 199916af. All 17 platform-owners.test.ts cases passed in PR CI. Post-transfer access is tracked separately. |
| Menu · discount badge beside the lowest price across sizes | 2026-12-24 | Merged | [#405](https://github.com/kimsourly1912/nuk-cafe-admin/pull/405) closed without merge. [#428](https://github.com/kimsourly1912/nuk-cafe-admin/pull/428) pairs the badge with the priced size after [browser reproduction](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51479974017) on 36be2147. See shop-menu.test.ts for overlapping offers and menu.test.ts for sold-out sizes. Next check a live stock change on a phone. |
| Menu · minimum orderable price with required paid add-ons | 2026-12-24 | Merged | [#428](https://github.com/kimsourly1912/nuk-cafe-admin/pull/428) · Isolated de523aa7 replay showed $3.00 with no valid choice below $3.50. See menu.test.ts and shop-menu.test.ts. Next check a real branch menu after an add-on price edit. |
| Sales by item · download immediately after typing | 2026-12-23 | Merged | [#427](https://github.com/kimsourly1912/nuk-cafe-admin/pull/427) · Reproduced in isolated handlers on bc6b973b. The visible Latte search exported 26 rows before the 300 ms delay and 22 after. [Browser test](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51385548826) on aba3ff06 passed the immediate click with category and sort. Next check mobile download from the Actions menu. |
| Email password reset · interrupted Save password | 2026-12-23 | Merged | [#426](https://github.com/kimsourly1912/nuk-cafe-admin/pull/426) · Reproduced with isolated handlers on 3ba4f805. See auth-state.test.ts for manual retry with used and available links. Next check real session revocation after an interrupted save. |
| Workspace password change · interrupted response | 2026-12-23 | Merged | [#425](https://github.com/kimsourly1912/nuk-cafe-admin/pull/425) · Reproduced in isolated handlers on 4805c373 across admin, counter and platform. See password.test.ts for mocked admin recovery. Next check real session rotation after a lost cookie. |
| Two-step sign-in · interrupted Turn off | 2026-12-23 | Merged | [#424](https://github.com/kimsourly1912/nuk-cafe-admin/pull/424) · Isolated replay on d861417d. See two-factor.test.ts for status checks and page recovery. Next check a physical device without a replacement cookie. |
| Two-step sign-in · interrupted setup confirmation | 2026-12-23 | Merged | [#424](https://github.com/kimsourly1912/nuk-cafe-admin/pull/424) · Isolated replay on d861417d. See two-factor.test.ts for confirmation and the next login. Next check mandatory console setup with an interrupted reply. |
| Account security · Sign out other devices with an uncertain reply | 2026-12-23 | Merged | [#423](https://github.com/kimsourly1912/nuk-cafe-admin/pull/423) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51292526943) on 40f3107b passed two seeded browser sessions with normal and lost replies. Third-device login was simulated. |
| Password recovery · Use another email during Send again | 2026-12-23 | Merged | [#422](https://github.com/kimsourly1912/nuk-cafe-admin/pull/422) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51286347019) on 3af88731 passed both delayed resend cases in auth-state.test.ts. Inbox delivery timing remains unverified. |
| Workspace · automatic sign-out after a customer signs in | 2026-12-23 | Merged | [#421](https://github.com/kimsourly1912/nuk-cafe-admin/pull/421) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51281884293) on ec3591b2 passed mocked retries in admin, counter and console. Next check with real sessions. |
| Customer · temporary password with no available destination | 2026-12-23 | Merged | [#421](https://github.com/kimsourly1912/nuk-cafe-admin/pull/421) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51281884293) on ec3591b2 passed a seeded sign-out retry and controlled account-switch tests. Real two-tab timing remains unverified. |
| Refused workspace · Use another account with an interrupted request | 2026-12-23 | Merged | [#420](https://github.com/kimsourly1912/nuk-cafe-admin/pull/420) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51274300360) on 215aca1c passed the mocked refusal panel and concurrent login unit tests. Real tabs remain unverified. |
| Customer · interrupted sign-out from the account menu | 2026-12-23 | Merged | [#420](https://github.com/kimsourly1912/nuk-cafe-admin/pull/420) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51274300360) on 215aca1c passed the seeded retry after an interrupted request and lost reply. Physical device handoff remains unverified. |
| Counter · return to Choose a branch while still online after access changes | 2026-12-23 | Merged | [#419](https://github.com/kimsourly1912/nuk-cafe-admin/pull/419) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51269363432) on 042a42f6 passed simulated tab return and reconnect with a separate owner. Physical wake without events remains unverified. |
| Counter · reconnect on Choose a branch after access changes | 2026-12-23 | Merged | [#418](https://github.com/kimsourly1912/nuk-cafe-admin/pull/418) · [Cloud CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51237647564) on e72393c1 passed the seeded owner disable on reconnect and mocked temporary failure with Retry. [Later CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51377787996) timed out on a network error with branches hidden, then passed unchanged. Isolated bc6b973b replay redirected on Retry after revocation. The reconnect test also timed out in #429 and passed unchanged on rerun. First request failure remains unexplained. |
| Staff · role change committed, reply lost | 2026-12-23 | Merged | [#417](https://github.com/kimsourly1912/nuk-cafe-admin/pull/417) · Reproduced on 45bec391 in isolated logic. Mock browser on 0bc74d81 confirmed one write and a refreshed list (STAFF-T18). Check a delayed reply after a second owner changes roles. |
| Staff · disable committed, reply lost | 2026-12-23 | Merged | [#417](https://github.com/kimsourly1912/nuk-cafe-admin/pull/417) · Reproduced on 45bec391 in isolated logic. Mock browser on 0bc74d81 confirmed row removal after the person was absent. On 410afe65 the double-failure test kept the row. Next check another owner re-adding the person before confirmation. |
| Staff · two owners change the same person | 2026-12-23 | Merged | [#417](https://github.com/kimsourly1912/nuk-cafe-admin/pull/417) · Reproduced stale retry on 45bec391. Mock browser on 2c1c631a preserved the draft, blocked Save until review and sent the latest version (STAFF-T10). Next check another edit during review. |
| Staff · same assignments entered differently | 2026-12-23 | Merged | [#417](https://github.com/kimsourly1912/nuk-cafe-admin/pull/417) · Reproduced in isolated logic on 45bec391. Mock browser and database tests on 0bc74d81 confirmed no write or logout (STAFF-T17). Check a restored draft after a branch is archived. |
| Workspace sign-out · lost request or lost reply | 2026-12-23 | Merged | [#416](https://github.com/kimsourly1912/nuk-cafe-admin/pull/416) · Reproduced in isolation. [CI](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/51222907694) ran workspace-sign-out.test.ts and session.test.ts. Staging smoke passed on 45bec391. Offline tablet handoff remains unverified. |
| Workspace sign-out · another tab signs in during cleanup | 2026-12-23 | Merged | [#416](https://github.com/kimsourly1912/nuk-cafe-admin/pull/416) · Controlled page swap and delayed cleanup tested in test/unit/workspace-sign-out.test.ts. Real two-tab timing remains unverified. |
| Open offer after a menu refresh | 2026-12-22 | Merged | [#399](https://github.com/kimsourly1912/nuk-cafe-admin/pull/399) · PR records isolated replay and a browser case for price changes and removal. No fresh device replay. |
| Customer menu search highlights in Khmer and mixed names | 2026-12-22 | Merged | [#398](https://github.com/kimsourly1912/nuk-cafe-admin/pull/398) |
| Mark ready and Complete before the queue refreshes | 2026-12-22 | Merged | [#397](https://github.com/kimsourly1912/nuk-cafe-admin/pull/397) |
| Cash reply lost across pay-by | 2026-12-22 | Merged | [#396](https://github.com/kimsourly1912/nuk-cafe-admin/pull/396) |
| Telegram Open order at pay-by | 2026-12-22 | Merged | [#395](https://github.com/kimsourly1912/nuk-cafe-admin/pull/395) |
| Counter new-order badge and chime history | 2026-12-21 | Merged | [#394](https://github.com/kimsourly1912/nuk-cafe-admin/pull/394) |
| Manual KHQR confirmation at the order deadline | 2026-12-21 | Merged | [#392](https://github.com/kimsourly1912/nuk-cafe-admin/pull/392) |
| KHQR warning after switching currency | 2026-12-21 | Merged | [#391](https://github.com/kimsourly1912/nuk-cafe-admin/pull/391) |
| KHQR duplicate refund warning | 2026-12-21 | Merged | [#390](https://github.com/kimsourly1912/nuk-cafe-admin/pull/390) |
| Telegram ready alerts after a missed claim and delayed send confirmation | 2026-12-21 | Merged | [#387](https://github.com/kimsourly1912/nuk-cafe-admin/pull/387) |
| Payment retry after a recorded return | 2026-12-21 | Merged | [#388](https://github.com/kimsourly1912/nuk-cafe-admin/pull/388) |
| Guest cancellation attribution after linking an account | 2026-12-21 | Merged | [#388](https://github.com/kimsourly1912/nuk-cafe-admin/pull/388) |
| Overnight pickup numbers and finished-order lookup | 2026-12-18 | Merged | [#386](https://github.com/kimsourly1912/nuk-cafe-admin/pull/386) |
| Menu quantity controls and partial additions | 2026-12-18 | Merged | [#385](https://github.com/kimsourly1912/nuk-cafe-admin/pull/385) |
| Repeat-order preparation notes and cross-tab checkout edits | 2026-12-18 | Merged | [#384](https://github.com/kimsourly1912/nuk-cafe-admin/pull/384) |
| Selected add-ons after menu changes | 2026-12-18 | Merged | [#383](https://github.com/kimsourly1912/nuk-cafe-admin/pull/383) |
| Sold-out changes across the counter, menu and checkout | 2026-12-18 | Merged | [#382](https://github.com/kimsourly1912/nuk-cafe-admin/pull/382) |
| Counter pauses and customer ordering deadlines | 2026-12-18 | Merged | [#381](https://github.com/kimsourly1912/nuk-cafe-admin/pull/381) |
| Customer order status and history recovery | 2026-12-18 | Merged | [#380](https://github.com/kimsourly1912/nuk-cafe-admin/pull/380) |
| Counter cancellation after a lost reply | 2026-12-14 | Merged | [#379](https://github.com/kimsourly1912/nuk-cafe-admin/pull/379) |
| Finished today refresh across devices | 2026-12-14 | Merged | [#378](https://github.com/kimsourly1912/nuk-cafe-admin/pull/378) |
| Original guest names on counter orders | 2026-12-14 | Merged | [#377](https://github.com/kimsourly1912/nuk-cafe-admin/pull/377) |
| Checkout edits after a lost placement response | 2026-12-14 | Merged | [#376](https://github.com/kimsourly1912/nuk-cafe-admin/pull/376) |
| Telegram report preview and delivery recovery | 2026-12-13 | Merged | [#375](https://github.com/kimsourly1912/nuk-cafe-admin/pull/375) |
| Owner refund recovery and cutoff | 2026-12-13 | Merged | [#374](https://github.com/kimsourly1912/nuk-cafe-admin/pull/374) |

Earlier rows link to the original PR for evidence. Where a row has only a link, verification beyond the merge is unknown until checked.
