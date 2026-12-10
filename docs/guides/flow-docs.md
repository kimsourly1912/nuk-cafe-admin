# Explaining a flow (D302)

How an agent writes a page in `/docs` that explains a flow **exactly as the code runs it**, in plain English, so the owner can explain it to a team, demo it, and find bugs from it. The reference example is [Table QR](../../tester-docs/content/3.screens/2.customer-site/2.table-qr.md): when in doubt, copy its shape.

This standard is for **flow pages**: a screen page's flow, a journey, a behaviour, a How it's built page. It adds to the [tester docs plan](../plans/tester-docs.md) (front matter, labels, sources) and the [app docs plan](../plans/app-docs.md) (which pages exist). Where they differ on how to write a flow, this page wins.

## The four goals

1. **Exact.** Every step is something the code does, in the order it does it. Every branch (`if`, `throw`, `catch`, early `return`) appears. Nothing is summed up into an idea.
2. **Plain English.** Short sentences, one idea each, everyday words first. Code names come second, in backticks.
3. **Terms explained apart.** A technical term is named where it is used and explained in the page's **Words used on this page** part, never inline.
4. **One journey.** The reader goes top to bottom once and never has to jump between a diagram, a list and a table to rebuild the story.

## Part 1: research before writing

Write nothing until the flow is traced. A guess written as a fact is the failure this standard exists to stop.

1. **Find the entry point.** The page or button the person uses (`app/pages/…`, the feature component), and the route the browser calls (the contract in `shared/contracts/`, the procedure in `server/features/<feature>/<feature>.procedures.ts`).
2. **Follow every call in order.** Route → middleware that applies (rate limit, session, permission) → procedure → service → repository → the SQL it runs. On the browser side: the component → its composable → `apiClient` → what it does with the answer.
3. **Read every branch.** For each `if`, `throw`, `catch` and guard, write down: the condition, what happens, the status code and error code, and the exact message the person sees (follow the error to the component that shows it).
4. **Record every constant** with its value and the file that defines it (`PAYMENT_WINDOW_MINUTES = 30` in `shared/contracts/orders.ts`). Settings from the environment by their name (`NUXT_QR_SECRET`).
5. **Record the data.** Each table and column the flow reads or writes, and what a row looks like before and after.
6. **Find the tests.** For each step, the test file and the test's name that cover it. A step with no test is marked, never skipped.
7. **Find the decisions.** Search the [decision index](../decision-index.md) for the feature. A decision explains *why*; quote its choice in one line.
8. **Mark what you couldn't trace.** Write **Not traced:** and what is missing. Never fill a gap with what the code probably does.

## Part 2: the page, top to bottom

Parts marked *every page* are required. The others are added when they apply.

| # | Part | When | What goes in it |
|---|---|---|---|
| 1 | **In one sentence** (`::tip`) | every page | What happens, in plain English, true to the code. |
| 2 | **The parts involved** | every page | A table: each person, screen, server piece and database table that takes part, one plain line each. |
| 3 | **The whole flow** | every page | One Mermaid `sequenceDiagram` of the main path, with real routes. A second one only for a separate phase (Table QR: where the token comes from). |
| 4 | **The journey, step by step** | every page | Numbered steps in code order. Each step uses the block below. |
| 5 | **Data before and after** | every page | Each table the flow reads or writes: the columns that matter, a sample row before and after. A flow that only reads says so. |
| 6 | **Constants and settings** | every page | Name, value, where it's defined, what changing it does. |
| 7 | **Who can do it** | every page | Each step's permission check (or "public, no session") and what someone without it gets. |
| 8 | **Edge cases and races** | every page | Two people at once, double taps, a lost answer, a reload, another tab, an old link, a clock limit: what the code does and which function handles it. |
| 9 | **Every outcome** | every page | A summary table to look things up: when, what the person sees (exact words), what state things are in after. Each row also appears at its step. |
| 10 | **Tests** | every page | Per step: test file and test name. **No test** rows in bold. |
| 11 | **State diagram** | the flow changes a status | Mermaid `stateDiagram-v2` with only the moves the code allows. |
| 12 | **Logged and audited** | the flow writes audit entries, logs or alerts | What is recorded, and what is deliberately kept out (tokens, passwords). |
| 13 | **Cost of one request** | public or busy flows | Queries per request, what is cached, rate limits. |
| 14 | **Why it's built this way** | a decision shaped it | Decision number, the choice, the rejected option, in two lines each. |
| 15 | **If you change this** | a setting or design choice has side effects | What else breaks or must change. |
| 16 | **Try it yourself** | every screen or journey page | Steps on staging to reach each outcome. |
| 17 | **Findings** | every page | Possible bugs, gaps and improvements found while reading. The only place for opinion (rules below). |
| 18 | **Words used on this page** | every page | Each term from the page, explained (rules below). |
| 19 | **Rules** and **Test cases** | screen pages | The labelled tables the tester docs plan requires. Keep every existing label. |

## Part 3: one step

Every step in the journey has these five parts, in this order. Leave a part out only when it has nothing to say (a step that can't fail has no **If it fails here**).

```markdown
### Step 3: The server checks the token's shape

**What happens:** Before looking anything up, the server checks that the token looks like one of
ours: exactly 22 characters, using only letters, digits, `-` and `_`. If it doesn't, the server
answers "not found" and never asks the database.

**Why:** a typo or a cut-off link can't be a real token, so a database read would be wasted.

**In the code:** `server/features/branches/branches.qr.ts` → `isTokenShaped()`

    export const isTokenShaped = (token: string) => /^[\w-]{22}$/.test(token)

`scanTableToken()` calls it first; `false` means no row, so it throws `tableNotFound()`: **404**.

**If it fails here:** the page shows "This table's QR code doesn't work".

**Terms:** [regular expression](/docs/concepts/terms#regular-expression) · [404](/docs/concepts/terms#http-status-codes)
```

- **What happens** describes behaviour, not code: "checks the token is 22 characters", not "calls `isTokenShaped`".
- **Why** gives the reason the code does it. If no reason can be found in the code, a comment or a decision, write **Why: not recorded** rather than inventing one.
- **In the code** names the file and function, shows only the lines that matter (at most about ten), and says what runs next. No line numbers: they go stale; function names are searchable.
- **If it fails here** gives the condition, the response (status and code), and the exact words the person sees, quoted.
- **Terms** links each technical term used in the step to its explanation.

## Part 4: writing rules

| Rule | Instead of | Write |
|---|---|---|
| Behaviour first, code name second | "`setTable()` persists the context" | "The page remembers the table in this browser tab (`setTable()`)." |
| One idea per sentence | "It hashes the token and joins three tables to find the row, returning 404 on failure." | Three sentences, one per action. |
| Say what a thing is, not what it's like | "The token names the cafe." | "The token holds no names. The server finds the cafe by looking the token's hash up in the database." |
| Every word in a summary must be true in the code | "The server prices it again." | "The server reads the branch's menu as it is now and adds up each line: the version's price after its promotion, plus add-ons, times the quantity." |
| Quote messages exactly, in quotes | "An error appears." | "The page shows "This table's QR code doesn't work"." |
| Numbers with their unit and source | "a few minutes" | "30 minutes (`PAYMENT_WINDOW_MINUTES`)" |
| Present tense, active voice | "The order will be checked" | "The server checks the order" |
| No hedging about what the code does | "it probably caches" | Trace it, or write **Not traced:** |

## Part 5: terms

- **What counts as a term:** any word a person who doesn't write code might not know: hash, HMAC, join, index, 404, rate limit, `sessionStorage`, idempotency key, batch, guard, version (as a lock), tenant.
- **In the text:** use the term plainly and link it in the step's **Terms** line. Don't explain it inline.
- **On the page:** the **Words used on this page** part lists every term the page uses, in the order they first appear. Each entry is: the term, one plain sentence of what it is, why this flow needs it, and a tiny example.
- **Shared:** a term used on more than one page is explained once on [Terms](../../tester-docs/content/1.concepts/4.terms.md); the page entry is then one line plus the link. Add new shared terms there in alphabetical order.

## Part 6: findings

- A finding is something noticed while tracing: a possible bug, a missing test, a gap, an improvement.
- Each finding says what happens, where in the code, why it matters, and its status: **Verified** (traced in the code, or a test shows it) or **To check** (needs a run or the owner's answer).
- A finding never changes how a step is described: steps describe what the code does today, even when that looks wrong.
- A finding that needs an owner decision also goes in [open questions](../open-questions.md); a bug becomes its own fix, not part of the docs change.

## Part 7: keeping it true

- **Sources:** the front matter lists every file the page states a fact from, and the decisions it quotes. The content test then flags the page whenever one of them changes. A page that quotes a broad file (like `nuxt.config.ts`) gets flagged more often; quote such a file only for facts that matter to the flow.
- **verifiedOn** and **verifiedCommit** are set when the page was last checked against the code, not when it was last edited.
- **Not traced** marks stay visible until traced.

## Checklist before the page is done

- [ ] Every step names a file and function, and they exist.
- [ ] Every `if`, `throw`, `catch` and guard on the path appears as a step, an **If it fails here**, or an outcome.
- [ ] Every message the person can see is quoted exactly, and found in the code.
- [ ] Every constant shows its value and where it's defined.
- [ ] Every table the flow touches is in **Data before and after**.
- [ ] Every step has a test or a bold **No test**.
- [ ] Every technical term is linked and explained in **Words used on this page**.
- [ ] No sentence summarises an idea the code doesn't literally do.
- [ ] Findings are separate, each **Verified** or **To check**.
- [ ] Sources list every file quoted; the content test passes.

## Mistakes this standard was written to stop

These happened while writing the order map (2026-12-10):

- **"The token names the cafe, the branch and the table."** False: the token is a signature that holds no names; the cafe is found by a database lookup of the token's hash. A summary written before tracing.
- **"The server prices it again."** A name for an idea, with no meaning: which request, which checks in what order, what if the total differs. [Review order](../../tester-docs/content/3.screens/2.customer-site/3.review-order.md) still reads this way; it is next to be rewritten to this standard.
- **Terms used inline:** "HMAC-SHA256, first 16 bytes, base64url" in the middle of a sentence. Correct, but unreadable without explanation.
- **A journey in pieces:** a diagram, then 13 notes in a grid in another order, then a separate outcomes table. The step block keeps each failure at the point where it happens.
