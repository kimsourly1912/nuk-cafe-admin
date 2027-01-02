# Cafe plans (T3)

What a cafe pays for, decided by the owner ([D328](../decisions.md#d328-cafe-plans-free-regular-and-business-set-by-a-super-admin-2026-12-30), answers QT2). The plans, prices and limits are in one file, `shared/contracts/plans.ts`; each cafe's own plan is a row in `tenant_plans`.

| | Free | Regular | Business |
|---|---|---|---|
| Price a month | $0 | $2.99 | $4.99, and $1.99 for each extra branch |
| Branches | 1 | 1 | 3, up to 7 extra (10 in all) |
| Staff per branch | 2 | 10 | 10 |
| Paid orders a month | 300 | No limit | No limit |
| Promotions, Telegram alerts, full reports | | ✔ | ✔ |

- **Staff limit:** staff per branch × the branches the plan allows. One owner isn't counted; a second one is.
- **Orders:** paid orders of the calendar month in Phnom Penh. Refunded ones count, unpaid ones don't.
- **Paid until** is the last paid day in Phnom Penh, all of it. Seven extra days with the same plan follow, then Free's rules. This is worked out when asked, from the server's clock: no job changes a plan.
- **Payment** is by hand (KHQR to the platform); a super admin then changes the plan, with a note. No billing library.
- No server rule reads a price.

## What the server refuses (step 2)

A person needs two yeses: the role, asked first, and the cafe's plan, read from the database for the cafe the access check found. The refusal is 403 `PLAN_REQUIRED`, with `plan` in the body: `{ feature }` or `{ limit, max }`.

| Without | Refused | Stays on every plan |
|---|---|---|
| `promotions` | Create, change, publish and results; posting, posting again; connecting a channel; uploading a poster | Reading saved promotions, ending or deleting one, cancelling a post, disconnecting a channel |
| `stampCard` (D346) | Saving the card. Customers see no card, get no stamps and use no free drink; an order already placed keeps both | Reading the page; cards and free drinks are kept |
| `telegramAlerts` | Turning on new order, payment or closing summary; sending a failed one again | Turning one off, chats, the safety alerts (server errors, KHQR review, Bakong token, support), "your order is ready" |
| `fullReports` | Summary and items for any day but the branch's own business today; orders older than 30 days; CSV; Send to Telegram | Today (its comparison with yesterday too), one order's detail, its refund, the Overview |
| Room under the limit | One more branch or staff member, counted inside the write together with the plan row's version | What is within the limit; the rest is [locked](#what-is-locked-step-4). The console: a super admin is not limited |

- **Without a route:** running promotions stop lowering prices (the plan is read only when there are some), a due post is cancelled with the reason, and order alerts and closing summaries are not queued. An alert queued before the end still goes. After a renewal all of it works again; a summary is never sent more than 12 hours late.
- **Orders are never refused** at an open branch: not the 301st. Finishing, paying, cancelling and refunding one is never refused anywhere.
- **Every cafe route is on one reviewed list**, `server/tests/plan-routes.test.ts`: a new route fails there until someone decides its plan.
- **Renewing** suggests the same day next month, and from a month's last day the next month's last day. The day a plan began isn't stored, so one from the 29th or 30th moves to the month's end after February (up to three days more, never fewer); the super admin can change the date.

## What the screens show (step 3)

The screens explain and never decide: every refusal above stays the server's.

- **What the app knows:** the admin's session answer holds the plan that applies, its state and its features; the counter's holds the features only. No answer holds a price or the super admin's note.
- **One plan window** (`PlanWindowModal`): the three plans from the plans file, the current one marked, and one line on why it opened. A faded button or link opens it (`PlanButton`), and so does any `PLAN_REQUIRED` answer, handled once in `app/plugins/api.ts`: no toast, and a form keeps what was typed.
- **Prices are for the cafe's owner** (the permission `plan:read`). A manager, the counter and a support visit see the reason and "Ask the cafe's owner".
- **Faded, not hidden:** Promotions, Stamp card and Channels in the navigation, other days in reports, CSV, Send to Telegram, the paid alerts, and Add branch or Add staff member at the limit. The window leads to the saved promotions and connected channels.
- **The Plan page** (`/admin/plan`, `GET /api/c/<slug>/admin/plan`): plan, last paid day, extra days, and what is used. Read only.
- **The reminder strip** (owner, admin only): the last 7 paid days, the 7 extra days, after the end until a renewal, and on Free from 240 paid orders in the month. It says that orders never stop, or, while something is locked, how much is and that orders never stop at an open branch.
- **The home page** shows the same three plans to everyone.
- **Contact:** `NUXT_PUBLIC_CONTACT_TELEGRAM` is the platform's Telegram username, set for staging and production since 2027-01-01. Where it is empty (a local server), every contact button stays hidden.

## What is locked (step 4)

What a cafe has over the limits of the plan that applies now stops working until a renewal, a bigger plan or more room. **Nothing is stored:** it follows from the plan, its limits and the order things were added (`lockedBy` in `plans.rules.ts`), so a renewal opens everything at the next request. The 7 extra days lock nothing.

- **Branches:** the active ones added first stay (`created_at`, then id).
- **Staff:** owners always keep access. After them, the people added first stay (the date of their `member` row, then their id), counted as the limit counts: one owner isn't counted, a second one is, one person at several branches counts once. Changing someone's role or branches keeps their date; removing and adding them again puts them last. Rows changed before step 4 carry the date of that last change.

| | A locked branch | A locked person |
|---|---|---|
| Customers | The menu opens (a table's code too) and says so. The quote answers `orderable: false` with `BRANCH_LOCKED`; placing is 409 `BRANCH_LOCKED`. Without a choice they get an open branch; an open checkout never moves by itself | Ordering as a customer is untouched |
| Counter | Only what a paused cafe's counter does: the counter part of `shared/contracts/paused-cafe.ts`. The rest is 403 `BRANCH_LOCKED` | 403 `STAFF_LOCKED` at every branch of this cafe. They stay signed in and read "Ask the cafe's owner". Another cafe is untouched |
| Admin | Settings, tables and layout can be read, not changed. Reports and refunds go on as the plan allows | The owner can change or disable them; the next person then opens |

- **Where it is asked:** in the access check after the role (`authorizeBranch`), `unlockedBranch()` on the admin's branch routes, the checkout and the default branch. An order is placed in one write with the plan row's version, so a plan made smaller in the same moment is seen, also when it only decided a promotion's price (D333); after an unrelated change it is tried again, not refused.
- **Reads:** none extra for the first branch and the first two people in the cafe, whom even Free never locks; else one read of the plan. The public menu page may be 60 seconds old; the order's own check never is.
- **Every cafe route is decided** for a locked branch and a locked person in `server/tests/plan-lock-routes.test.ts`: a new route fails there until someone decides.
- **The screens:** the Plan page and the strip say what is locked; Branches and Staff mark it and say why; the console names what a plan would lock before saving it (`GET /api/platform/tenants/{id}/plan/preview`). While that answer failed, a smaller plan can't be saved: **Try again** (D333).

## Steps

| Step | What | Status |
|---|---|---|
| 1 | Plans stored; the console shows and changes them. Nothing is locked | Built |
| 2 | Server checks of the limits and the paid features (above). Released together with step 3 | Built |
| 3 | The owner's screens and prices on the home page (below) | Built |
| 4 | Locking what is over the limits when a plan ends or gets smaller (above) | Built |

Cafes that existed before step 1 have Business until 2027-12-31 with 7 extra branches, so nothing changes for them. A new cafe starts on Free.
