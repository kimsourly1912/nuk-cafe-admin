# Architecture & conventions

← [Server standard](./README.md)

- [Shape of the system](#shape-of-the-system)
- [Surfaces and routes](#surfaces-and-routes)
- [Features](#features): layout, the layers inside a feature, rules
- [Imports and aliases](#imports-and-aliases)
- [Anatomy of a route](#anatomy-of-a-route)
- [Conventions](#conventions): ids, money, time, naming, responses, lists
- [Writing data](#writing-data): versions, archiving, atomic writes, idempotency, audit
- [Errors](#errors)
- [Validation](#validation)
- [Side effects](#side-effects)
- [Tests](#tests)

---

## Shape of the system

One Nuxt 4 app, deployed as one Cloudflare Worker:

```
Browser ──► Nuxt app (customer site · /admin · /counter)
              │  same origin, one session cookie
              ▼
           Nitro /api  ──► Better Auth (/api/auth)
              │
              ├──► features ──────► D1 (NuxtHub db, Drizzle)
              │                   ──► R2 (NuxtHub blob)
              └──► Email Sending (email), after the write has committed
```

- The server owns every rule: prices, availability, order state, points, voucher use, permissions. A client asks; it never decides.
- **Rendering (D45, D95):** the public customer pages are server-rendered (fast first load, visible to search engines); the admin, the counter and the platform console are single-page apps, and so are the pages that need the customer's own browser or session (a table's QR link, Review order, Your orders). `routeRules` in `nuxt.config.ts` sets it per route (`ssr: false`). While rendering, the app calls the API in-process (`useRequestFetch`).
- **Paths (D93, D141, D221):** a cafe's pages live under its address: `/c/<slug>` is its menu, `/c/<slug>/admin/…` its admin and `/c/<slug>/counter/…` its counter. Outside a cafe, `/` is the platform's page, `/table/<token>` a table's QR code, `/platform/**` the console, and the account pages and `/cafes` belong to the account.
- There is no public API for outside clients yet. The API contract (D291) prepares one: endpoints declared once, with an OpenAPI document (development only for now). Who may call from outside, how they authenticate and how the API is versioned are owner decisions in the [API contract plan](../plans/api-contract.md#outside-apps-owner-decisions-needed).

## Surfaces and routes

Endpoints are procedures of the API contract (D291, below; the few that stay file routes are listed in the [plan](../plans/api-contract.md), and lint refuses any other file under `server/api`), **unversioned** (the apps deploy together with the server). **A cafe's endpoints live under its address** (D140): `/api/c/<slug>/<surface>/…` (`/c/{slug}/…` in a contract path). The path names the tenant; `requireTenant` (or an access helper, which calls it) loads it from the slug (unknown 404, paused 403 `TENANT_SUSPENDED` except the routes that finish its orders, D323; a former address gets a 307 to the current one from `error-handler.ts`, D319) and the helper checks the caller may act there. No route takes a tenant from a body or query. The segment after the address is the **surface**: who calls it and what they may do. Shorthand in these docs and the app: `/api/admin/…` means `/api/c/<slug>/admin/…` (the app's client adds the address).

| Surface | Caller | Auth | Examples |
|---|---|---|---|
| `/api/account/providers` (platform) | anyone | none; no-store, public rate limit | current configured Google availability; boolean only, no credentials or tenant data (D260) |
| `/api/auth/**` (platform) | anyone | Better Auth owns it | sign-up, sign-in, sign-out, verify email, reset password |
| `/api/tables/{token}` (platform) | anyone | none; read-only | a scanned table QR: the table, branch and cafe (D140; a printed code names no cafe) |
| `/api/cafes/{slug}` (platform) | anyone | none; read-only | a cafe's name, logo and status, paused cafes too (D143): the account pages have no cafe in their address, and a paused cafe's page names it. A former address gets the 307 too |
| `/api/me/cafes` (platform) | a signed-in account | session; its own memberships only | the cafes the account works in and the workspaces it may open there (D144): Your cafes and the switcher |
| `/api/health` (platform) | the deploy's smoke check, the watchdog | none | 200 when the database answers; says when it is over 6 or 8 GB (D322); the answer is reused for 10 seconds per Worker instance (D327) |
| `/api/client-errors` (platform) | any page of the app | none, same-origin (origin check), dedicated per-address rate limit | `POST` an allowlisted browser diagnostic for one "Browser error" line in Workers Logs (D149) |
| `/api/password-ranges/{prefix}` (platform) | the new-password checklist, any page (sign-up has no session) | none; read-only, rate limited like the public API | `GET` the leaked-password list for a SHA-1 prefix of 5 hex characters, from Have I Been Pwned (D210): `{ suffixes }`, kept a day in the browser; 503 `PASSWORD_CHECK_UNAVAILABLE` when the service doesn't answer. Never sees a password |
| `/api/platform/**` (platform) | a super admin (`superadmin` on the user) | session + platform role (`requirePlatformPermission`) | the platform console (D142): `GET/POST …/platform/tenants`, `GET …/platform/tenants/counts` (the status tabs), `GET …/platform/overview` (counts only), `…/platform/health` (System health: counts and dates, never a secret, D192), `POST …/tenants/{id}/support/open` and `/close` (a support visit with a fresh code, D193) and `…/platform/activity` (the platform's own audit rows, `PLATFORM_ACTIONS`, D191), `POST …/platform/tenants/{id}/suspend`, `/resume`, `/slug`, `PUT …/tenants/{id}/plan` (D328), `POST …/tenants/{id}/owners`, `…/owners/{userId}/remove`, `…/owners/{userId}/transfer` and `PUT …/tenants/{id}/notes` (a cafe's owners and internal notes, D189), `GET …/platform/owner-candidates?search=` and `…/owner-candidates/{userId}` (the registered accounts a new cafe can be given to, a bounded search, D185), `GET …/platform/accounts` and `…/accounts/{userId}`, `POST …/accounts/{userId}/ban`, `/unban`, `/sign-out`, `/temporary-password` (the console's Accounts, D187), `GET …/platform/slug-availability?slug=` (is an address free, advisory, D185); never a cafe's menu, orders or customers |
| `/api/c/<slug>/public/**` | anyone | none; read-only | `GET …/public/menu`, `GET …/public/branches`, `POST …/public/checkout/quote` (a read: a POST only because the lines don't fit a query string, D98) |
| `/api/c/<slug>/shop/**` | signed-in customer or guest (D156) | session | `GET …/shop/me`, `POST …/shop/orders` (with `Idempotency-Key`), `GET …/shop/orders/{id}` (own orders only, D99) |
| `/api/c/<slug>/counter/{branchId}/**` | the cafe's branch `manager` / `staff`, or an owner | session + branch membership | `POST …/counter/{branchId}/orders/{orderId}/ready` |
| `/api/c/<slug>/admin/**` | the cafe's `owner` | session + tenant role | `PATCH …/admin/menu/items/{itemId}` |
| `/api/webhooks/**` (platform) | external services | signature, no session | `POST /api/webhooks/telegram` |

Rules:
- **Resources are plural nouns, kebab-case:** `/api/admin/menu/items`, `/api/admin/menu/option-sets`. Nest only for ownership (`/menu/items/{itemId}/variations`), at most two levels.
- **CRUD maps to methods:** `GET` list/read, `POST` create, `PATCH` partial update, `DELETE` archive-or-delete (see [Archiving](#archiving)).
- **Business actions are sub-resources with `POST`**, named with a verb: `/orders/{orderId}/ready`, `/complete`, `/cancel`, `/tables/{tableId}/rotate-qr`. Never change state through `PATCH status`.
- The branch in `/api/counter/{branchId}` comes from the path and is checked against the caller's membership. It is never read from a body field or trusted from the session alone.
- **Served by the API contract (D291):** account, platform and cafe feature APIs are declared in `shared/contracts/api.ts` and implemented in `<feature>.procedures.ts`. See the [file-route exceptions](../plans/api-contract.md#steps) for auth, webhooks, streaming, uploads and infrastructure.
- The few remaining file routes mirror the URL (`server/api/c/[slug]/admin/media/index.post.ts`). `server/tests/routes.test.ts` checks every file route under `c/[slug]` resolves the cafe and every admin file route checks access; `server/tests/api-contract.test.ts` checks the same for procedures and that nothing outside a cafe's address acts in one.

## Features

Server code is organized **by feature** (one business area each), like the app's `app/features/`.

```
server/
├── features/
│   ├── identity/      # Better Auth glue, accounts, roles and permissions, staff, guests, erasure
│   ├── tenants/       # cafes, cafe requests, the console's activity and health
│   ├── plans/         # each cafe's plan and what applies now (D328); imports only platform
│   ├── branches/      # branches, dining tables, QR tokens, the shop layout and its looks
│   ├── menu/          # categories, items, options, add-ons, availability, sold-out, promotions, the public menu
│   ├── media/         # uploads to R2, asset lifecycle
│   ├── customers/     # customer profiles
│   ├── orders/        # checkout, order state, counter payments, KHQR and its recovery, refunds
│   ├── stamps/        # the stamp card: settings, cards, free drinks and the statements orders put in their batches (D346)
│   ├── notifications/ # Telegram chats, alerts, reports and their delivery
│   ├── marketing/     # channels and promotion posts
│   ├── assistant/     # the admin's AI help
│   ├── support/       # platform support visits (D193)
│   ├── sample-data/   # test menus for local and staging
│   └── platform/      # audit events, idempotency keys, outbox, job runs
├── orpc/              # the API contract's server: base middlewares (admin(), branch(), …), router, OpenAPI
├── api/               # file routes only for the exceptions the contract plan lists; api/[...].ts answers unknown paths with 404
├── routes/            # non-API files: media delivery, web app manifests
├── plugins/           # Nitro plugins: shared-page.ts, one cached render for every link to a cafe's menu (D321), /, /terms and /privacy
├── tasks/             # scheduled jobs (Nitro tasks)
├── middleware/        # 00.request-id.ts, 05.foreign-paths.ts, 06.error-tracking-policy.ts, 07.auth-methods.ts, 10.origin-check.ts, 20.rate-limit.ts, 25.trailing-slash.ts, 31.cafe-pages.ts (file-name order)
├── utils/             # shared glue (auto-imported in routes; imported explicitly in features)
├── tests/             # tests of the shared utils and the contract; tests/support: the SQLite test harness
└── error-handler.ts   # the /api error responses (registered in nuxt.config.ts)
shared/contracts/      # the API contract (api.ts) and each domain's endpoints, schemas and enums (Valibot), shared with the app
```

### Inside a feature

```
server/features/<feature>/
├── index.ts                  # PUBLIC API: what other features may use
├── <feature>.procedures.ts   # transport: implements the contract's endpoints (D291), checks access, calls the service
├── <feature>.schema.ts       # Drizzle tables (registered with NuxtHub via the hub:db:schema:extend hook)
├── <feature>.types.ts        # domain types: records, results, command inputs
├── <feature>.repository.ts   # all database access for this feature's tables
├── <feature>.service.ts      # business rules and orchestration (the use cases)
├── <feature>.errors.ts       # this feature's error codes and error factories
├── <feature>.rules.ts        # optional: pure rules (calculations, state machines), no I/O
├── <feature>.mappers.ts      # optional: record → response shape, when it isn't trivial
└── tests/
    ├── <feature>.service.test.ts   # against SQLite built from the migrations (server project)
    ├── <feature>.tenants.test.ts   # two-cafe isolation: nothing reads or changes another cafe's rows
    └── <feature>.rules.test.ts     # pure rules (unit project)
```

The endpoint itself is declared outside the feature, in `shared/contracts/<domain>.ts`, and added to `apiContract` (`shared/contracts/api.ts`); the procedures file is loaded lazily from `server/orpc/router.ts`. See [Anatomy of a route](#anatomy-of-a-route). The [worked example](../feature-standard.md#9-worked-example-categories) links every file of a real feature.

A big feature splits each layer **by aggregate**, with the same suffixes: `menu/items.repository.ts`, `menu/items.service.ts`, `menu/categories.service.ts`, … Split when a file passes about 300 lines or mixes two aggregates. `index.ts` stays the only entry point.

| Layer | Does | Must not |
|---|---|---|
| **`index.ts`** | Re-exports the service functions and types that procedures and other features may use | Export the repository, the schema or anything internal |
| **`*.procedures.ts`** | Implements the contract's endpoints: `.use(admin({ menu: ['write'] }))` (or `branch(…)`, `publicCafe()`, …) for access, then **one service call** with `context.actor` and the validated input | Contain rules, SQL or more than one service call; read a tenant from the body (it comes from the path through the middleware) |
| **`*.types.ts`** | Domain types: records (`CategoryRow`), results returned to procedures (`MenuCategory`), command inputs (usually inferred from `shared/contracts`), the `Actor` it receives | Import Drizzle table objects into types the app sees |
| **`*.schema.ts`** | Drizzle tables, indexes, checks, foreign keys for **this feature's** tables | Define another feature's tables |
| **`*.repository.ts`** | Every query of this feature's tables. **Reads** run and return typed records. **Writes** return **batch statements** (not executed), so the service can combine them with guards, audit and other features' statements into one atomic `db.batch`. Written as the [repository standard](./repositories.md) says (D194) | Contain business rules, throw business errors, call other features, or know about HTTP |
| **`*.service.ts`** | The use cases (`updateCategory`, `archiveCategory`): load via repositories, apply rules, check state and versions, build the batch (with guards, audit, idempotency), run it, map the result | Write SQL or touch tables directly; read `event`, headers or cookies |
| **`*.errors.ts`** | Error codes of this feature and small factories (`categoryChanged()`) that call `apiError` with the right status and a user-safe message | Hold messages in routes or services inline |
| **`*.rules.ts`** | Pure functions: calculations, validations across fields, state machines | Do I/O |
| **`*.mappers.ts`** | Turn records into response shapes (never return raw rows) | Query anything |

Dependencies point one way: **contract → procedure → service → repository → schema**. Types are used by all of them, errors by all but the repository. Lint (`eslint.config.mjs`) refuses these imports, type-only ones included: Drizzle, a schema or `hub:db` in a service or procedure; a repository in a procedure; a service, procedure, errors file or `h3` in a repository.

### Rules

1. **Procedures (and the few file routes) call a feature's service, nothing else.** No SQL, rule or cross-table write in a procedure or route file.
2. **Only a feature's repository writes its tables.** Services never write SQL. Another feature's repository may only **read** a few listed columns in a join (who did something, a branch's scope, a cafe's address), imported from `server/db/tables.ts` ([repositories.md → Other features' tables](./repositories.md#other-features-tables), D194); everything else goes through the owner's `index.ts`.
3. **Features talk through `index.ts` only.** `orders` reads the current menu through `getPublicMenu` from `#server/features/menu`, never its repository. A write that spans features stays atomic: the owner of the action asks the other feature for its statements and runs them in its own `db.batch`. Checkout gets `captureCheckoutMenuGuard(...)` from `menu` (a statement that fails if the menu changed since the quote), and every feature gets `auditStatement(...)` from `platform`.
4. **Services and repositories take `db` as their first parameter and use explicit imports** (no Nitro auto-imports), so tests run them against SQLite directly.
5. **Nothing in a feature knows about HTTP** except by throwing errors from `*.errors.ts`. The `actor` comes in as a parameter.
6. **Every file carries its feature's name** (`categories.service.ts`, not `service.ts`), so editor tabs, stack traces and search results are unambiguous.

### Example

The Categories update, trimmed from the real files (moving between levels and availability links left out). Every read and write names the cafe (`tenantId` from the actor, never from the body), the write is one batch with its version guard and audit, and a failed guard becomes the feature's own error.

```ts
// server/features/menu/menu.procedures.ts: access, then one service call
update: api.admin.categories.update
  .use(admin({ menu: ['write'] }))
  .handler(({ context, input: { slug: _s, categoryId: _c, ...input } }) =>
    updateCategory(useDb(), context.actor, categoryIdOf(context.event), input)),

// server/features/menu/categories.repository.ts: reads run, writes return statements
export function findCategory(db: Db, tenantId: string, id: string): Promise<CategoryRow | undefined> { … }
/** Changes one category if it's still at `version`; follow it with `requireOneChange`. */
export function updateCategoryStatement(db: Db, tenantId: string, id: string, version: number, changes: Partial<…>, now: Date): Statement {
  return updateAtVersion(db, menuCategories, { tenantId, id, version }, { ...changes, updatedAt: now })
}

// server/features/menu/categories.service.ts: rules, then one atomic batch
export async function updateCategory(db: Db, actor: Actor, id: string, input: UpdateCategoryInput): Promise<MenuCategory> {
  const { tenantId } = actor
  const current = await repo.findCategory(db, tenantId, id)
  if (!current) throw categoryNotFound()
  if (current.version !== input.version) throw categoryChanged()
  if (current.status === 'archived') throw categoryArchived()

  const changes = { …only the fields the input names… }
  await runCategoryBatch(db, [
    repo.updateCategoryStatement(db, tenantId, id, input.version, changes, new Date()),
    requireOneChange(db),                                   // changed meanwhile → nothing applies
    audit(db, actor, 'update', id, { fields: Object.keys(changes) }),
  ], input.name ?? current.name, () => categoryChanged())  // unique name → 409 CATEGORY_NAME_TAKEN
  return loadCategory(db, tenantId, id)
}
```

## Imports and aliases

Nuxt 4 documents [`#server`](https://nuxt.com/docs/4.x/directory-structure/server#import-aliases) for `server/` and [`#shared`](https://nuxt.com/docs/4.x/directory-structure/shared) for `shared/`. Relative imports are valid Nuxt; the following stricter rules are **our project convention**, enforced by ESLint:

| Target | Import |
|---|---|
| Server utility or another server directory | `#server/utils/batch`, `#server/tests/support/db` |
| Another feature's public API | `#server/features/platform` (its `index.ts`) |
| Shared contract or pure utility | `#shared/contracts/orders` |
| Sibling file in the same directory | `./orders.repository` (allowed, including barrel exports) |
| Parent directory, including in tests | Use `#server/` or `#shared/`; never `../`, `../../`, or `~~/server/` |

Use these aliases for value imports, type imports, re-exports and dynamic imports. Aliases do not bypass feature boundaries: production code reaches another feature only through its public `index.ts`. Feature tests and evaluations may import internals to verify rules and database invariants.

Features keep explicit imports so plain Node tests do not depend on Nitro auto-imports. `vitest.config.ts` mirrors `#server` and `#shared` for those projects; Nuxt supplies them for the app and server build. Do not override generated TypeScript paths or define duplicate aliases in `nuxt.config.ts`. `~/` and `@/` target the app source directory in Nuxt 4, not `server/`.

**Build-time exception (D47):** `server/auth.config.ts` imports `#server/features/identity/identity.auth` directly because Better Auth loads it before the generated database schema exists. Keep this exception and the lazy customer-profile import; do not replace either with an eager import through the identity barrel.

## Anatomy of a route

New endpoints are **contract procedures** (the second example). The first shows the file-route shape kept only for the exceptions in the [plan](../plans/api-contract.md#steps) (uploads, a photo's source, the assistant's stream); do not add a file route for anything else.

```ts
// Shape only: this endpoint is a contract procedure today.
// server/api/c/[slug]/admin/menu/items/[itemId].patch.ts
import { updateItemInput } from '#shared/contracts/menu'
import { menu } from '#server/features/menu'

export default defineEventHandler(async (event) => {
  const actor = await requirePermission(event, { menu: ['write'] })   // 1. who, allowed?
  const itemId = readIdParam(event, 'itemId', 'The menu item')         // 2. validate params,
  const input = await readValidBody(event, updateItemInput)            //    body, query
  return menu.updateItem(useDb(), actor, itemId, input)                // 3. one service call
})
```

The return value is the response body. That's the shape of the file routes that remain (uploads, a photo's source, the assistant's stream); every other endpoint is a contract procedure:

**A contract procedure (D291, new endpoints and migrated domains).** The endpoint is declared once in `shared/contracts/<domain>.ts` and added to `apiContract` (`shared/contracts/api.ts`); the feature implements it in `server/features/<feature>/<feature>.procedures.ts`, loaded lazily from `server/orpc/router.ts`. The same three steps, with the input already validated against the contract (path parameters override body fields):

```ts
// shared/contracts/cafe.ts
export const cafeContract = {
  update: oc.route({ method: 'PATCH', path: '/c/{slug}/admin/cafe' })
    .input(v.object({ slug: cafeSlugParam, ...updateCafeSchema.entries }))
    .output(cafeSettingsSchema),
}

// server/features/tenants/tenants.procedures.ts
export default api.admin.cafe.router({
  update: api.admin.cafe.update
    .use(admin({ settings: ['manage'] }))                               // 1. who, allowed?
    .handler(({ context, input }) => {                                  // 2. input validated
      const { slug: _slug, ...changes } = input
      return updateCafeSettings(useDb(), context.actor, changes)        // 3. one service call
    }),
})
```

Errors are thrown as today (`apiError`, `notFound`, `versionConflict`) and answered by `server/error-handler.ts` in the usual body. Output is validated against the contract: an unknown key is dropped and a wrong shape answers 500. `server/tests/api-contract.test.ts` checks that no file route shadows a procedure, that a cafe's procedures live under `/c/{slug}/`, and that every admin handler uses `admin(…)` with the permission listed for it in `ADMIN_PERMISSIONS` (add a new admin procedure there).

- Use `optionalEnumParam(choices)` for query filters whose blank value means absent. The choices and the blank value appear in OpenAPI. Use `pageQuerySchema` for pagination and `deleteAtVersion` for versioned deletes. OpenAPI shows the bounds, defaults and requiredness from these helpers. On the wire, supplied integer values must be digit strings and blank values are rejected.
- **A delete** takes its version as `?version=` (a DELETE has no body on Workers, D200): `inputStructure: 'detailed'`, `.input(deleteAtVersion({ slug: cafeSlugParam, lookId: pathIdParam }))`, `successStatus: 204`, `.output(v.undefined())`; the handler reads `input.query.version`. The app passes it flat: `apiClient.admin.looks.delete({ lookId, version })`. Deleting a child that shares its parent's version (an option value, an add-on) answers the parent instead (200, no `successStatus`, `.output(optionSetSchema)`), so the form goes on at the new version; add it to `ANSWERS_PARENT` in `api-contract.test.ts`.
- **A body with checks across fields** (`v.pipe(v.strictObject(…), v.check(…))`) gets the path's parameters with `withPathPipe(params, schema)`; a plain object with `withPath`.
- **A text file the browser saves** (a report's CSV): `outputStructure: 'detailed'` and `.output(textFileDownload('text/csv; charset=utf-8'))`; the handler answers `{ headers: { 'content-disposition': 'attachment; filename="…"', 'cache-control': 'no-store' }, body: new File([text], filename, { type }) }`. oRPC sends the file's bytes with its type and keeps that `content-disposition` (D291 A4b). The app's client gets the text.
- **Telegram's actions** (`requireTelegram`): `.use(telegram())` before `.use(admin(…))`, so without a bot on the server they are 404 for every signed-in caller.
- **A body over 64 KB** (a whole shop layout): add the procedure to `LARGE_BODIES` in `server/orpc/bridge.ts` with its limit (the body is read before oRPC routes the request), and to `workerBodyLimit` if the Worker's own limit is lower.

App code calls contract operations through [`apiClient`](../reference/data-fetching.md#apiclient) and the allowed direct file routes through [`apiFetch`](../reference/data-fetching.md#apifetch). Use `ofetch` for external services and Better Auth calls that use its own response handling. Nitro's `$fetch` types its address against the full route tree and hits TS2589 at this app's size (D273, step 3a).

In development, `/api/docs` renders Scalar from `/api/openapi.json`. The generator documents the session gates from `shared/api-session-rules.ts`. Protected requests made from Scalar use the browser's same-origin Better Auth session and pass the normal server permissions. Every operation describes the shared error envelope as its default response. Add known operation-specific errors with `.errors()` and test any extra success responses described with the route's `spec`. For saved layouts, `documentedOutput` describes the response shape while passing stored output through unchanged.

## Conventions

| Topic | Rule |
|---|---|
| **Ids** | **UUID v7** for our tables (time-ordered: good indexes, "newest first" for free), generated in the app. Better Auth tables keep Better Auth's ids. Ids are opaque to clients: never parse them. |
| **Money** | Integer **minor units** (`priceMinor`, `totalMinor`) + a currency code (`USD`). Never floats. Rounding happens in named places (the pricing rules) with a documented rule. |
| **Instants** | Stored as UTC milliseconds; sent as ISO 8601 strings (`2026-09-27T08:30:00.000Z`). |
| **Local times** | Opening hours and availability are **minutes after midnight + the branch's IANA timezone**. The "business day" (pickup numbers, reports) is computed in the branch timezone. |
| **Names** | Tables `snake_case` plural (`menu_items`); columns `snake_case` in SQL, `camelCase` in TypeScript and JSON (Drizzle `casing: 'snake_case'`). Enum values are lower `snake_case` strings (`dine_in`, `paid_at_counter`) with a `CHECK`. |
| **Booleans** | Named as facts: `isDefault`, `soldOut`. Never a nullable boolean. |
| **Responses** | The resource itself, no envelope. Nullable fields are always present (`null`, not missing). Never return a raw database row: map it to the response shape so internal columns can't leak. |
| **Lists** | `?page=1&pageSize=20` (max 100) → `{ items, page, pageSize, total, totalPages }` (`pageQuerySchema`, `pageSchema` in `shared/contracts/common.ts`). Every paged list uses it, orders history included. **Every new list is paged or has a written maximum**: a constant in its contract, and a guard in the create's batch (`requireAtMost`, as `MAX_BRANCHES` does). Load a list whole only when it has that maximum. An older list that loads whole is not a pattern to copy. Not built: cursor feeds (`?cursor=…` → `nextCursor`); add one only when a list outgrows page numbers. |
| **Filters** | Query parameters named after fields (`?status=active&categoryId=…`); `search` for text search; `sort` names a column from the contract's list (`sort=placed`) with a separate `direction`. Unknown query parameters are dropped (query schemas are not strict); write bodies reject them. |

## Writing data

### Versions (optimistic concurrency)

Every editable record has `version`. An edit sends the version it read; the write applies only if it still matches, otherwise **409 `VERSION_CONFLICT`** and nothing changes. The UI shows "changed by someone else, reload". Status-changing actions (ready, complete…) also check the current state in the same conditional write.

`server/tests/api-contract.test.ts` checks that every write to an existing record requires the version, or is listed there with a reason. Review still checks that the service compares it, and that a listed reason stays true.

### Archiving

- Business records (menu items, categories, option sets, add-on groups, voucher templates, tables, staff access) are **archived**: `status = 'archived'` (or `archived_at`), hidden from lists and pickers by default, kept for history and reports, restorable.
- **Delete permanently** only while a record has no history (D200): nothing that must stay explainable refers to it (an order line, a promotion, a ledger), checked inside the delete statement, since order lines name menu records without foreign keys. Also for privacy erasure (customers, see security.md). Archive stays the bin: there's no recycle-bin page and no `deleted` state.
- **Never deleted:** orders and their lines, payments, ledgers, voucher redemptions, audit events. Corrections are new records (reversals).
- Archive and Delete permanently are separate actions. `DELETE` on a resource deletes it (204) or refuses (409 with the reason, e.g. `ITEM_HAS_HISTORY`); it never archives. **A `DELETE` names its version in the query** (`?version=`, `deleteVersionQuerySchema`), never in a body: Nitro 2 on Cloudflare Workers forwards a body only for POST, PUT and PATCH, so a body works on Node and is empty when deployed (D200). `server/tests/routes.test.ts` refuses a `*.delete.ts` that reads one. Lists say what blocks each record (`deleteBlocker`), so the UI can explain a disabled action.

### Atomic writes

D1 has no interactive transactions. A write that touches several rows is **one `db.batch([...])`**, which is all-or-nothing:
- Statements that must only apply if a check still holds are guarded: `requireOneChange` after a conditional `UPDATE … WHERE version = ?`, `requireCount` for set checks. `runBatch(db, statements, onStale)` runs the batch and turns a guard failure into the feature's conflict error (`server/utils/batch.ts`).
- Reads for validation happen before the batch; the guard catches anything that changed in between. Checkout (D257) captures menu/branch aggregate snapshots before validation, compares them in the order batch, and checks database time at its final statement; [reliability contract](../reference/server-reliability.md#checkout-validation-at-commit-d257).
- **D1 binds at most 100 parameters per statement** (D62). A list that can grow never goes into one statement: reads by a list of ids use `readInChunks`, multi-row inserts use `insertPieces(table, rows)`, and `IN` lists in updates and guards use `chunk(ids)`, one statement per piece in the same batch. The test database enforces the same limit, and `server/tests/d1-limits.test.ts` runs every such write and read at the largest size the contracts allow: add a case there for every new list.
- **D1 refuses a `LIKE`/`GLOB` pattern over 50 bytes** (D183). A search is never a `like` pattern: use `containsText(column, search)` (`instr`: literal, ASCII case-insensitive, no length limit of its own; it ignores U+200B and U+FEFF on both sides, D338). The test database refuses a long text bound beside `like`/`glob`, and `server/tests/d1-search.test.ts` runs the searches on real D1 (workerd); add a case there for a new search. It scans, as `like '%…%'` did.
- **Batch read columns must have unique SQL output names** (D170). D1 returns object rows and collapses repeated names before Drizzle maps them; libsql's array results can hide the defect. Explicitly alias duplicate columns in joined batch selections, preserve decoders, and test populated D1 result mapping. See [counter reads and batch columns](../reference/server-reliability.md#fresh-counter-reads-and-d1-batch-columns).

### Idempotency

Actions where a retry must never apply twice (placing an order, recording a payment, redeeming a voucher, exchanging points, awarding points), and creating a menu item, promotion, table or branch, take an **`Idempotency-Key` header** (a UUID the client generates per user action):
- First call: the key, a hash of the request and the result are stored in the same batch as the action.
- Same key, same request: the stored result is returned (HTTP 200, same body).
- Same key, different request: **422 `IDEMPOTENCY_MISMATCH`**.
- Keys expire after 24 hours (a scheduled task removes them).
- A key belongs to its tenant, actor and operation (`IdempotencyScope`, D139): the same key in another cafe is another action.

Two cases don't store the response as is (D318):
- **It holds a secret shown once** (`POST …/admin/staff`): what is stored names the account, never its temporary password; the replay answers `passwordLost: true`.
- **It belongs to no cafe yet, or is the platform's action** (`POST /api/platform/tenants`, `POST …/tenants/{id}/owners`, `…/owners/{userId}/transfer`, `POST /api/me/cafe-requests`): stored keys are a cafe's, so the action's audit entry holds hashes of the key and the request. `creationMark`, `findCreation` and `requireFirstCreation` (the `platform` feature) write it, look it up for that account only, and guard the batch.

Declare the contract route with `idempotent(...)` to require the key in the typed client and OpenAPI. Keep `.use(idempotencyKey())` after the access check. That middleware checks the UUID and normalizes it before input validation and the service call.

How (the `platform` feature, D50):

```ts
// route
const actor = await requireCustomer(event)
const key = readIdempotencyKey(event)                  // 400 when missing or not a UUID
const input = await readValidBody(event, placeOrderSchema)
return orders.placeOrder(useDb(), actor, input, key)

// service
const { response } = await withIdempotency(db, { actorId: actor.userId, operation: 'orders.place', key }, input, async () => ({
  statements: [/* the action's statements, guards, audit, outbox */],
  response: order,                                     // JSON; stored and returned as is on a replay
}), { onStale: () => orderChanged() })
```

- The key is stored **in the same batch** as the action. A replay returns the stored response and doesn't call `work()`. Two identical requests at once: the second batch fails on the key's unique index, changes nothing, and replays the first.
- `request` is compared as canonical JSON (key order and `undefined` fields don't matter); pass the validated input plus path ids.
- The response must be computable before the batch runs: generate ids up front (`newId()`).

When an action calls an external service, first commit its request key and durable work record. Keep the network call outside the `withIdempotency` builder. Manual Telegram reports (D287) claim the delivery before sending and keep an uncertain claim fenced against replay.

Internal awards (points on completion) use a deterministic key (`earn:order:{orderId}`) with a unique index, so they can't double-apply even without a header.

### Audit

Every privileged write (admin and counter surfaces, role changes, points adjustments, refunds) adds an `audit_events` row **in the same batch**: actor, action (`menu.item.update`), target, branch, safe metadata (field names changed, never secrets or full personal data).

`platform.auditStatement(db, actor, { action, targetType, targetId, branchId?, metadata? })` returns the statement. The access helpers' actor carries the request id, so the row leads to the request's log lines; `{ userId: null }` is the system (seed task, scheduled jobs).

## Errors

Nuxt/h3's standard error shape, with our code:

```json
HTTP 409
{
  "statusCode": 409,
  "message": "This item was changed by someone else. Reload it and try again.",
  "data": { "code": "VERSION_CONFLICT", "message": "This item was changed by someone else. Reload it and try again.", "requestId": "…" }
}
```

- Throw `apiError(status, code, message, { fieldErrors })`. `fieldErrors` maps a field path (`variations.0.priceMinor`) to messages; build it with `groupFieldErrors` (`validation.ts`), since callers name the fields.
- **4xx messages are written for the user** and are shown as they are. **5xx never carry details**: the error handler replaces the message and logs the cause with the request id.
- Codes are `UPPER_SNAKE`, defined in the feature's `*.errors.ts` (shared codes in `server/utils/errors.ts`), and documented with their status.
- Declare recoverable errors in the contract with `.errors({ CODE: { status, message } })`. The OpenAPI generator uses these as examples of the HTTP body and accepts other codes that share a status. Use `apiError` for the actual business failure so the existing error handler preserves its code and redacts 5xx details.

| Status | When | Shared codes |
|---|---|---|
| 400 | Invalid input | `VALIDATION_FAILED` |
| 401 | No session | `UNAUTHENTICATED` |
| 403 | Signed in, not allowed; write from another origin | `FORBIDDEN`, `PASSWORD_CHANGE_REQUIRED`, `CONFIRMATION_REQUIRED` (the password again first, D246), `PLAN_REQUIRED` (the cafe's plan doesn't include it; `plan` in the body says what, D328), `BRANCH_LOCKED`, `STAFF_LOCKED` (over the plan's limits; a customer's order at a locked branch is 409 `BRANCH_LOCKED`) |
| 404 | Not found, or not visible to this caller | `NOT_FOUND` |
| 405 | An HTTP method the API doesn't use (`TRACE`), at `/api/auth` too | `NOT_FOUND` |
| 409 | Stale version, wrong state, still in use | `VERSION_CONFLICT`, `INVALID_STATE`, feature codes (`GUEST_ORDERS_FULL`, `EMAIL_NOT_CONFIRMED`: too many unpaid orders without a confirmed email at the branch, D327, D333) |
| 413 / 415 | Upload too large / wrong type | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA` |
| 422 | Understood but refused by a business rule | `IDEMPOTENCY_MISMATCH`, feature codes (`SELECTION_RULES`, `MEDIA_NOT_AVAILABLE`) |
| 429 | Rate limited | `RATE_LIMITED`, `DAILY_LIMIT_REACHED` (resets at midnight, no `Retry-After`; D325) |
| 5xx | Our fault | `INTERNAL` |

A record another branch or customer owns is **404**, not 403: don't confirm it exists.

## Validation

- Every input is validated with **Valibot** before any logic: body, route params and query. Schemas that the app also needs (forms, enums) live in `shared/contracts/<domain>.ts`; server-only ones stay in the feature (`*.types.ts`).
- Objects are **strict** (unknown keys rejected) on writes. Strings are trimmed and length-bounded; numbers bounded; arrays bounded. `server/tests/api-contract.limits.test.ts` checks that every list and text in a request has a maximum or a listed reason; review still checks that the number is right, and that numbers are bounded.
- `readValidBody(event, schema)` counts received bytes before JSON parsing (not just `Content-Length`). The Cloudflare entry enforces the cap before Nitro buffers the request. Multipart uploads use `readLimitedMultipart` to count the complete envelope. Failures become `400 VALIDATION_FAILED` with `fieldErrors`.
- Validation checks shape; **business rules live in the service** (and `*.rules.ts`) (e.g. "this modifier belongs to this item").

## Side effects

Anything outside the database (email, cache purge, R2 object deletes) happens **after** the batch commits, never inside it.
- Must-not-lose effects (account emails, order alerts) go through an **`outbox`** row written in the same batch (`platform.outboxStatement(db, kind, payload)`); `platform:deliver-outbox` delivers and retries them (D50):
  - each kind has one handler, registered in `server/tasks/platform/deliver-outbox.ts` by the feature that owns it; a kind without a handler is retried and then marked `failed`, never dropped silently;
  - a message is **claimed** before sending (conditional update); a unique `claim_token` must match to complete, retry or fail it, so expired workers cannot overwrite newer claims; failures retry after 1, 2, 4 … minutes (at most 6 h), and after 8 attempts the message is `failed` and logged as an error;
  - delivery is **at least once** (a run that dies mid-send leaves the claim to expire): handlers must tolerate a repeat, e.g. by passing the message id as the provider's idempotency key;
  - payloads hold ids and what the handler needs, not secrets it can look up; a sent message's payload is emptied (account emails carry one-time links). Hourly maintenance also scrubs expired account links from failed/pending messages. A sent message is removed after 30 days (D322).
- Media deletion work is durable: provisional uploads and removed assets retain object keys in `media_object_deletions` until R2 confirms deletion. See [reliability APIs](../reference/server-reliability.md).
- Best-effort effects run directly after the commit; failure is logged, not surfaced. An order's own request sends its alerts this way (`sendOrderEventsNow`, D150), and the outbox run sends whatever that missed. Nothing purges the cached menu page: it is at most a minute old (D122).

## Tests

| Level | What | Where |
|---|---|---|
| Shared utils | Errors, validation, batch guards, ids, logging | `server/tests/*.test.ts` (server project) |
| Rules | Pure functions: availability, pricing, state machines | `server/features/<f>/tests/*.rules.test.ts` (server project) |
| Services | Every command and query against SQLite built from the real migrations, foreign keys on: happy path, each error code, **a stale-version or race case for every conditional write**, **a replay case for every idempotent action** | `server/features/<f>/tests/*.service.test.ts` (server project). Repositories are tested through their services |
| Routes | Permission wiring: every `admin`, `counter`, `shop` and `platform` procedure uses its surface's access check (an admin one with its listed permission), and every admin file route calls an access helper. The refusals themselves (401/403/404) are service tests | `server/tests/api-contract.test.ts`, `server/tests/routes.test.ts`, `identity.service.test.ts` |
| App | Screens against a mocked API | `test/e2e` |

Check that a guard test guards something: remove the guard and see it fail.

### Shared server utilities

All in `server/utils/`. Routes get them by auto-import; features import them explicitly (`'#server/utils/<file>'`) so their tests run without Nitro.

| File | Exports | Use |
|---|---|---|
| `path-segment.ts` | `decodeSegment(segment)` | Decode a path segment read from the address; a broken `%` code stays as sent, so it is an unknown address |
| `errors.ts` | `apiError(status, code, message, { fieldErrors })`, `ErrorCodes`, `notFound`, `versionConflict`, `toErrorResponse` | Throw API errors; the error handler maps anything thrown to the response |
| `request-body.ts` | `readLimitedBody`, `readLimitedMultipart` | Count received bytes before JSON/multipart parsing; [reliability APIs](../reference/server-reliability.md) |
| `validation.ts` | `readValidBody`, `readValidQuery`, `readIdParam`, `parseInput`, `MAX_JSON_BYTES` | Validate every input |
| `batch.ts` | `Db`, `Statement`, `runBatch`, `requireOneChange`, `requireCount`, `requireAtMost`, `isStaleWrite`, `isForeignKeyError`, `isUniqueViolation`, `chunk`, `readInChunks`, `insertPieces`, `updateAtVersion`, `insertAll`, `replaceAll`, `deleteOldest` | Atomic multi-statement writes; D1's 100-parameter limit; the [repository standard](./repositories.md#shared-helpers)'s write helpers |
| `query.ts` | `inTenant`, `byId`, `atVersion`, `withStatus`, `searchIn`, `byName`, `firstRow`, `withPage`, `readPage`, `hasAny`, `nextPosition`, `snapshotRows`, `captureSnapshotGuard`, `TenantTable`, `KeyedTable`, `VersionedTable`, `PageQuery` | Repository conditions and reads ([repository standard → Shared helpers](./repositories.md#shared-helpers), D194) |
| `ids.ts` | `newId()` | UUID v7 for our tables |
| `time.ts` | `toIso` | Instants in responses |
| `error-tracking.ts` | `trackServerError(error, { event } or { job })` | Sends an unexpected error to Sentry when a DSN is set (D331); Nitro's `error` hook and `runJob` call it, so a route or service doesn't. Never throws |
| `log.ts` | `log(level, message, fields, event?)` | Structured logs with the request id; secret-looking keys and a failed query's values are redacted. Pass an error itself: `{ error }` |
| `query-values.ts` | `errorText(error)`, `withoutValues(error)` | An error as text, or to throw on, without a failed query's values ([safe logs](../reference/server-reliability.md#safe-structured-logs)) |
| `db.ts` | `useDb()` | The NuxtHub database, **routes and tasks only** (it imports `hub:db`, which tests can't load) |
| `idempotency.ts` | `readIdempotencyKey(event)` | The `Idempotency-Key` header of an action that must not apply twice (400 when missing) |
| `access.ts` | `requirePermission`, `requireBranchPermission`, `requireCustomer`, `requireSignedIn` | The first line of every route: who is acting, and may they ([security.md → Roles and permissions](security.md#roles-and-permissions)) |
