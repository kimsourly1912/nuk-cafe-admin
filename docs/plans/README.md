# Plans index

Status of every plan, checked against GitHub and the code on 2026-12-05 (D296). Read the plan only when its status says it is relevant to the task. A plan's own status line can be older than this table; when you finish or start a step, update both.

- **Active**: has steps still to build, or owner checks before the next step.
- **Built**: done; still describes how the feature behaves, so read it when changing that feature. The [reference](../reference/README.md) and [server](../server/README.md) pages win when they disagree.
- **Later**: deliberately not scheduled; the plan says when it becomes worth doing.
- **Historical**: an implementation record or a plan written for a replaced design. Do not follow its contracts or open items.

| Plan | Status | What is left |
|---|---|---|
| [account-security](account-security.md) | Active | Two-step required for owners after a grace period (Q1's second half) |
| [api-contract](api-contract.md) | Active | A6, outside access, waits for the owner's answers |
| [archive](archive.md) | Active | A plan only: moving old orders and audit out of D1 before 6 GB; five choices for the owner |
| [explore](explore.md) ([brief](explore/brief.md)) | Active | E6 after the owner's Android benchmark and review; shipping waits for the Riverside pilot |
| [shop-designer](shop-designer.md) | Active | Off in production (D324). 3c, the Riverside pilot, waits for it to be on again; then 4a's finish |
| [shop-designer-scenes](shop-designer-scenes.md) | Active | 4a's finish (flag removed, storefront sign), 4b–4d |
| [studio-builder](studio-builder.md) | Active | The per-floor 3D rebuild, after measuring on a real device |
| [khqr-recovery](khqr-recovery.md) | Done | Built (D266); **Check again** and the review alert (D298) |
| [google-auth](google-auth.md) | Active | Built; a real (not mocked) Google sign-in on staging is still unverified |
| [ai-assistant](ai-assistant.md) | Active | Off in production (D324). 9.0 and 9.1 built; 9.2 (menu drafts) and 9.3 (wording) never built: ask the owner first |
| [menu-studio](menu-studio.md) | Active | Step 1 built, off in production (D346); next: an iPhone and a printer, then step 2, own pictures |
| [marketing](marketing.md) | Active | M1 and M2a merged (PRs #110, #111); M2b Facebook blocked on QM1 |
| [multi-tenant](multi-tenant.md) | Active | T0–T2 built; T3's plans: [cafe-plans](cafe-plans.md); self sign-up later |
| [cafe-plans](cafe-plans.md) | Active | All four steps built (D328): plans stored, checked by the server, explained on the owner's screens and the home page, and what is over the limits locked. To be released together; the contact username is still to be set |
| [cloudflare-improvements](cloudflare-improvements.md) | Active | The owner's security checklist (D244) |
| [tester-docs](tester-docs.md) | Frozen (D320) | None; the pages stay as they are |
| [app-docs](app-docs.md) | Frozen (D320) | The whole app at `/docs`: 44 screen pages, behaviours, how it's built, demo script (D300); section tabs layout (D301); flow docs standard, Table QR as its example (D302); zoomable diagrams, coloured code, steps and terms in place (D303); a flow map on each flow page (D304) |
| [release-check](release-check.md) | Built | Release scenarios and tests, including counter deadlines and concurrent actions |
| [system-blueprint](system-blueprint.md) | Built | The product's actors, journeys and rules (what, not how) |
| [account-erasure](account-erasure.md) | Built | D237 |
| [admin-refund](admin-refund.md) | Built | D233, D234; refund reply recovery and the live cutoff (PR #374) |
| [auth-page-state-consistency](auth-page-state-consistency.md) | Built | D258 (PR #249) |
| [branch-settings](branch-settings.md) | Built | Step 5.1, D91 |
| [cafe-requests](cafe-requests.md) | Built | D288 (PR #323); owner check on staging |
| [installable-app](installable-app.md) | Built | Step 1 (D202); the iOS check is the owner's; a service worker is not planned |
| [khqr](khqr.md) | Built | Step 10.15, D130–D132 |
| [manager-tools](manager-tools.md) | Built | D198 |
| [order-tracking](order-tracking.md) | Built | Step 6.5b, D114; pushes are [live-updates](live-updates.md) |
| [pause-orders](pause-orders.md) | Built | D199 |
| [platform-console](platform-console.md) | Built | P1–P5 merged (PRs #140–#145) |
| [platform-root](platform-root.md) | Built | D221 |
| [reports](reports.md) | Built | Step 8.1, D110–D113, D287; the reviewed Telegram preview (PR #375) |
| [request-reduction](request-reduction.md) | Built | Steps 1–7 merged; the service worker section is not scheduled |
| [workspace-access](workspace-access.md) | Built | D239–D241 |
| [live-updates](live-updates.md) | Later | Pushes when the counter's delay is a real complaint ([when](live-updates.md#when-to-do-it)) |
| [ai-later](ai-later.md) | Later | Options only; nothing decided |
| [admin-counter-query-performance](admin-counter-query-performance.md) | Historical | D170 implementation record |
| [architecture-reliability](architecture-reliability.md) | Historical | D168 implementation record |
| [server-performance-security](server-performance-security.md) | Historical | D169 implementation record |
| [menu-screens-move](menu-screens-move.md) | Historical | Step 3.8b part 3; the legacy menu is gone |
| [availability-rules](availability-rules.md) | Historical | Step 3.8b part 1 |
| [option-sets](option-sets.md) | Historical | Step 3.8b part 2a |
| [modifier-groups](modifier-groups.md) | Historical | Step 3.8b part 2b |
| [list-ui-refresh](list-ui-refresh.md) | Historical | 2026-09-26; the rules now live in the [UI reference](../reference/ui.md) and [page patterns](../reference/page-patterns.md) |
| [ui-standardization](ui-standardization.md) | Historical | Rollout done (steps 1–6); the rules live in the reference pages |

A new plan gets a row here when it is written.
