# Feature audit tracker

Use this shared record to choose one flow and avoid repeating work across sessions. Each row covers only the scenario named. The initial entries use dates from [progress](progress.md) and merged PRs. Fixed means the change merged into main. It does not establish deployment or a fresh test result.

## Before starting an audit

1. Read this file on the latest main. Search open PRs and issues for the flow, symptoms and related roles. Check linked PRs for merges, closures or reverts. If a flow is missing, search [progress](progress.md) before assuming it is new.
2. Follow the requested scope. For **Open**, continue from the evidence and next step. For **PR in progress**, coordinate on that PR or choose another flow. For **Fixed**, skip unless relevant code changed, new evidence appeared or a recheck was requested. Label any repeat **Regression check** and record why.
3. When free to choose, prioritize an unaudited flow. Check open PRs again before starting a fix so two sessions do not duplicate work.

## After an audit

Update the scenario in place with its date, status, reference and evidence. Use **Checked** for a scoped audit with no finding and **Open** for unresolved findings. Distinguish reproduced behavior from code inference and reports. Include the next step for open work. Record a proposed fix as **PR in progress** with its branch or PR. Confirm the merge on main before marking **Fixed**. Return a closed, unmerged fix to **Open** if unresolved. Keep detailed test results in the PR.

## Unresolved

| Scenario | Last audited | Status | Evidence and next step |
|---|---|---|---|
| Menu card badge with overlapping discounts on different sizes | 2026-12-22 | Open | Isolated replay showed 10% off beside $3.00 reduced to $2.50, even when the size earning 10% off was sold out. Use the displayed variation's badge and keep server pricing unchanged. |

## Merged fixes

| Scenario | Last audited | Status | Reference |
|---|---|---|---|
| Open offer after a menu refresh | 2026-12-22 | Fixed | [#399](https://github.com/kimsourly1912/nuk-cafe-admin/pull/399) |
| Customer menu search highlights in Khmer and mixed names | 2026-12-22 | Fixed | [#398](https://github.com/kimsourly1912/nuk-cafe-admin/pull/398) |
| Mark ready and Complete before the queue refreshes | 2026-12-22 | Fixed | [#397](https://github.com/kimsourly1912/nuk-cafe-admin/pull/397) |
| Cash reply lost across pay-by | 2026-12-22 | Fixed | [#396](https://github.com/kimsourly1912/nuk-cafe-admin/pull/396) |
| Telegram Open order at pay-by | 2026-12-22 | Fixed | [#395](https://github.com/kimsourly1912/nuk-cafe-admin/pull/395) |
| Counter new-order badge and chime history | 2026-12-21 | Fixed | [#394](https://github.com/kimsourly1912/nuk-cafe-admin/pull/394) |
| Manual KHQR confirmation at the order deadline | 2026-12-21 | Fixed | [#392](https://github.com/kimsourly1912/nuk-cafe-admin/pull/392) |
| KHQR warning after switching currency | 2026-12-21 | Fixed | [#391](https://github.com/kimsourly1912/nuk-cafe-admin/pull/391) |
| KHQR duplicate refund warning | 2026-12-21 | Fixed | [#390](https://github.com/kimsourly1912/nuk-cafe-admin/pull/390) |
| Telegram ready alerts after a missed claim and delayed send confirmation | 2026-12-21 | Fixed | [#387](https://github.com/kimsourly1912/nuk-cafe-admin/pull/387) |
| Payment retry after a recorded return | 2026-12-21 | Fixed | [#388](https://github.com/kimsourly1912/nuk-cafe-admin/pull/388) |
| Guest cancellation attribution after linking an account | 2026-12-21 | Fixed | [#388](https://github.com/kimsourly1912/nuk-cafe-admin/pull/388) |
| Overnight pickup numbers and finished-order lookup | 2026-12-18 | Fixed | [#386](https://github.com/kimsourly1912/nuk-cafe-admin/pull/386) |
| Menu quantity controls and partial additions | 2026-12-18 | Fixed | [#385](https://github.com/kimsourly1912/nuk-cafe-admin/pull/385) |
| Repeat-order preparation notes and cross-tab checkout edits | 2026-12-18 | Fixed | [#384](https://github.com/kimsourly1912/nuk-cafe-admin/pull/384) |
| Selected add-ons after menu changes | 2026-12-18 | Fixed | [#383](https://github.com/kimsourly1912/nuk-cafe-admin/pull/383) |
| Sold-out changes across the counter, menu and checkout | 2026-12-18 | Fixed | [#382](https://github.com/kimsourly1912/nuk-cafe-admin/pull/382) |
| Counter pauses and customer ordering deadlines | 2026-12-18 | Fixed | [#381](https://github.com/kimsourly1912/nuk-cafe-admin/pull/381) |
| Customer order status and history recovery | 2026-12-18 | Fixed | [#380](https://github.com/kimsourly1912/nuk-cafe-admin/pull/380) |
| Counter cancellation after a lost reply | 2026-12-14 | Fixed | [#379](https://github.com/kimsourly1912/nuk-cafe-admin/pull/379) |
| Finished today refresh across devices | 2026-12-14 | Fixed | [#378](https://github.com/kimsourly1912/nuk-cafe-admin/pull/378) |
| Original guest names on counter orders | 2026-12-14 | Fixed | [#377](https://github.com/kimsourly1912/nuk-cafe-admin/pull/377) |
| Checkout edits after a lost placement response | 2026-12-14 | Fixed | [#376](https://github.com/kimsourly1912/nuk-cafe-admin/pull/376) |
| Telegram report preview and delivery recovery | 2026-12-13 | Fixed | [#375](https://github.com/kimsourly1912/nuk-cafe-admin/pull/375) |
| Owner refund recovery and cutoff | 2026-12-13 | Fixed | [#374](https://github.com/kimsourly1912/nuk-cafe-admin/pull/374) |
