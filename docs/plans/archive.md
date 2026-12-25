# Moving old history out of D1

Status: **Active, not built** (prepared 2026-12-25, D322). A plan and the owner's choices, no code. The move should run before the database holds 6 GB, when System health and the watchdog start to warn.

## Why

D1 stops taking writes at 10 GB and that limit can't be raised. The [load test](../reviews/load-test-2026-12-25.md) measured 5.6 GB for 1,000,000 orders. With sent outbox messages deleted after 30 days (D322), an order leaves about 5 KB:

| Rows | KB an order | Who reads them later |
|---|---|---|
| Audit entries | 1.4 | The console's Activity, and the app itself for a few actions (below) |
| Order events | 1.0 | One order's steps in reports |
| Lines | 1.0 | Your orders, reports, best sellers, promotion results |
| Order | 0.9 | Everything about orders (with the indexes of D322) |
| Payment and QR | 0.6 | Reports, refunds |

At 5,000 users a day (4,250 orders) 6 GB comes after about 9 months, at 15,000 after about 3.

## What must stay true

- **Orders and payments are kept 5 years** (D229). They move; nothing is deleted before its copy is checked. "Never delete orders or ledgers" ([AGENTS.md](../../AGENTS.md)) needs the owner's written exception for rows already copied.
- **A cafe still sees, without asking anyone:** reports, order history, one order's detail and CSV for any day of the 5 years, with the same totals; a refund within 30 days of the payment.
- **A customer still sees** their past orders, and an old order's page still opens.
- **What asks "was it ever sold?" stays right:** permanent delete of an item, category or table (D200), and promotion results.
- **Audit entries the app decides by never move:** accounts made for a cafe, confirmed emails, a guest's orders joined to an account, retry keys (`platform.audit.repository.ts`), and the platform team's own actions.
- **Erasing an account** (D237) also reaches the archive. The nightly backup and the restore drill cover it too.
- One cafe never reads another's archive (two-cafe tests).

## Recommendation

1. **First, audit entries older than 3 months go to R2**, one compressed file per cafe and month. No cafe screen shows them, so nothing changes for anyone, and it frees about a quarter of the space.
2. **Then, orders older than 6 months go to a second D1 database, "history"**, with the same tables and read only for the app. Reports and Your orders read the database that holds the days asked for, and add the two up when a period crosses the line. When it is nearly full, a second one follows.

Why not R2 for orders: a report over old days would have to read whole files, and every screen that must keep working would need a second way to count. Why not one database per cafe: it solves more, but changes every query, sign-in and backup; it is the design to weigh before 50,000 users a day, not this one.

With both, the main database stays near 3.5 GB at 5,000 users a day. At 15,000 it can hold only about 2 months of orders, 4 GB: a sign to weigh one database per cafe.

**How a month moves:** copy it in small batches by the hourly job → compare the number of rows and the money totals per cafe and day → mark the month as moved, so reads go to the copy → keep both for 30 days → delete from the main database in small batches. Each step can stop and go on, and before the last one going back means changing the mark only.

**Before building, check on Cloudflare:** that D1's reported size, and the 10 GB limit with it, goes down after a large delete. On local D1 it does (5.77 GB → 5.63 GB after the hourly job deleted sent messages).

## Choices for the owner

| # | Question | Suggested |
|---|---|---|
| 1 | How long do orders stay in the main database? A year doesn't fit under 6 GB at 5,000 users a day | 6 months |
| 2 | May moved orders be deleted from the main database after the check and 30 days? | Yes; the 5 years count for the copy |
| 3 | Do customers see orders older than 6 months in Your orders? | Yes, on a "Show older orders" button |
| 4 | How long are audit entries kept in all? | 5 years, like orders; the accountant's answer (D229) wins |
| 5 | Who may read archived audit entries? | The platform team, on request, not on a screen |

Cost: R2 and a second D1 use the current plan; storage is under $1 a GB a month. No new service.

## Steps, one pull request each

1. The size check above, on a temporary database with sample data (the owner approves creating it).
2. Audit entries to R2.
3. The history database and the copy with its comparison; nothing deleted, nothing read from it.
4. Reports, order history and Your orders read both; the same answers as before on the same data.
5. Deleting what moved, after the owner has seen step 4 on staging.

Start when System health shows 3 GB: at 5,000 users a day about 4 months are then left until 6 GB. If the 6 GB warning comes first, about 3 months are left until 8 GB, and 6 until D1 stops taking orders.
