# Feature development standard

> **Scope:** this is the **app** half of building a feature (screens, composables, forms, pickers, browser tests). The **server** half (routes, the feature's service and repository, tables, permissions) follows the [server standard](server/README.md). We own the API, so a contract question is settled by writing the contract; only **business rules** wait for the project owner.

How every new feature (Rewards, Vouchers, Orders, …) is planned, built and verified, so they behave the same way. This page **links** to the rules and APIs rather than repeating them:

- [AGENTS.md](../AGENTS.md): universal rules and task routing. Recipes live in [app architecture](guides/app-architecture.md); reference pages own API details. Flag disagreements instead of applying an old historical rule.
- [docs/reference/](reference/README.md): the shared APIs, with types and examples.
- [docs/decisions.md](decisions.md): why things are built this way.
- [docs/progress.md](progress.md): what's done and how it was verified.

Every statement here is labelled:

| Label | Meaning |
|---|---|
| **[Exists]** | Built and in use by Categories. The evidence level is stated where it matters |
| **[Required]** | A convention every feature must follow |
| **[Proposed]** | Not built. Build it when the first feature needs it, following [the roadmap](#7-upcoming-reusable-capabilities) |
| **[Choice]** | A reversible presentation or implementation choice, made by the developer within existing requirements and recorded in the plan (e.g. server order with no sort UI) |
| **[Open]** | An unresolved business or authorization rule. **Developers don't decide these**: see [Open questions: choices vs contracts](#open-questions-choices-vs-contracts) |

### Open questions: choices vs contracts

Not every unknown is the same kind.

**A. Reversible choices [Choice].** Presentation or implementation details that existing requirements leave open, and that can be changed later without migrating data or breaking an agreement. Pick a reasonable option, record it in the plan, and keep it easy to change (a constant, a prop). Examples: server ordering with no sort UI; a configurable size threshold for switching a picker to remote search; the order in which parts of a feature are built.

**B. Unresolved business rules [Open].** Business rules and authorization that only the project owner can decide. **Don't invent behavior for these.** Examples:
- rounding of points, tax and service charge;
- whether availability windows may run overnight, and what "no rule" means;
- whether inactive records may be selected for new relationships;
- which role may do what (the `?` cells in [server: roles](server/security.md#roles-and-permissions));
- whether translations exist and who edits them.

API mechanics (absent vs `null`, versions, error codes, ids, units) are **not** open: the [server standard](server/README.md) defines them.

For each [Open] item:
1. **Record the exact question and who can answer it** (the project owner for business rules and permissions; API semantics are ours to define in the server standard) in the plan and in [open questions](open-questions.md).
2. **Settle it with a decision** recorded in [decisions.md](decisions.md) and, for the server, in the [server standard](server/README.md). Server behavior is evidenced by the feature's server tests and a real-server check, not by frontend code.
3. **Continue the work that doesn't depend on it.** One open question doesn't stop a feature.
4. **Defer the affected behavior**: don't offer it in the UI, or leave it visibly incomplete, and say so in progress.md.

An illustrative proposal may be written down, labelled **awaiting approval**. It is not an implementation instruction.

Evidence levels follow [verification → Verification levels](guides/verification.md#verification-levels). Note that **e2e tests are browser-mock evidence** (real Chrome, mocked API); **server** and **real-server** evidence come from the server tests and from running against `pnpm dev` (or staging).

### Designing a UI step (the owner's workflow)

**No mockup round by default (owner, 2026-11-01, D245).** The agent designs the screens itself from the [UI standard](reference/ui.md) and [page patterns](reference/page-patterns.md): it writes the layout in the step's plan (pages, states such as empty, error, success, expired; desktop and phone), builds, verifies, and the owner reviews the result on staging before production. Questions only the owner can answer (business rules, permissions, copy that commits the business) are still asked, each with a recommendation.

**Offer the mockup round only when it pays for itself:** a screen needs a new page pattern (no existing one fits), or a large workflow change where the owner should choose between layouts before code. Say why in one line and recommend; the owner decides. Also when the owner asks for it. Earlier plans that say "mockups first" follow this rule now.

#### The mockup round (when used)

1. **Brief and prompts.** The agent writes a design brief and one prompt per page for the owner's image tool (ChatGPT): the pages, their states (empty, error, success, expired), desktop 1440 and phone 390, the real copy and rules (limits, what the server enforces), and what is out of scope.
2. **Upload.** The owner uploads the frames over several messages (at most 5 files per message) and says **"all uploaded"**. Until then the agent only confirms what arrived.
3. **Review together.** The agent reviews all frames against the brief, the server's real behavior and the UI standard ([ui.md](reference/ui.md), [page-patterns.md](reference/page-patterns.md), D74: mockups decide layout and content, Nuxt UI decides styling). Per page: which frame to follow, what to change and why, what to reject (out of scope or against a rule), and any question only the owner can answer, each with a recommendation.
4. **Approve.** The owner answers or accepts the recommendations. The agreed version goes into the step's plan and decisions entry.
5. **Build on "next".** The owner says "next". Only then does the agent build, verify, document and open the PR ([development guide → Checks](guides/development.md#commands)), then stop for review.

---

## 1. Feature planning template

**[Required]** Before writing code, fill this in as `docs/plans/<feature>.md`. Keep it short: a line per item is fine. Mark each unknown as **[Choice]** (with the choice made) or **[Open]** (with the exact question and who can answer it), following [choices vs contracts](#open-questions-choices-vs-contracts). Add every [Open] item to [open questions](open-questions.md).

```markdown
# <Feature> plan

## Purpose and scope
- Purpose: who uses it and for what.
- In scope / acceptance criteria: a numbered list, each one testable.
- Out of scope: what this iteration will not do.

## API contract (shared/contracts/<domain>.ts, docs/server/architecture.md)
- Routes: METHOD /api/<surface>/... per [architecture.md → Surfaces and routes](server/architecture.md#surfaces-and-routes) (list, get, create, update, state actions, extras), with the permission each needs.
- Request schemas (Valibot) and response types, written before the screen.
- Business rules the server enforces (and which are [Open]: decide or defer, never guess).
- Updates follow the API conventions: PATCH, absent keeps, null clears, `version` required (D41). Lists that replace (links, child rows) say so.

## List
- Columns.
- Filters (API params) and their defaults. Search param?
- Ordering: does the API sort (sortBy/sortDir values)? Default order.
- Pagination: page size.
- URL state: which filters go in the URL (usePaginatedQuery: strings and numbers only).

## Form
- Fields: type, required, default, validation message.
- Fields the form doesn't edit, which must be preserved (copied from the existing record).
- Clearing: for each optional field or relationship, how the user clears it and what is sent.

## Relationships
- Pickers needed (from other features' index.ts), single or multiple, exclusions.
- Pickers this feature must export for others.

## Mutations
- create / update / remove / extras: mutation id, key, confirmation, success/error messages.
- Which operations conflict on the same item (e.g. update while delete). isBusy covers them.
- invalidate: own feature + every feature that displays this data.
- Bulk actions: which ones, phases (order), what "partial failure" means.

## Permissions
- Who can view, create, edit and delete. [Open] until the role matrix exists (Q6). Don't guess role rules in the meantime.

## Freshness
- Anything beyond the defaults (cross-tab invalidation, refetch on return/reconnect)? e.g. screen-specific polling for a live screen, with the reason (D22).

## Edge cases and verification
- Risks specific to this feature, and the test that covers each (unit / server / e2e / real-server).
```

---

## 2. Feature structure and boundaries

**[Required]** Follow [App feature architecture](guides/app-architecture.md#feature-architecture). ESLint enforces the import boundaries. The short version:

- Business-specific code lives in `app/features/<feature>/`.
- Route files in `app/pages/` stay thin: `definePageMeta({ title })` plus one page component.
- Other features are imported only through `~/features/<name>` (their `index.ts`).
- `index.ts` exports building blocks (pickers, option composables, display components, types, navigation), never pages or forms.
- Shared code moves to the root when a **second real consumer** needs it ([D16](decisions.md)).
- API contracts live in `shared/contracts/`; the server validates with them and the UI imports their types. There is no generated SDK (D39).

Where each concern belongs:

| Concern | Where | Notes |
|---|---|---|
| Screens and presentation | `components/<Feature>ListPage.vue`, `<Feature>FormModal.vue` (or a page form) | Private. Only compose building blocks, with no request or error logic of their own |
| Form rules (validation, messages) | `schemas/<feature>-form.ts`: Valibot schema | Pure. Mirrors the server's contract (`shared/contracts`) with user-facing messages ([D14](decisions.md)) |
| Form ↔ request mapping | the same file: `to<Feature>Form`, `toCreate<Feature>Body`, `toUpdate<Feature>Body` | Pure and unit-tested. The one place that knows the API's update rules (PATCH with `version`, absent keeps, `null` clears) |
| Feature behavior (reads, writes, keys, busy state) | `composables/use<Feature>s.ts`: `use<Feature>List`, `use<Feature>Mutations` | Private |
| Data for other features' pickers | `composables/use<Feature>Options.ts` + `components/<Feature>Select.vue` | **Public** (exported). Must not import other features |
| Sidebar entry | `navigation.ts`, grouped in `app/utils/navigation.ts` | |
| Shared infrastructure | root `components/`, `composables/`, `utils/` (auto-imported) | Only with two or more consumers, or the app shell |
| App-wide behavior | `layouts/`, `middleware/`, `plugins/` | Features don't re-implement it ([app-behavior.md](reference/app-behavior.md)) |

Not wanted in the app: generic CRUD engines, repository or service layers (the server has its own, per the server standard), new state libraries, or wrappers that only rename Nuxt UI components.

---

## 3. Standard building blocks

**[Exists]** Features compose these and must **not** re-implement what they own. Full APIs: [reference/](reference/README.md).

| Building block | Owns | Features must not | Reference |
|---|---|---|---|
| `useApiQuery` | Reads: `loading` / `refreshing` / `error` as `ApiError`, load time for freshness | hand-roll loading refs or try/catch around reads | [data-fetching](reference/data-fetching.md#useapiquery) |
| `useMutation` | Writes: the request lifecycle, per-key in-flight state and double-submit skip, confirm, toasts, `removes`, batch (`executeMany`, Stop, Retry failed), invalidation | duplicate its request or concurrency state (their own in-flight maps, double-submit guards, try/catch-and-toast). **Form-local submission state is allowed** ([§5](#form-local-vs-shared-pending-state)) | [mutations](reference/mutations.md#usemutation) |
| `usePaginatedQuery` | List filters and page, URL state, page reset on filter change, `isFiltered`, `clearFilters` | keep their own page/filter refs or sync the URL | [data-fetching](reference/data-fetching.md#usepaginatedquery) |
| `<SearchInput>` | Debounced search, Enter/Clear, `/` shortcut | debounce search themselves | [ui](reference/ui-helpers.md#searchinput) |
| `<ListEmptyState>` | "No X yet" vs "No X match your filters" | write their own empty text | [ui](reference/ui-helpers.md#listemptystate) |
| `<ApiErrorAlert>` | Load-failure alert with Retry | show `error.message` from non-`ApiError`s | [errors](reference/errors.md#apierroralert) |
| `useTableSelection` + `<BulkActionsBar>` | Row selection, reset on query change, the "N selected" bar | keep selection state themselves | [ui](reference/ui-helpers.md#usetableselection) |
| `useConfirm` | Confirmation dialogs | build ad-hoc confirm modals (deletes use `useMutation`'s `confirm`) | [ui](reference/ui-helpers.md#useconfirm) |
| `useModalUnsavedChanges` / `useUnsavedChanges` / `useLeaveGuard` | "Discard unsaved changes?" on close, route change, logout and reload | add their own `beforeunload` or route guards | [forms](reference/forms.md) |
| `invalidate` (+ `invalidateAll`, `invalidateInThisTab`, freshness plugin) | Refetching affected features in this tab and other tabs, on return and on reconnect | refetch other features' data directly, add global polling, or add a second refresh mechanism. **Screen-specific polling is allowed** when a screen needs live data (e.g. the Orders queue), per D22 | [data-fetching](reference/data-fetching.md#invalidate), [app-behavior](reference/app-behavior.md#data-freshness) |
| `ApiError`, `getErrorMessage`, `useNotify` | Error classification, user-safe messages, toasts for non-mutation actions | compare HTTP statuses or message strings, or call `useToast()` for API results | [errors](reference/errors.md) |
| `usePageShortcuts`, `useSubmitShortcut` | Keyboard shortcuts, suppressed behind dialogs | call `defineShortcuts` directly for page keys | [ui](reference/ui-helpers.md#keyboard-shortcuts) |

---

## 4. List-page behavior

**[Required]** Every list page gets this behavior by composing the building blocks the way [`CategoryListPage.vue`](../app/features/categories/components/CategoryListPage.vue) does. The last column states **what is actually verified today**. Being built is not the same as being proven.

| Situation | Required behavior | Provided by | Current evidence and limitations |
|---|---|---|---|
| Layout | The [resource index pattern](reference/page-patterns.md#2-resource-index): the collection chosen by the job (D37), and grouped rows instead of tables on compact | the feature | e2e per page |
| Status filter | `<StatusTabs>` with counts | client counts, or one grouped counts read (`useItemCounts`, `GET …/counts`) | e2e |
| First load | `<ListSkeleton>` placeholders, never the empty state. **No empty-list `default`** on the list query (it hides `loading`) | `ListSkeleton` + `useApiQuery().loading` | e2e |
| Refetch with rows shown | Rows stay, dimmed, with a thin bar on the header's edge (D206) | `useApiQuery().refreshing` + `<RefreshBar>` | e2e checks that the refetch happens; the bar's timing by unit test (`refresh-indicator.test.ts`), not e2e |
| No records | "No <items> yet" + create button | `ListEmptyState` | e2e |
| Filters match nothing | "No <items> match your filters" + Clear filters | `ListEmptyState` + `isFiltered` | e2e |
| Load fails | Alert with the safe message + Retry | `ApiErrorAlert` | e2e |
| Search, filters, page | Search as you type, page resets on filter change, state in the URL (reload, Back and shared links work) | `usePaginatedQuery`, `SearchInput` | e2e. **Limits:** page size fixed (20) and not in the URL; string/number filters only; one URL-synced list per page |
| Responses out of order | A slower response to an older filter never replaces newer results, and never delays the newer request | `useApiQuery` (`watch` → cancel, D30) | e2e (fails without the fix) |
| Ordering | Server order | none | **[Choice]**: server order by default; a sort control only where the route supports `sort` ([server conventions](server/architecture.md#conventions)) |
| Filter or page change with rows selected | Selection clears | `useTableSelection({ resetOn: [query] })` | e2e |
| Conflicting actions on one item | **Required:** actions that conflict on the same item (update vs delete, delete vs delete) never overlap. Eligibility is **checked and reserved immediately before each request starts**, with no asynchronous gap between check and reservation. So an item that became busy while a confirmation was open, or while it waited in a batch queue, is not sent. Independent items still run concurrently. Prefiltering (e.g. by `isBusy`) before confirming is only a preliminary UX check | **Existing:** the engine checks and reserves the key **and the record `lock`** synchronously right before each request, so conflicting mutations that share a lock never overlap, and different records run in parallel ([details](reference/mutations.md#concurrency-guarantee-and-current-limits), D28). `isBusy(id)` is the row display (dimmed, spinner). Skipped bulk items are reported and stay selected | **Fixed in Categories (2026-09-26):** update and remove share `category:<id>`. Unit tests (lock taken during confirmation, while queued); e2e: bulk delete during a pending edit skips that row (fails without `lock`). **Every new feature must declare `lock`** on mutations that can conflict |
| Bulk action | A Select mode with `<BulkActionsBar>` (D89). One confirmation, limited concurrency, progress toast with **Stop**, one summary ("3 deleted, 1 failed", reasons grouped), **Retry failed**, failed, skipped and unstarted rows stay selected | `useMutation` `batch` + `executeMany` | e2e: partial failure, Stop (running deletes finish, no more start), Retry failed (no second confirmation) |
| Last item on a page deleted | Step back to the last existing page | A `watch` on `totalPages` in each list page ([recipe](reference/data-fetching.md#recipe-step-back-when-the-last-page-empties)) | e2e (Categories). **[Proposed]**: move into `usePaginatedQuery` when the second list needs it |
| Another staff member changed the data | Picked up by the freshness rules | Freshness plugin | e2e. Another device's change appears only on return to the tab or on navigation (no server push) |
| Two staff edit the same item | The second save gets **409 `VERSION_CONFLICT`**: the form stays open with the server's message; the user closes and reopens to load the new version | The update body carries the `version` the form opened with ([server: Versions](server/architecture.md#versions-optimistic-concurrency)) | Server race tests; e2e (a 409 keeps the input and shows the message) |

---

## 5. Form behavior and request mapping

**[Required]** The pattern, as in [`category-form.ts`](../app/features/categories/schemas/category-form.ts) and [`CategoryFormModal.vue`](../app/features/categories/components/CategoryFormModal.vue):

1. `<feature>FormSchema`: a Valibot schema with user-facing messages for required fields, lengths and formats.
2. `to<Feature>Form(existing?)`: the initial state. It holds defaults for create and the record's values for edit.
3. `toCreate<Feature>Body(form)` and `toUpdate<Feature>Body(form, existing)`: the request bodies. The update body carries the `version` the form opened with and the fields the form edits (fields it doesn't edit are simply absent, which the API keeps). They are the only place that encodes the API's update rules.
4. The form component uses the feature's mutations and `useModalUnsavedChanges` / `useUnsavedChanges`. There is no generic form engine.

### Values: absent, `null`, empty

The rules are the same for every route ([server standard → Writing data](server/architecture.md#writing-data)):

| In a PATCH body | Meaning |
|---|---|
| key absent (`undefined`) | **keep** the stored value |
| `null` | **clear** a nullable field (e.g. no parent, no image) |
| `''` | an empty string where the contract allows one (e.g. an empty description); never used to mean "clear" a reference |
| `[]` | an empty list for list fields that replace the whole list (e.g. no add-on groups) |

**[Required]**
- **Intent first.** Where the form offers clearing, form state distinguishes "left unchanged" from "cleared by the user", and the mapping sends `null` only for a real clear.
- **Unit tests pin down the mapping**; server tests pin down how the route applies it.

Images follow the same rule: "remove the image" sends `imageAssetId: null`; "keep" leaves it absent. Replaced or abandoned uploads are cleaned up by the server ([server: uploads](server/security.md#uploads)).

### Save lifecycle

| Phase | Behavior | Provided by |
|---|---|---|
| Validation fails | Field-level messages, no request | the Valibot schema (via `UForm`) |
| Saving | Submit button loading, inputs disabled, the form doesn't count as unsaved (`paused: saving`) | the form's own `saving` state + `useModalUnsavedChanges` |
| Double submit | Skipped: create is keyed by what identifies the submission (e.g. the name), update by id | `useMutation` `key` |
| Server rejects | Toast with the server reason. The modal stays open with the input intact, and the form is unsaved again | `useMutation`. Server validation is one string, not per field |
| User closes during save | The save continues. If it fails, the toast offers **Reopen** with the draft (compared against the original record, so it counts as unsaved) | `errorActions` + `draft` prop ([D13](decisions.md)) |
| Save succeeds | `markClean()`, close (`emit('close', true)`), affected features refresh here and in other tabs | the feature form + `useMutation` `invalidate` |
| Leave with changed input | "Discard unsaved changes?" | [forms.md → Edge cases](reference/forms.md#edge-cases) |

### Form-local vs shared pending state

[`CategoryFormModal.vue`](../app/features/categories/components/CategoryFormModal.vue) keeps its own `saving` ref around `create.execute` / `update.execute`. It drives **this form's** disabled inputs, loading button, `paused` unsaved-change guard and "saving continues in the background" hint. That's allowed and expected.

Don't replace it with the mutation's shared state (`create.pending`, `update.isPending(id)`). That state also reflects **other** submissions: another create in flight, or an update of the same row started elsewhere. It would disable or pause the wrong form.

What features must not do is **duplicate the engine**: no in-flight maps, double-submit guards, retry logic or try/catch-and-toast of their own. `useMutation` owns those.

---

## 6. Resource picker conventions

**[Required]** for new pickers (`AvailabilityRuleSelect`, `ProductSelect`, …), and for `CategorySelect` when it's next touched. **[Proposed]**: no generic picker component. Each feature owns its picker and its data.

| Contract | Rule | `CategorySelect` today |
|---|---|---|
| Model | IDs only: `number \| undefined` (single) or `number[]` (multiple). Never objects | Single `string \| undefined` ✔ |
| Single vs multiple | Explicit: a separate component or a `multiple` prop, never inferred | Single only |
| Optional value | A `noneLabel` option that sets `undefined` (`USelect` can't hold `undefined`). Required fields don't offer "none" | ✔ |
| Loading / disabled | `loading` while options load. `disabled` passes through | Loading ✔, disabled via attrs |
| Load error | Shows the failure with a retry, not an empty list | ✔ (e2e) |
| Existing value (display) | An existing relationship **stays visible** with a label (from the record, e.g. `product.category.name`, or "Unknown category (unavailable)"), whether the related record is inactive, deleted, filtered out or not selectable. The picker never silently clears or replaces it. Keeping an existing value visible is **separate from** allowing it as a new selection | ✔ `currentLabel` prop, "(archived)" / "(has sub-categories)" / "(unavailable)" (e2e) |
| New selections (eligibility) | Offered only per the relationship's **established** eligibility rules. An options or listing endpoint returning a record is **not** evidence that it may be selected, unless that endpoint's documented contract says so. Where eligibility for a class of records (e.g. inactive ones) is **[Open]**, defer that part of the selection behavior: don't offer those records as new selections yet, and record it as incomplete. This is a temporary deferral, **not** a rule that they're forbidden. The standard sets no permanent "always allowed" or "always forbidden" rule. A status marker next to an option is a [Choice] | Archived categories are **not offered** as new selections (the server refuses them, D45); an archived current value stays visible and selectable (e2e) |
| Domain exclusions | Props named for the rule (`excludeId`: an item can't be its own parent) | ✔ |
| Data source | Small sets: an unpaginated list or `/options` route, keyed per filter (`<feature>:options:<filter>`). Large sets: remote search against the paginated route (`USelectMenu` with search) | `/admin/menu/categories?status=all`, one query shared with the tree (D69) ✔ |
| Where it lives | `use<Feature>Options` + `<Feature>Select`, exported from `index.ts`, importing no other feature | ✔ |

**[Choice]**: when a set is "large". Make it a configurable threshold (a constant or prop), and switch a picker to remote search when its resource can realistically exceed it. Products are the likely first case.

---

## 7. Upcoming reusable capabilities

**[Proposed]** None of these exist. Build each **inside its first consumer**, and promote it to the root on the second real use ([D16](decisions.md)). Everything in "Needs agreement" is an **[Open]** contract ([category B](#open-questions-choices-vs-contracts)): record the question and who answers it, build the parts that don't depend on it, and defer the rest.

| Capability | First consumer | Needs agreement | Feature vs shared | Extract when |
|---|---|---|---|---|
| Image upload | **[Exists]** at the root: `<ImageInput>` (`useFileDialog`, type/size check, shrunk and uploaded on pick, Save waits; D34, D122, D143) | Upload response shape; size and type limits; replacing vs removing (what the request sends); whether an abandoned upload must be cleaned up | Upload endpoint and field mapping: feature. Picker, preview and progress UI: shared once extracted | Rewards, banners or vouchers need it |
| Translation fields | Any feature, only if editing translations is approved (Q5) | Whether admins edit `en` / `zh-HK` / `km`, which are required, fallbacks | Field list: feature. The locale tabs component: shared | Approved **and** the second form needs it. Until then, forms edit the main field and preserve the maps |
| Money display and input | **[Exists]**, shared: `app/utils/money.ts` (cents in the API, dollars in forms; `formatMinor`, `PRICE_FORMAT` + `UInputNumber`; D34, D68) | Settled: USD, whole cents | Which fields are money: feature. Formatting and parsing: shared | Done (D68) |
| Date/time display | Lists with `createdAt`/`updatedAt`. Availability shows **times of day** as the branch's wall time (D63, D66) | The viewer's zone vs the branch's, format, date-only vs timestamp | Shared formatter once agreed | The second feature displays dates |
| Weekday + time-range inputs | **[Exists]** in Availability: rows of days and one start and end, overnight and a midnight end (D66) | Settled (D63) | Availability-specific | A second feature has weekly times (branch hours, 5.1) |
| Ordering controls | **[Exists]** in Categories (D36): sort mode per type, `useSortable` on `UTable` + keyboard, explicit save. Products (per category) next: no route yet | The request shape; whether ordering is global or per parent/category; how conflicts are handled | Endpoint call: feature. A drag-and-drop list: shared once extracted | Both Categories and Products get ordering |
| Permission helpers | **[Exists]** for admin pages (D240): `permission` route meta, checked by `middleware/auth.global.ts` and the sidebar with `useAuth().can()`; counter branch pages by `branchPermission` and `useCounterSession().can(branchId, …)` | Which role may view and do what; whether the server enforces it (the UI hides, the server must refuse) | The page's permission: its route file. The check and the refusal page: shared | Each new admin page names its permission; per-button hiding once a role can open a page but not act on it |

**Test fixtures** (built 2026-09-26, in `test/e2e/support/mock-api.ts`): `deferred()` (hold a response, release or fail it on demand), `paginatedHandler(rows)` (search + 0-based pagination, rows may be a function), `failures.*` (validation, not found, technical, unauthorized). Unmocked requests fail the test.

---

## 8. Verification recipes and definition of done

Test by **risk**: pick the scenarios that can actually break in this feature, instead of applying every row to every feature. Helpers: `mockApi` (strict: unmocked requests fail the test), `MockFailure`, `failures`, `deferred`, `paginatedHandler`, `pageOf`, `toast`, `gotoViaSidebar`, `beforeUnloadPrevented`, `openTabs`, `gotoHydrated` in [`test/e2e/support/mock-api.ts`](../test/e2e/support/mock-api.ts), and the pitfalls in [progress.md → How to verify](guides/verification.md#how-to-verify).

| Scenario | When | How |
|---|---|---|
| Schema rules, `to<Feature>Form` defaults and edit values | Always | Unit (`app/features/<f>/tests/`) |
| Preserving un-edited fields, and **explicit clearing** of each optional field and relationship | Always for update | Unit |
| List: loading, empty, filtered-empty, load failure + Retry | Every list | e2e |
| Create and edit succeed (the list refreshes, no discard prompt after save) | Always | e2e |
| Save fails: server reason shown, input kept | Always | e2e (`MockFailure`) |
| Double submit / action on a busy row | Features with slow or destructive actions | Unit engine rules exist. e2e with a delayed response |
| Unsaved input; close mid-save + Reopen | Every form. Reopen for forms with long saves | e2e (see `unsaved-changes.test.ts`) |
| Bulk: partial failure, failed stays selected. Stop / Retry failed where the feature adds phases or special rules | Features with bulk actions | e2e + engine unit tests |
| Relationships: picker loads, exclusions, current value not in the options | Features with pickers | e2e |
| Permissions: hidden actions, refused requests | Every feature behind a permission | server route tests + e2e |
| **Real server:** every route's happy path and its permission refusals | Before calling a feature "done" in progress.md | Against `pnpm dev` (and staging once it exists). Record as **real-server** evidence |

**Definition of done** **[Required]**:
- [ ] Plan in `docs/plans/<feature>.md`, with **[Open]** items listed in [open questions](open-questions.md).
- [ ] Structure per §2. The public `index.ts` exports building blocks only.
- [ ] Lists and forms behave per §4–§5. Pickers per §6.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` pass. Run `pnpm build` too when touching config, plugins or modules (e2e also builds).
- [ ] Tests chosen per the table above. For each important test, it was checked to fail when the behavior is removed.
- [ ] Docs: `features.md` (public API), `progress.md` (status plus **evidence level per item**, browser-mock vs server vs real-server kept apart), case tables for new edge cases, `decisions.md` if a decision was made.

---

## 9. Worked example: Categories

How the reference feature maps to this standard, top to bottom. Copy these files' patterns for a new feature; the [full stack recipe](guides/development.md#adding-a-full-stack-feature) gives the order.

**Server** ([server standard](server/README.md)):

| Layer | Categories |
|---|---|
| Table | `menuCategories` in [`menu.schema.ts`](../server/features/menu/menu.schema.ts) (`tenant_id`, `unique(tenant_id, id)` for composite keys, status check); created in [`0003_menu_categories.sql`](../server/db/migrations/sqlite/0003_menu_categories.sql), moved into the cafe by [`0025_menu_tenants.sql`](../server/db/migrations/sqlite/0025_menu_tenants.sql) |
| Contract | [`menu-categories.ts`](../shared/contracts/menu-categories.ts): `adminCategoriesContract` (method, `/c/{slug}/admin/menu/categories…` path, Valibot input and output) and the schemas the app's form reuses; registered as `categories` in [`api.ts`](../shared/contracts/api.ts) |
| Procedures | `adminCategoriesProcedures` in [`menu.procedures.ts`](../server/features/menu/menu.procedures.ts): `.use(admin({ menu: ['write'] }))`, then one service call; loaded by [`server/orpc/router.ts`](../server/orpc/router.ts); permissions listed in `ADMIN_PERMISSIONS` ([`api-contract.test.ts`](../server/tests/api-contract.test.ts)) |
| Service | [`categories.service.ts`](../server/features/menu/categories.service.ts): load with the actor's `tenantId`, check version and state, one batch with `requireOneChange` and `auditStatement`, unique-name and stale errors mapped |
| Repository | [`categories.repository.ts`](../server/features/menu/categories.repository.ts): reads take `tenantId`; writes return statements (`updateAtVersion`); guards as statements (`requireNoChildren`) |
| Errors | [`categories.errors.ts`](../server/features/menu/categories.errors.ts): one factory per code (`categoryChanged()`, `categoryNameTaken(name)`) |
| Tests | [`categories.service.test.ts`](../server/features/menu/tests/categories.service.test.ts) (rules, each error, simultaneous writes); two-cafe isolation in [`menu.tenants.test.ts`](../server/features/menu/tests/menu.tenants.test.ts) |

**App:**

| Standard | Categories |
|---|---|
| Structure | [`app/features/categories/`](../app/features/categories/), route [`app/pages/c/[slug]/admin/categories/index.vue`](../app/pages/c/[slug]/admin/categories/index.vue) |
| Public API | [`index.ts`](../app/features/categories/index.ts): `CategorySelect`, `useCategoryOptions`, `categoriesNavigation`, `categoriesSearch` |
| Behavior | [`useCategories.ts`](../app/features/categories/composables/useCategories.ts): `useCategoryMutations` (create keyed by parent and name, update/archive/restore by id with a shared `lock`, `invalidate: ['categories', 'products']`, batch archive with sub-categories first, reorder one level per request), `isBusy`; [`useCategoryTree.ts`](../app/features/categories/composables/useCategoryTree.ts): the tree, filters and ordering |
| Form rules + mapping | [`category-form.ts`](../app/features/categories/schemas/category-form.ts) (create and update bodies, `version`, `null` makes it a main category), tests in [`category-form.test.ts`](../app/features/categories/tests/category-form.test.ts) |
| Form | [`CategoryFormModal.vue`](../app/features/categories/components/CategoryFormModal.vue): unsaved guard, Reopen draft, Ctrl/⌘+Enter |
| List | [`CategoryListPage.vue`](../app/features/categories/components/CategoryListPage.vue) |
| Picker | [`CategorySelect.vue`](../app/features/categories/components/CategorySelect.vue) + [`useCategoryOptions.ts`](../app/features/categories/composables/useCategoryOptions.ts) |
| Tests | Unit tests in [`app/features/categories/tests/`](../app/features/categories/tests/) (form mapping, tree, sort, display); [`test/e2e/categories.test.ts`](../test/e2e/categories.test.ts), plus shared-behavior e2e on Categories (`list-page`, `unsaved-changes`, `shortcuts`, `freshness`) |
| Calls | `apiClient.admin.categories.*` inside `useApiQuery` / `useMutation` (no `$fetch`, no hand-written paths) |
| Docs | [Feature reference](reference/features.md#categories), the assistant's [help page](../server/features/assistant/help/categories.md), the tester page [`02.menu-libraries.md`](../tester-docs/content/3.areas/02.menu-libraries.md) (D295) |

**Gaps against this standard:**
- (none since 3.8b part 3: it runs on the new menu API, D69.)
- There is no plan document, because the feature predates this standard.

## Patterns from earlier features

Worth reusing (from Schedules, built on the former Spring API: [plans/schedules.md](plans/schedules.md), historical):
- **Bulk action with ineligible rows:** only eligible rows are sent, the confirmation says how many were kept, and the kept rows stay selected.
- **Detail for read-only relations:** when the list doesn't carry a relation (a schedule's menu items), the form loads the detail and shows it read-only; the save never sends it.
- **Refused by the server, explained in the UI:** a 409 with a feature code (`SCHEDULE_IN_USE` then; today e.g. `CATEGORY_HAS_HISTORY` on deleting a category) is shown as the toast description; the row stays.
