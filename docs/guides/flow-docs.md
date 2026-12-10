# Explaining a flow (D302, D303, D304)

How an agent writes a page in `/docs` that explains a flow **exactly as the code runs it**, in plain English, so the owner can explain it to a team, demo it, and find bugs from it. The reference example is [Table QR](../../tester-docs/content/3.screens/2.customer-site/2.table-qr.md): when in doubt, copy its shape.

This standard is for **flow pages**: a screen page's flow, a journey, a behaviour, a How it's built page. It adds to the [tester docs plan](../plans/tester-docs.md) (front matter, labels, sources) and the [app docs plan](../plans/app-docs.md) (which pages exist). Where they differ on how to write a flow, this page wins.

## The four goals

1. **Exact.** Every step is something the code does, in the order it does it. Every branch (`if`, `throw`, `catch`, early `return`) appears. Nothing is summed up into an idea.
2. **Plain English.** Short sentences, one idea each, everyday words first. Code names come second, in backticks.
3. **Terms explained apart.** A technical term is named where it is used and explained in the page's **Words used on this page** part, never inline.
4. **One journey.** The reader goes top to bottom once and never has to jump between a diagram, a list and a table to rebuild the story.
5. **Quick to see.** The page opens with a map of every step; a click on a step opens its detail, so the reader chooses how deep to go.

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
| 2 | **The flow at a glance** | every page | `## The flow at a glance`, then `:docs-flow-map` alone on a line: the map of every step, drawn from the page's `flowMap` front matter ([flow map](#part-4b-the-flow-map)). |
| 3 | **The parts involved** | every page | A table: each person, screen, server piece and database table that takes part, one plain line each. |
| 4 | **The whole flow** | every page | One Mermaid `sequenceDiagram` of the main path, drawn to the [diagram rules](#part-4-diagrams). A second one only for a separate phase (Table QR: adding a table, where its code comes from). |
| 5 | **The journey, step by step** | every page | `::steps{level="3"}`: one `###` heading per step, in code order, each written as the block below. |
| 6 | **Data before and after** | every page | One `###` per table the flow reads or writes: a sentence on **why the flow reads it**, then a table of its columns with **what the code does with each**. Then a sample row before and after for writes. A flow that only reads says so. See [data rules](#part-5-data). |
| 7 | **Constants and settings** | every page | Name, value, where it's defined, what changing it does. |
| 8 | **Who can do it** | every page | Each step's permission check (or "public, no session") and what someone without it gets. |
| 9 | **Edge cases and races** | every page | Two people at once, double taps, a lost answer, a reload, another tab, an old link, a clock limit: what the code does and which function handles it. |
| 10 | **Every outcome** | every page | A summary table to look things up: when, what the person sees (exact words), what state things are in after. Each row also appears at its step. |
| 11 | **Tests** | every page | Per step: test file and test name. **No test** rows in bold. |
| 12 | **State diagram** | the flow changes a status | Mermaid `stateDiagram-v2` with only the moves the code allows. |
| 13 | **Logged and audited** | the flow writes audit entries, logs or alerts | What is recorded, and what is deliberately kept out (tokens, passwords). |
| 14 | **Cost of one request** | public or busy flows | Queries per request, what is cached, rate limits. |
| 15 | **Why it's built this way** | a decision shaped it | Decision number, the choice, the rejected option, in two lines each. |
| 16 | **If you change this** | a setting or design choice has side effects | What else breaks or must change. |
| 17 | **Try it yourself** | every screen or journey page | Steps on staging to reach each outcome. |
| 18 | **Findings** | every page | Possible bugs, gaps and improvements found while reading. The only place for opinion (rules below). |
| 19 | **Words used on this page** | every page | `::card-group` of `:::docs-term-card{id="…"}` cards, one per term, each with the page's own "in this flow" sentence ([terms](#part-8-terms)). |
| 20 | **Rules** and **Test cases** | screen pages | The labelled tables the tester docs plan requires. Keep every existing label. |

## Part 3: one step

The journey is a `::steps{level="3"}` block: Nuxt UI numbers each `###` heading and joins them with a line, so the reader sees where they are. The heading is the step in plain words, with no "Step 3:" in it. Inside, every step has the same parts in the same order; leave one out only when it has nothing to say (a step that can't fail has no warning).

````markdown
::steps{level="3"}

### The server checks the code's shape

:badge[Server]{color="primary" variant="subtle"}

The server checks the code is exactly 22 characters, each a letter, a digit, `-` or `_`.
If not, it answers "not found" and never asks the database.

:::note
**Why:** a mistyped or cut-off link can't be a real code; a database read would be wasted.
:::

```ts [server/features/branches/branches.qr.ts]
export const isTokenShaped = (token: string) => /^[\w-]{22}$/.test(token)
```

**Next:** `scanTableToken()` starts with this check; `false` means no table.

:::warning
**If it fails here:** **404** `NOT_FOUND`, "This table was not found." The page shows
"This table's QR code doesn't work".
:::

**Terms:** :docs-term{id="regular-expression"}

### The server hashes the code
…

::
````

| Part | How | Rule |
|---|---|---|
| **Who acts** | `:badge[Server]` (primary), `:badge[Phone]`, `:badge[D1]` and the like (neutral), right under the heading | The same names as the diagram's columns. |
| **What happens** | Plain paragraphs, no label | Behaviour, not code: "checks the code is 22 characters", not "calls `isTokenShaped`". |
| **Why** | `:::note` starting **Why:** | The reason the code does it. None found in the code, a comment or a decision: **Why: not recorded**. |
| **The code** | A fenced block with its file in brackets: ` ```ts [path/to/file.ts → function()] ` | Only the lines that matter. Over about 10 lines: wrap it in `:::code-collapse`. No line numbers: they go stale. |
| **Next** | One line starting **Next:** | What runs next or what calls what, so the reader can follow the chain in the code. |
| **If it fails here** | `:::warning` starting **If it fails here:** | The condition, the status and code, the exact words the person sees. |
| **Terms** | **Terms:** then `:docs-term{id="…"}` per term | A tap shows what it means without leaving the step. |

Inside `::steps`, components take three colons (`:::note`); the block closes with `::`.

## Part 4: diagrams

A diagram shows the whole conversation, not only the happy path's outgoing arrows. A reader should be able to point at any arrow and find its reply.

- **Every request gets its reply.** Server to D1 and back (`D-->>S: the branch`), page to server and back, server to the person. A one-way arrow is only for something that has no answer (a notification).
- **Every check before a write is drawn,** in the order the code runs it: finding the cafe, session and permission, validating the body, settings, reads, limits.
- **Every failure is an `alt` block at the point it happens,** with the status, the code and what the person sees: `alt not found, or archived` → `S-->>M: 404 This branch was not found`.
- **Real names:** the route as the code calls it (`POST /api/c/nuk/admin/branches/{branchId}/tables`), the error codes as the code spells them.
- **Name the diagram** in the fence: ` ```mermaid [The scan] `. The name heads the diagram and its modal; a click or **Open** shows it large, to zoom and drag.
- **Words, not symbols, in messages:** Mermaid breaks on some characters (`;`, `#`, angle brackets). Write "the code" for a placeholder.

## Part 4b: the flow map

The map is the page's first picture: one column per part (a person, the phone, the server, D1), one box per step in the column that does it, lines between them, and a red branch where a step can fail. A box, a failure or a pin opens the step in a side panel with the step's own words from the page, previous and next, and **Show in page**. The buttons above the map show one phase alone.

The map is front matter; the steps' words stay in the `::steps` block. From [Table QR](../../tester-docs/content/3.screens/2.customer-site/2.table-qr.md):

```yaml
flowMap:
  lanes:                       # left to right; kind: person, phone, server, database or service
    - { id: staff, label: Manager or Admin, kind: person }
    - { id: phone, label: Phone, kind: phone }
    - { id: server, label: Server, kind: server }
    - { id: d1, label: D1 (database), kind: database }
  phases:
    - { id: add, label: Adding a table }
    - { id: scan, label: The scan }
  art: table-qr                # optional: pictures in tester-docs/app/flow-art/
  steps:
    - id: code                 # names the step for the pictures
      title: The table gets its code   # its ### heading, exactly
      lane: server
      phase: add
      fails: "500"             # the status of its "If it fails here"
      notes:                   # beside the step, in another column
        - { lane: staff, kind: call, text: "Adds table T7: POST …/tables" }
        - { lane: d1, kind: data, text: "insert table + hash, audit" }
```

| Field | Rule |
|---|---|
| `lanes` | The same parts as the badges and the diagram's columns. Two to five. |
| `phases` | Parts a reader may want alone: the setup, the main path, what happens later. One is fine. |
| `steps[].title` | Exactly the step's `###` heading. Rename both together. |
| `steps[].lane` | Who does the step: the step's first badge. |
| `steps[].fails` | Only and always when the step has a `:::warning` **If it fails here**: its status code. |
| `notes` | `call`: the request that starts the step, from another column (the person's action and the route). `reply`: the answer back to that column. `data`: what the step reads or writes in D1. A short line each, in another column than the step's. |

**Pictures** are optional and come last, once the steps are right. They live in `tester-docs/app/flow-art/`: a module per flow (`table-qr.ts`) built from the shared shapes in `shapes.ts` (phone, QR, server, database, arrow, text, box), listed in `index.ts` under the name `flowMap.art` gives. A flow has:

- a **scene**: the flow drawn as things (a table, a phone, the server, D1), with a numbered **pin** on each step it shows: `pin(x, y, 'shape')` places step `shape`'s number, which opens the step;
- a **drawing per step** (360 × 150), keyed by the step's `id`, for the steps a picture explains better than words: a check as slots, a hash as a funnel, three tables joined into one row.

Draw only what the step's text says, with the page's example values (`T7`, `Xk3f…`). Colours come from `C` in `shapes.ts`, so drawings follow light and dark.

**The content test** refuses a map whose titles differ from the `###` headings or their order, a `fails` without a warning (or a warning without `fails`), an unknown lane or phase, a repeated id, a note in the step's own column, and a drawing or pin for a step the map doesn't have.

## Part 5: data

The **Data before and after** part answers "why does the code touch this?" for every table and every column.

- **One `###` per table**, named by the table and its role: "`branches`: the table's branch".
- **First, why the flow reads it:** one or two sentences. "A table row only holds its branch's id. The branch's name and status are here."
- **Then each column with what the code does with it:** the search, a check (and its failure), sent back and where it shows, a join key. A column read but not used goes in **Findings**.
- **The same for browser storage:** each field and what reads it.
- **Writes:** before and after values, with a **Why it changes** column.
- No table or column appears without its reason.

## Part 6: writing rules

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
| Code in a fenced block with its file, never a long inline chip | "`isTokenShaped(token) ? await repo.findTableByTokenHash(…) : undefined`" mid-sentence | A ` ```ts [file → function()] ` block, then a plain sentence about it |

## Part 7: code blocks

- **Always the language and the file:** ` ```ts [server/features/branches/branches.qr.ts] `. Add `→ function()` when the file is long. The block shows the file in its header, with a copy button.
- **Colours** come from Shiki at build time, for light and dark (`tester-docs/nuxt.config.ts` lists the languages: `ts`, `vue`, `js`, `json`, `sql`, `bash`, `yaml`, `diff`). A language not in the list shows uncoloured: add it there.
- **Lines don't wrap:** a long line scrolls sideways, because wrapped code reads as different code. Keep quoted lines short where you can.
- **Copy the code as it is.** Shorten with `…` only inside an argument list, and never change what a line does.

## Part 8: terms

- **What counts as a term:** any word a person who doesn't write code might not know: hash, HMAC, join, index, 404, rate limit, `sessionStorage`, idempotency key, batch, guard, version (as a lock), tenant.
- **One file per term** in `tester-docs/content/terms/`, named by its id (`hash-sha-256.yml`), with `title`, `what` (what it is), `why` (why the app needs it) and `example` (a small example from NUK Cafe). Plain sentences; code in backticks. The [Terms](../../tester-docs/content/1.concepts/4.terms.md) page shows them all as cards, and search finds them.
- **In a step:** `:docs-term{id="hmac"}` on the step's **Terms** line. A tap shows the term's `what` in a popover, with a link to its full entry. Don't explain a term inline.
- **On the page:** **Words used on this page** is a `::card-group` with one `:::docs-term-card{id="…"}` per term the page uses, in the order they first appear. Inside each card, one sentence on what the term does **in this flow**; the card shows the title and what it is from the term's file.
- **The content test** refuses an id with no file, and a term file missing any of its four fields.

## Part 9: findings

- A finding is something noticed while tracing: a possible bug, a missing test, a gap, an improvement.
- Each finding says what happens, where in the code, why it matters, and its status: **Verified** (traced in the code, or a test shows it) or **To check** (needs a run or the owner's answer).
- A finding never changes how a step is described: steps describe what the code does today, even when that looks wrong.
- A finding that needs an owner decision also goes in [open questions](../open-questions.md); a bug becomes its own fix, not part of the docs change.

## Part 10: keeping it true

- **Sources:** the front matter lists every file the page states a fact from, and the decisions it quotes. The content test then flags the page whenever one of them changes. A page that quotes a broad file (like `nuxt.config.ts`) gets flagged more often; quote such a file only for facts that matter to the flow.
- **verifiedOn** and **verifiedCommit** are set when the page was last checked against the code, not when it was last edited.
- **Not traced** marks stay visible until traced.

## Checklist before the page is done

- [ ] The page has `:docs-flow-map` under **The flow at a glance**, and its `flowMap` lists every step, its column, phase, failure and notes.
- [ ] Every step names a file and function, and they exist.
- [ ] Every `if`, `throw`, `catch` and guard on the path appears as a step, an **If it fails here**, or an outcome.
- [ ] Every message the person can see is quoted exactly, and found in the code.
- [ ] Every constant shows its value and where it's defined.
- [ ] Every table the flow touches is in **Data before and after**.
- [ ] Every step has a test or a bold **No test**.
- [ ] Every technical term has its file in `tester-docs/content/terms/`, a `:docs-term` in its step, and a card in **Words used on this page**.
- [ ] Every diagram arrow has its reply, every check before a write is drawn, and every failure is an `alt` at its point; each diagram is named.
- [ ] Every table and column in **Data before and after** says why the code reads or writes it.
- [ ] Every code block names its language and file.
- [ ] No sentence summarises an idea the code doesn't literally do.
- [ ] Findings are separate, each **Verified** or **To check**.
- [ ] Sources list every file quoted; the content test passes.

## Mistakes this standard was written to stop

These happened while writing the order map (2026-12-10):

- **"The token names the cafe, the branch and the table."** False: the token is a signature that holds no names; the cafe is found by a database lookup of the token's hash. A summary written before tracing.
- **"The server prices it again."** A name for an idea, with no meaning: which request, which checks in what order, what if the total differs. [Review order](../../tester-docs/content/3.screens/2.customer-site/3.review-order.md) still reads this way; it is next to be rewritten to this standard.
- **Terms used inline:** "HMAC-SHA256, first 16 bytes, base64url" in the middle of a sentence. Correct, but unreadable without explanation.
- **One-way diagrams** (2026-12-10): "Save the table" with no reply from D1 and no answer to the Admin, no permission or validation checks, no failures. Fixed by the diagram rules.
- **Data without reasons:** "it reads three tables" with no word on why each one, or what each column is for. Fixed by the data rules.
- **A journey in pieces:** a diagram, then 13 notes in a grid in another order, then a separate outcomes table. The step block keeps each failure at the point where it happens.
- **A page too long to see whole** (2026-12-10): fourteen detailed steps with no overview. Fixed by the flow map, which shows them all and opens any one.
