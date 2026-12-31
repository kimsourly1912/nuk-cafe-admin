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
| `telegramAlerts` | Turning on new order, payment or closing summary; sending a failed one again | Turning one off, chats, the safety alerts (server errors, KHQR review, Bakong token, support), "your order is ready" |
| `fullReports` | Summary and items for any day but the branch's own business today; orders older than 30 days; CSV; Send to Telegram | Today (its comparison with yesterday too), one order's detail, its refund, the Overview |
| Room under the limit | One more branch or staff member, counted inside the write together with the plan row's version | Everything already there. The console: a super admin is not limited |

- **Without a route:** running promotions stop lowering prices (the plan is read only when there are some), a due post is cancelled with the reason, and order alerts and closing summaries are not queued. An alert queued before the end still goes. After a renewal all of it works again; a summary is never sent more than 12 hours late.
- **Orders are never refused** for a plan: not the 301st, and not finishing, paying, cancelling or refunding one.
- **Every cafe route is on one reviewed list**, `server/tests/plan-routes.test.ts`: a new route fails there until someone decides its plan.
- **Renewing** suggests the same day next month, and from a month's last day the next month's last day. The day a plan began isn't stored, so one from the 29th or 30th moves to the month's end after February (up to three days more, never fewer); the super admin can change the date.

## What the screens show (step 3)

The screens explain and never decide: every refusal above stays the server's.

- **What the app knows:** the admin's session answer holds the plan that applies, its state and its features; the counter's holds the features only. No answer holds a price or the super admin's note.
- **One plan window** (`PlanWindowModal`): the three plans from the plans file, the current one marked, and one line on why it opened. A faded button or link opens it (`PlanButton`), and so does any `PLAN_REQUIRED` answer, handled once in `app/plugins/api.ts`: no toast, and a form keeps what was typed.
- **Prices are for the cafe's owner** (the permission `plan:read`). A manager, the counter and a support visit see the reason and "Ask the cafe's owner".
- **Faded, not hidden:** Promotions and Channels in the navigation, other days in reports, CSV, Send to Telegram, the paid alerts, and Add branch or Add staff member at the limit. The window leads to the saved promotions and connected channels.
- **The Plan page** (`/admin/plan`, `GET /api/c/<slug>/admin/plan`): plan, last paid day, extra days, and what is used. Read only.
- **The reminder strip** (owner, admin only): the last 7 paid days, the 7 extra days, after the end until a renewal, and on Free from 240 paid orders in the month. It always says that orders never stop.
- **The home page** shows the same three plans to everyone.
- **Contact:** `NUXT_PUBLIC_CONTACT_TELEGRAM` is the platform's Telegram username. Empty until the owner decides it: every contact button stays hidden.

## Steps

| Step | What | Status |
|---|---|---|
| 1 | Plans stored; the console shows and changes them. Nothing is locked | Built |
| 2 | Server checks of the limits and the paid features (above). Released together with step 3 | Built |
| 3 | The owner's screens and prices on the home page (below) | Built |
| 4 | Locking what is over the limits when a plan ends | Next |

Cafes that existed before step 1 have Business until 2027-12-31 with 7 extra branches, so nothing changes for them. A new cafe starts on Free.
