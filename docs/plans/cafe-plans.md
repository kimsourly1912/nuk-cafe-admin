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

## Steps

| Step | What | Status |
|---|---|---|
| 1 | Plans stored; the console shows and changes them. Nothing is locked | This step |
| 2 | Server checks of the limits and the paid features | Next |
| 3 | The owner's screens and prices on the home page | Later |
| 4 | Locking what is over the limits when a plan ends | Later |

Cafes that existed before step 1 have Business until 2027-12-31 with 7 extra branches, so nothing changes for them. A new cafe starts on Free.
