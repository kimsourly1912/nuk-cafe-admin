# Security architecture: defence in depth

> **A proposal (2026-12-25), nothing here is built by this document.** The target design for the free public launch: layers, daily budgets, costs, checks and order of work. The rules in force stay in [security](server/security.md), [operations](server/operations.md) and the code; they win when they disagree with this page.
>
> This repository is public. Planned work is described as a target only. Report a weakness to the owner in private, never here ([AGENTS.md](../AGENTS.md)).

**In this file**

- [The idea in one page](#the-idea-in-one-page)
- [Daily budgets: the main addition](#daily-budgets-the-main-addition)
- [The eleven layers](#the-eleven-layers)
- [Order of work](#order-of-work)
- [What we should not build](#what-we-should-not-build)
- [The owner's choices](#the-owners-choices)
- [References](#references)

**Labels.** *Verified*: read in the code or measured locally on 2026-12-25. *Official*: from the vendor's or standard's own page. *Assumption*: an estimate to check later. *Recommendation*: a design choice in this proposal. Prices are US dollars, read on 2026-12-25.

## The idea in one page

No single check stops every abuse, so each layer limits what the one before it let through:

```text
Cloudflare edge      floods, known attacks, one address sending too much
   ↓
Request checks       size, shape, origin, burst limit
   ↓
Session              who is it?
   ↓
Permission + cafe    may this person do this, in this cafe?
   ↓
Daily budget         has this account or cafe already used a fair day's share?
   ↓
Business rules       is this order, price, payment or status change valid now?
   ↓
Database             constraints, one atomic batch, audit
   ↓
Watching             alerts, the bill, backups, a person who acts
```

Three rules decide most details:

1. **A short limit controls speed; a daily budget controls the total.** A script can stay polite every minute and still use a lot in a month. Both are needed.
2. **A budget protects money and speed. It is not a permission.** If counting fails, the request goes on. Access, payments and data stay protected by their own checks, which refuse when unsure.
3. **The counter never stops because of a budget.** Payments, order status, sold out and pause/resume are outside every daily block.

## Daily budgets: the main addition

### What normal use looks like

Set limits from real work, not from what looks like a round number.

| Who | A normal busy day | How we know |
|---|---|---|
| A counter tablet open 24 hours | About 23,000 requests: the queue every 10 s (8,640), sold out every 15 s (5,760), and three 30 s refreshes (8,640). About 16 a minute | Verified: refresh times in the code |
| That tablet's cost | About 15 million rows read a day once history has the right indexes. About **$1.50 a month**, before any included allowance | Rows from the [load test](reviews/load-test-2026-12-25.md) (#442); 25 ms CPU and 2 KB of logs a request are its assumptions |
| A customer | 1–3 orders, up to 300 requests, most while following an order | Assumption, from the 10 s order refresh |
| Someone ordering for an office | Up to 10 orders | Assumption |
| A cafe on its setup day | 300 items with photos, each saved a few times: about 1,000 saves and 600 uploads | The 300-item cap is verified; the retries are an assumption |
| An owner reading reports | 20–50 reports or exports | Assumption |
| 50 customers on one Wi-Fi address | One address, 50 accounts | Why signed-in limits are counted by account, not address |
| The platform at 5,000 users a day | About 700,000 requests, 0.6 million rows written and 25 MB of new data a day | Calculated from #442 |

### Where to count

| Option | Exact? | Extra cost at 21 million requests a month | Verdict |
|---|---|---|---|
| **Workers rate-limit binding** | Approximate, per Cloudflare location, only 10 or 60 s windows ([official](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)) | No separate price listed; no database call | **Use for bursts**, with the account or cafe id as the key, as Cloudflare recommends |
| **D1 counters, for actions that write or are heavy** | Yes: the counter is in the same atomic batch as the save | One row written per action. About $0 inside the 50 million included, $1 per extra million | **Use for daily budgets** |
| **D1 counters, for every request** | Yes | 21 million writes, up to $21, and one more trip each to a database that runs one query at a time | No. [D121](decisions.md) rejected this for the same reason |
| **D1 counters, 1 request in 20 counted as 20** | Good enough: about ±6% at 5,000 requests, ±3% at 20,000 (one standard deviation) | About 1 million writes, $0–1 | **Use for the daily total of ordinary requests** |
| **Durable Objects**, one per account or cafe | Yes, and fast | About $3 for requests; time and rows probably inside the allowance ([official prices](https://developers.cloudflare.com/durable-objects/platform/pricing/)) | Later. Cheap, but a new kind of storage to run, test and back up. See the sign in [Order of work](#order-of-work) |
| **KV** | No: one write a second per key, and other places can see old values for 60 s or more ([limits](https://developers.cloudflare.com/kv/platform/limits/)) | 21 million writes ≈ $100 | No |
| **Analytics Engine** | No: samples at high volume ([official](https://developers.cloudflare.com/analytics/analytics-engine/sampling/)) | About $3 at list price; not billed yet | Not for blocking. Possible later for charts |
| **Edge rate rule (WAF)** | Per address and location. Free plan: 1 rule, 10 s window, 10 s block, matches on path only ([official](https://developers.cloudflare.com/waf/rate-limiting-rules/)) | $0 | **Use for floods only**: it cannot know the account |

**Recommendation: the burst binding plus one small D1 table.** No new product and no new dependency.

```text
usage_daily (scope, scope_id, day, kind) → count        primary key on all four, no other index
scope  account | cafe
day    the platform's day, midnight in Cambodia
kind   requests | orders | order_cancels | saves | heavy_reads | uploads | upload_bytes | messages
```

How a request uses it:

1. The burst binding checks the account's speed. No database call.
2. The query that already loads the session and cafe access also reads the **usage level** saved on the account and the cafe. No extra trip.
3. A save, order, upload, report or message adds 1 in its own batch, with a guard for the daily limit, so two requests at once cannot both take the last place.
4. One ordinary request in 20 adds 20 after the answer is sent.
5. When a count passes a level, the same write saves the new level and queues one alert.
6. A daily job deletes counts older than 35 days.

Retries with the same `Idempotency-Key` count once.

### What happens at each level

| Level | The person | The system |
|---|---|---|
| **Normal** | Nothing | Counts |
| **Notice** | The cafe's admin sees "You've used 70% of today's exports". A customer sees nothing | One row for the platform team's list |
| **Slow** | "You're going fast. Try again in a minute." Only for work that can wait | A lower burst limit. We don't hold requests open: waiting requests still use resources |
| **Block** | "Today's limit is reached. It resets at midnight." With a way to contact us | 429 `RATE_LIMITED` with the reset time, for that kind of action only |
| **Tell the platform team** | Nothing | At Slow: one Telegram message to Angder Ops per account or cafe per day, with the kind and the count |
| **Suspend** | The existing suspension or ban screen | **Always a person's decision**, never automatic |

### Starting numbers

*Recommendation.* Each number is at least twice the normal busy day above. Run them for two weeks in **count only** mode, then adjust before blocking starts.

| Budget, per day | Normal | Notice | Slow | Block | Never blocked |
|---|---|---|---|---|---|
| Requests, one customer account | 300 | 2,000 | 5,000 | 20,000 | Following an order in progress |
| Requests, one staff account | 23,000 a tablet | 60,000 | 100,000, not at the counter | 200,000, not at the counter | Everything under `/counter` |
| Orders placed, one customer account in one cafe | 1–3 | 10 | – | 20 | Orders the counter handles |
| Orders the customer cancels | 0–1 | 3 | – | 5; the order can still be cancelled at the counter | – |
| Saves in admin, one cafe | 200; setup day 1,000 | 2,000 | 3,000 | 6,000 | Counter actions, pause/resume |
| Reports and exports, one cafe | 50 | 100 | 200 | 400 | Closing-time figures at the counter |
| Uploaded files, one cafe | Setup day 600 | 800 | 1,200 | 2,000 or 4 GB | Pictures already in use |
| Stored pictures, one cafe | 0.6 GB | 2 GB | – | 5 GB: remove one to add one | Pictures already in use |
| Test and hand-sent Telegram messages, one cafe | 2 | 10 | – | 20 | Order alerts |
| Account emails to one address | 1–2 | – | – | 5 | – |

Burst limits, per account per minute: **300** for ordinary requests and **30** for reports and exports. A tablet uses 16. Counter saves are not counted in the burst limit.

**A cafe's order total never blocks customers.** A very busy cafe looks like an attack in the numbers, so an unusual total only alerts the platform team.

### The most this allows

*Calculated*, ignoring included allowances. One request costs about $1.50 per million: $0.30 for the request, $0.50 for 25 ms of CPU, $0.70 for 2 KB of logs.

| At the block level every day | Per day | 30 days |
|---|---|---|
| One customer account: 20,000 requests, each as heavy as the menu (2,700 rows) | $0.03 + $0.05 = $0.08 | **about $2.50** |
| One cafe: 6,000 saves (30 rows each), 400 reports (140,000 rows each once #442's report fix is in), 2,000 uploads | $0.18 + $0.06 + $0.04 = $0.28 | **about $9**, with at most about 8 MB of new data a day |

A daily total turns the question "how long does it run?" into "how many accounts are there?", which the next part answers.

### One person with many accounts or cafes, and many addresses

| Case | Answer |
|---|---|
| Many cafes, one owner | Cafes are opened only after the platform team approves a request: **keep this at launch**. Also show an owner's cafes together in the usage list. Don't add the budgets of a real chain together |
| Many customer accounts | Sign-up keeps its browser check and address limit. A budget protects the **target** too: unpaid orders waiting at one branch, messages to one person |
| Many guests | A guest gets the same order budget. When many unpaid guest orders wait at one branch (start at 30), new guests see a browser check, then "sign in or order at the counter". Signed-in customers and the counter go on |
| Many addresses | The account, the cafe, the branch and the platform total don't care about addresses. For limits that use an address, an IPv4 address or an IPv6 /64 network is one client |
| Many people, one address | Signed-in limits use the account. Address limits stay generous |
| Everything at once | Platform alerts, then the [emergency switches](#9-behaviour-and-abuse-detection) |

### Ready for plans later, without billing

Keep the numbers in one typed table in code, under one name (`free`). A cafe can have an override with a reason, an end date and an audit row, set by a super admin. A later paid plan is another column in that table. Nothing else about plans is designed here.

## The eleven layers

Each layer lists what works today with its source, the target, the tradeoff, and the check that proves it. Sizes and costs are in [Order of work](#order-of-work).

### 1. Infrastructure and Cloudflare

- **Works today:** Cloudflare's network-level protection; HTTPS and DNSSEC; security headers; body-size limits applied before the app reads a request; separate resources for staging and production ([operations](server/operations.md), [Cloudflare plan](plans/cloudflare-improvements.md)).
- **Target:** the owner checklist (D244), with staging behind Access, done and dated; one edge rate rule on `/api/` paths, as a flood stop well above a busy cafe's Wi-Fi; explicit CPU and subrequest limits for the Worker, which Cloudflare suggests against surprise bills ([limits](https://developers.cloudflare.com/workers/wrangler/configuration/#limits)); a written list of what a public page's cached copy may vary on.
- **Tradeoff:** the Free edge rule sees only the address and blocks for 10 s. It cuts floods and nothing more. Bot Fight Mode stays off (D214).
- **Check:** read the settings back and write the date beside each box. Try CPU limits on staging with the slowest real work (sign-in, photo upload, a long report) before production.

### 2. Request validation and API security

- **Works today:** every input has a schema; origin checks on writes; one error shape; body limits; an allowlist of sign-in endpoints; per-address limits on public and costly routes ([request protection](server/security.md#request-protection)).
- **Target:** every signed-in API route belongs to one named cost group (ordinary, heavy read, save, order, upload, message), and that group decides its burst limit and budget. A new route without a group fails a test.
- **Tradeoff:** one more line per route. In return nobody has to remember to add a limit.
- **Check:** a test lists every route in the contract and fails on one without a group. Remove one group and see it fail.

### 3. Authentication and sessions

- **Works today:** Better Auth with hashed passwords, a leaked-password check, database-stored limits, a browser check on the account forms, two-step sign-in for the platform team, password confirmation for dangerous changes, sessions ended on ban or password change ([security](server/security.md#sessions)).
- **Target:** finish [account security](plans/account-security.md): two-step sign-in for owners after a grace period. NIST asks for at most 100 failed tries in a row on one sign-in method ([SP 800-63B-4](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63B-4.pdf)); count by account as well as by address. The numbers for sign-in limits belong to [security](server/security.md#request-protection), not to this page.
- **Tradeoff:** locking an account after failed tries lets a stranger lock a real owner out. Slow down and ask for a browser check instead, and keep email recovery open.
- **Check:** a test with failed tries for one account from many addresses, then a correct sign-in by the owner.

### 4. Authorization and tenant isolation

- **Works today:** the server checks every permission; every query names the cafe; database links stay inside a cafe; other people's records answer 404; platform staff don't see cafe data without a support visit the cafe allows; two-cafe tests ([security](server/security.md#roles-and-permissions)). Object-level access is OWASP's first API risk ([API1](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/)).
- **Target:** keep it. Budgets add a new kind of data, so `usage_daily` follows the same rules: a cafe sees only its own use.
- **Tradeoff:** none new.
- **Check:** the two-cafe test for the usage page and its API.

### 5. Resource quotas and sustained use

[Daily budgets](#daily-budgets-the-main-addition) above. OWASP lists limits on size, count, frequency and spending as the answer to unlimited resource use ([API4](https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/)).

- **Check:** (1) two requests at once for the last place: one wins. (2) Remove the guard and see the test fail. (3) A cafe over every budget still takes an order, a payment and marks it ready. (4) 24 simulated hours of a tablet reach no level. (5) 50 accounts on one address during a rush: none refused. (6) The count returns to zero at midnight in Cambodia.

### 6. Business rules and concurrency

- **Works today:** versions on every edit (409 when stale); one atomic batch with its guards and audit; idempotency keys for orders, payments, points and vouchers; prices calculated on the server; at most 2 unpaid orders per customer; unpaid orders expire; orders and ledgers are never deleted ([writing data](server/architecture.md#writing-data)). The load test found no lost or doubled order.
- **Target:** order and cancel budgets per customer, and a ceiling for unpaid guest orders waiting at one branch. This is OWASP's [API6](https://owasp.org/API-Security/editions/2023/en/0xa6-unrestricted-access-to-sensitive-business-flows/): a flow that is correct once can hurt when repeated by a script.
- **Tradeoff:** a real group of guests could reach the branch ceiling, so the first answer is a browser check, not a refusal.
- **Check:** the ceiling reached by guests; a signed-in customer and the counter still work; an expired or paid order frees its place.

### 7. Database and data

- **Works today:** constraints, foreign keys and unique indexes; sealed payment tokens; only hashes of QR codes; redacted logs; account deletion ([data model](server/data-model.md)).
- **Target:** one D1 database holds at most 10 GB, a limit Cloudflare says can't be raised ([limits](https://developers.cloudflare.com/d1/platform/limits/)). Alert at 6 and 8 GB and on unusual daily growth; decide where old orders and audit rows go before 6 GB. Every list has a page size; every report has a longest period and reads only that period. The query and index work is in #442.
- **Tradeoff:** moving old records out makes old reports slower or separate. Financial records stay readable for the 5 years of D229.
- **Check:** rows read per request in a test with a year of sample orders; a fake size reading that triggers each alert once.

### 8. External services and background jobs

- **Works today:** messages are saved with the change and delivered after it (outbox); retries with growing waits; a secret on Telegram's webhook; time limits on outside calls; bounded jobs ([delivery ownership](reference/server-reliability.md#delivery-ownership)).
- **Target:** **fair delivery**: each run takes a few messages per cafe in turn, and account emails have their own share. Budgets for test messages and for emails to one address. Upload clean-up sized to the daily upload budget.
- **Facts to respect:** Telegram advises at most one message a second in one chat, 20 a minute in one group and about 30 a second for a bot ([FAQ](https://core.telegram.org/bots/faq)). Cloudflare Email Sending includes 3,000 a month, then $0.35 per 1,000, with a daily quota shared by the whole account ([limits](https://developers.cloudflare.com/email-service/platform/limits/)). OWASP advises a spending limit, or a billing alert, for every outside service.
- **Tradeoff:** fair order means a cafe with 100 waiting messages waits a little longer.
- **Check:** 200 messages for cafe A and 1 for cafe B: B's leaves in the first run. An outside service that never answers doesn't stop the other jobs.

### 9. Behaviour and abuse detection

- **Works today:** audit rows for changes, structured logs with the account id, the platform console's activity page, suspension and bans, health alerts ([alerts](server/operations.md#alerts-d223-d224)).
- **Target:**
  - A **Usage** list in the platform console: the top accounts and cafes today and over 7 days, with today against their own usual day.
  - Simple signs, not scores: 20 or more active hours in a day by a customer account; many orders and no payment; many new accounts from one network; a cafe with saves and no orders for a week.
  - **Emergency switches** for the platform team, each with an audit row and an automatic end time: pause new sign-ups, pause exports, pause uploads, ask guests for a browser check. None touches the counter.
- **Tradeoff:** signs are hints. A 24-hour cafe is a real customer, so a sign opens a review and never blocks.
- **Privacy:** counts, not content. Kept 35 days. No device fingerprinting.
- **Check:** the day of a 24-hour cafe and the day of a script, both from sample data: only the script appears. Turn each switch on and place an order at the counter.

### 10. Cost control

- **Works today:** Workers Paid with its included allowances; clean-up jobs; image caching.
- **Target, three alarms from fast to slow:**

| Alarm | How fast | Set at |
|---|---|---|
| Our own hourly check of the day's counts and the database size | Within an hour | 3 times a normal day: 2 million requests, 2 million rows written, 75 MB of growth |
| Cloudflare spending alerts for Workers, at 80% and 100% of an amount ([official](https://developers.cloudflare.com/billing/manage/spend-management/)) | Soon after usage is reported | $20 and $40 |
| Cloudflare budget alert for the whole bill ([official](https://developers.cloudflare.com/billing/manage/budget-alerts/)) | The next day | $30 and $60 |

- **Tradeoff:** Cloudflare can also **stop** Workers at an amount. That stops every Worker in the account, scheduled jobs included, and visitors get error 1103. It covers Workers requests and CPU, and Durable Objects, but not D1, R2 or email. So it can close every cafe without limiting the whole bill. Use alerts first; the stop is [a choice for the owner](#the-owners-choices).
- **Check:** lower each alert to an amount already passed, receive it, then set it back. Compare our own counts with Cloudflare's usage page once a month.

### 11. Development, deployment, monitoring and recovery

- **Works today:** pinned CI actions with read-only access, dependency audit, a waiting time for new packages, checks before merge, a manual gate for production, watchdog, log redaction ([deploys](server/operations.md#deploys)). This follows NIST's secure development practices ([SP 800-218](https://csrc.nist.gov/pubs/sp/800/218/final)).
- **Target:**
  - Backups streamed to storage, so their size isn't tied to a Worker's memory, with an alert on size and age; the [restore drill](server/backup-restore-drill.md) done with a real copy; later, backups in a separate account.
  - Secret scanning with push protection and dependency alerts, free for public repositories on GitHub ([official](https://docs.github.com/en/code-security/getting-started/github-security-features)). Read the settings back and date them.
  - A one-page abuse runbook: see it, limit it, tell the people affected, repair, write down what changed ([SP 800-61r3](https://csrc.nist.gov/news/2025/nist-revises-sp-800-61)).
- **Tradeoff:** a drill takes half a day, twice a year. An untested backup is only a hope.
- **Check:** restore a real copy into a new test database, count rows, sign in and open an order. Practise the runbook once on staging.

## Order of work

Size: S is up to a day, M is 2–4 days, L is a week or more, for one developer. *Assumption.* Costs are extra per month.

### Before the first real cafe

| # | Work | Layer | Size | Cost | Done when |
|---|---|---|---|---|---|
| A1 | The query, index and report work listed in the [load test](reviews/load-test-2026-12-25.md) (tracked there) | 7 | M | Lowers the bill | Its own measurements |
| A2 | Cost groups for every signed-in route, with burst limits by account | 2, 5 | M | $0 | The contract test; the tablet and shared Wi-Fi tests. **Built** (D325) |
| A3 | Order and cancel budgets per customer: the first two kinds in `usage_daily` | 5, 6 | M | $0 | Two at once for the last place; counter exempt. **Built** (D325) |
| A4 | Streamed backups and one real restore | 11 | M | Under $1 | A restored copy opens |
| A5 | Database size alerts, spending and budget alerts | 7, 10 | S | $0 | Each alert received once |
| A6 | CPU and subrequest limits | 1 | S | $0 | The slowest real work passes on staging. CPU limit **built** (D329), to be tried on staging; no subrequest limit: the largest legitimate job isn't known yet |
| A7 | The owner checklist (D244) and GitHub's security settings | 1, 11 | S, owner | $0 | Dated boxes |

### Before opening to the public

| # | Work | Layer | Size | Cost | Done when |
|---|---|---|---|---|---|
| B1 | The other budgets, levels, messages and overrides; two weeks of count only first | 5 | L | $0–1 | The six checks of layer 5 |
| B2 | Upload budget, stored total and matching clean-up | 5, 8 | M | $0–1 | Clean-up removes more in a day than the budget lets in |
| B3 | Fair delivery; message and email budgets | 8 | M | $0 | Cafe B's message leaves first run |
| B4 | Usage list and hourly platform alarm | 9, 10 | M | $0 | The two sample days |
| B5 | Emergency switches and the abuse runbook | 9, 11 | M | $0 | Practised on staging |
| B6 | Branch ceiling for unpaid guest orders, with a browser check | 6 | M | $0 | Counter and signed-in customers unaffected |
| B7 | Edge rate rule and the public page cache rules | 1 | S | $0 | A rush from one address passes; a flood is cut |
| B8 | Two-step sign-in for owners | 3 | M | $0 | [Account security](plans/account-security.md) |
| B9 | Backups in a separate account | 11 | M | $0–1 | A restore using only that account |

### Later, when a clear sign shows it is needed

| Work | The sign | Size | Cost |
|---|---|---|---|
| Durable Objects for counting | Counter writes pass 10% of all rows written, or a budget needs an exact count of every request | M | About $3 |
| Move old orders and audit out of D1, or one database per group of cafes | 6 GB, or D1 busy more than half the time at rush | L | Storage only |
| Cloudflare Pro | The one edge rule is needed for two different attacks in the same month | S | The Pro price; check it then |
| Analytics Engine charts | The Usage list can't answer a question twice in a month | S | About $0–3 |
| A stricter script policy (nonces) | The first feature that shows text formatted by users | L | $0 |
| Paid bot protection | Budgets and switches fail to stop a real attack | – | Ask for a quote |

## What we should not build

| Not this | Why |
|---|---|
| Our own bot score or machine learning | Too little data, false alarms and no one to tune it. Simple counts explain themselves |
| Device fingerprinting | Collects personal data, breaks for shared tablets, and scripts can fake it |
| Automatic bans or suspension | One wrong rule closes a real cafe at lunch |
| Blocking countries or VPNs | Owners travel, tourists order, and Cambodian mobile networks share addresses |
| A browser check on every order | Slower for every customer to stop a few |
| Limits on a cafe's total orders | The best day of a cafe would look like abuse |
| Redis or another outside counter | A new service, bill and failure for what D1 already does |
| A counter write for every request | Costs more than most of the requests it counts |
| Multi-region databases or a second cloud | Users are in one country, and one developer can't run it safely |
| Billing, plan pages or metered prices | Not decided yet. The limits table leaves room for it |

## The owner's choices

| # | Choice | Recommendation |
|---|---|---|
| 1 | The starting numbers | Accept them for count only, then decide with two weeks of real use |
| 2 | Should budgets block, or only warn? | Block exports, uploads, admin saves and messages. Only warn for anything a customer or the counter needs |
| 3 | A hard stop on Workers spending | **Alerts only.** A stop closes every cafe and doesn't cover D1. If you want one as a last fuse, set it far above normal, such as $200, and know that it also stops the watchdog and the backups |
| 4 | Who opens new cafes at public launch? | Keep manual approval. Revisit when requests pass about 10 a day |
| 5 | Guests during an attack | Browser check first, then sign-in, for that branch only |
| 6 | When is two-step sign-in required for owners? | 30 days after public opening, with reminders. This finishes Q1 |
| 7 | A separate account for backups | Before public opening |
| 8 | Where do old orders and audit rows go? | Decide at 4 GB, build before 6 GB |
| 9 | Staff accounts per cafe | At most 50, with an override |
| 10 | Stay on Cloudflare's Free zone plan? | Yes, until the sign in the table above |

## References

Read on 2026-12-25. Cloudflare's pages were read through its documentation search. OWASP, NIST, Telegram and GitHub pages were read as web search extracts, not in full: open the page before relying on an exact sentence.

**Cloudflare:** [Workers prices](https://developers.cloudflare.com/workers/platform/pricing/) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Workers spending limits](https://developers.cloudflare.com/workers/platform/spend-management/) · [budget alerts](https://developers.cloudflare.com/billing/manage/budget-alerts/) · [rate-limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) · [edge rate rules](https://developers.cloudflare.com/waf/rate-limiting-rules/) · [custom rules](https://developers.cloudflare.com/waf/custom-rules/) · [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/) · [D1 prices](https://developers.cloudflare.com/d1/platform/pricing/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [D1 errors](https://developers.cloudflare.com/d1/observability/debug-d1/) · [R2 prices](https://developers.cloudflare.com/r2/pricing/) (storage rises from $0.015 to $0.0185 per GB on 2027-03-15 for existing accounts) · [Durable Objects prices](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [KV prices](https://developers.cloudflare.com/kv/platform/pricing/) · [Analytics Engine prices](https://developers.cloudflare.com/analytics/analytics-engine/pricing/) · [Email prices](https://developers.cloudflare.com/email-service/platform/pricing/)

**OWASP:** [API Security Top 10, 2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/) · [Bot management cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Bot_Management_and_Anti-Automation_Cheat_Sheet.html)

**NIST:** [SP 800-63B-4, sign-in](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63B-4.pdf) · [SP 800-218, secure development 1.1](https://csrc.nist.gov/pubs/sp/800/218/final) (1.2 was a draft when read) · [SP 800-61r3, incidents](https://csrc.nist.gov/news/2025/nist-revises-sp-800-61)

**Others:** [Telegram bot limits](https://core.telegram.org/bots/faq) · [GitHub security features](https://docs.github.com/en/code-security/getting-started/github-security-features)

**Our own pages:** [security](server/security.md) · [Cloudflare improvements and owner checklist](plans/cloudflare-improvements.md) · [server performance and security](plans/server-performance-security.md) (D169; the record of that work, not today's state) · [account security](plans/account-security.md) · [known limitations](known-limitations.md) · [audit tracker](audit-tracker.md) · [load test, #442](reviews/load-test-2026-12-25.md)
