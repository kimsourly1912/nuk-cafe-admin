# Development

Task-specific instructions extracted from the former root guide. Read applicable sections via [task routing](../../AGENTS.md#load-context-for-the-task); do not load all guides at startup. Linked reference pages own API signatures and detailed behavior.

## Commands

Package manager is **pnpm**.

### Node.js and pnpm (D205)

`package.json` owns `engines.node` (`^24.22.1`, patched Node 24 only) and `packageManager` (exactly `pnpm@12.15.0`). Install a matching Node release, enable Corepack's pnpm shim, and use `pnpm install --frozen-lockfile`; see the [Windows setup](../../README.md#windows-11-powershell). These declarations do not automatically switch the machine's Node installation. Check `node --version` and `pnpm --version` before running checks; do not assume a successful install enforces the root project's Node requirement (reproduced with pnpm 12).

Every CI job that installs packages reads `engines.node` from the checked-out manifest and passes it to the existing pinned `pnpm/setup` action. That action reads `packageManager` and performs the frozen install in CI. The Node range permits later Node 24 patches without permitting another major. No additional version files or runtime download configuration are needed. The lockfile's first YAML document pins pnpm's bootstrap binaries; its second document locks application dependencies. A pnpm-only upgrade can change the first while leaving the second untouched.

**Install policy (D292).** `pnpm-workspace.yaml` sets these:
- `minimumReleaseAge: 1440`: strict, so a version younger than one day stops `pnpm add` and `pnpm update`. In CI and other non-interactive runs, the command fails.
- `trustPolicy: no-downgrade`: refuses a release published with weaker trust than earlier ones. Only releases younger than 7 days are checked.
- `blockExoticSubdeps: true`: dependencies of dependencies come from the registry only.

When pnpm refuses a version, wait until it is old enough or use an older version. An entry in `minimumReleaseAgeExclude` or `trustPolicyExclude` needs the owner's approval and a comment with the reason. An urgent security fix is the usual case. Never loosen the policy to make an install pass.

Node.js is for local development, tests, and builds. Deployed environments run on Workers. Optional Cloudflare-hosted builds need their own `NODE_VERSION` build setting; see [operations](../server/operations.md#build-toolchain). Toolchain changes never authorize a deployment. Security findings and verification: [audit](../reviews/toolchain-audit-2026-10-25.md).

### Application commands

```bash
pnpm dev                                  # http://localhost:3000; /api is local Nitro/Better Auth
pnpm nuxt db generate                     # create a migration after changing the server schema
pnpm nuxt db migrate                      # apply local SQLite migrations
pnpm lint / pnpm lint:fix                 # ESLint also does formatting (no Prettier) and enforces feature boundaries; cached (D172)
pnpm audit --audit-level high             # same dependency security gate as CI; when package.json or the lockfile changed
pnpm typecheck                            # vue-tsc via nuxt typecheck: app, server, shared, node and tests (D293)
pnpm test                                 # all Vitest projects
pnpm test:unit / pnpm test:e2e            # unit + server (~30 s idle, D174) / e2e only (~7–11 min locally at 4 workers, +35 s idle when the build is stale, D177)
pnpm test:changed                         # unit + server tests reached by files changed since origin/main (2–10 s for one edit, D175)
pnpm test:docs                            # the docs and tester-docs tests (~10 s, D311)
pnpm test:fast                            # unit + server without the `slow` tag (~26 s idle)
pnpm vitest --project server server/tests/health.test.ts   # watch mode: reruns on save
pnpm vitest run --project server          # one project: unit | server | e2e (| nuxt, once a *.nuxt.test.ts exists)
pnpm vitest run app/features/categories   # one feature's tests
pnpm vitest run -t "refreshes once"
```

**Which test command (D175):** while working, watch the file you're changing (`pnpm vitest --project server <path>`) or run `pnpm test:changed` after an edit. It follows imports, dynamic ones too, from every changed file: committed since `origin/main` (fetch first if it's old), staged, unstaged and untracked. A change to `package.json`, `vitest.config.ts` or a migration runs everything (`forceRerunTriggers`). **It misses files that tests read from disk instead of importing**: docs and tester pages (`pnpm test:docs` covers them), workflows (`test/unit/ci-workflows.test.ts`), and source that a test scans as text, such as page permissions (`test/unit/page-permissions.test.ts`) and the API's routes (`server/tests/routes.test.ts`, `server/tests/api-contract.test.ts`). It runs no e2e test. `pnpm test:fast` skips the `slow` tests (large data, whole sample menus, migration replays, password hashing); on an idle machine it saves only a few seconds, more while other checks run. Which one a PR needs: Checks below.

**Local e2e runs 4 files at a time (D172):** each file opens its own Chrome, and more workers starved them (Chrome launches past the 60 s hook timeout, cross-tab tests timing out). `E2E_WORKERS=<n>` overrides it; CI keeps Vitest's default.

**The local e2e build is untraced (D177):** its server imports dependencies from this checkout's `node_modules` instead of copying them into `.output`, so a stale build takes about 35 s on an idle laptop instead of 2–3 min. Only the e2e server can run it, from this checkout. CI builds traced, like a deployment; `E2E_TRACE=1` does the same locally if you suspect a problem only tracing would show. Switching between them rebuilds. ESLint caches results in `node_modules/.cache/eslint/` by file content; delete that folder if lint ever looks stale.

The browser suite uses the CI runner's Google Chrome by default. In a workspace with Chromium instead, use `E2E_BROWSER_PATH=/usr/bin/chromium pnpm test:e2e`; the optional executable path changes only the test browser launcher, not application behavior.

**Checks (D83, D311):**
- **Before opening a PR, run the checks of the change's level (D311).** The level follows what the change can break, not how many lines it has. When two fit, take the higher one.

  | Level | What it covers | Run locally |
  |---|---|---|
  | Docs only | Files under `docs/`, Markdown in the repository root, tester pages | `pnpm test:docs`. ESLint checks no Markdown, so there is nothing to lint |
  | Small | A script, copy, a style, one component or one function. No contract, schema, permission, money or session change | `pnpm lint`, `pnpm typecheck`, `pnpm test:changed`, and the e2e file of the screen if a screen changed. `pnpm test:docs` too when a doc or a tester page's source changed (about 10 s: run it when unsure) |
  | Feature or server | A feature's behavior, a contract, a service, a repository, a schema | `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, and the feature's e2e files |
  | Shared or app-wide | A root composable or component, `app.config.ts`, a plugin, the build | As feature or server, plus the few e2e files most likely to break |

  - **Never small, whatever the size:** permissions, tenant isolation, payments, idempotency, versions, migrations and sessions.
  - **Skip `pnpm typecheck`** when no TypeScript or Vue file changed and no checked docs example (` ```ts check `, ` ```vue check `, ` ```ts signature `) did.
  - **Run `pnpm audit --audit-level high`** when `package.json` or the lockfile changed. CI runs it on every PR.
  - **Stop there.** Once the level's checks pass, open the PR and let GitHub run the rest. Don't repeat a check that passed unless the code changed since.
  - **Small fixes found along the way go in the same PR**, one commit each (the owner's rule of 2026-11-11, [AGENTS.md](../../AGENTS.md#verification-and-completion)).
- **E2e files:** `pnpm vitest run --project e2e test/e2e/<feature>.test.ts`. The e2e build is reused while no build input changed (`E2E_REBUILD=1` forces one), so rerunning tests or taking screenshots costs no rebuild; after a source edit the rebuild takes about 35 s (D177). It also rebuilds when `node_modules/@nuxthub/db/db.mjs` no longer points at the e2e database: `nuxt typecheck`, `nuxt prepare` and `pnpm dev` rewrite that file for the dev database, and a reused build's server would then answer every page 500, "no such table" (D249).
- **The full browser suite runs in CI, not locally** (D311). Run `pnpm test:e2e` locally only to investigate a failure. On every PR, `.github/workflows/ci.yml` runs lint, typecheck, audit, unit/server and e2e in 6 shards (D56); a docs-only PR skips the e2e steps ([operations → Deploys](../server/operations.md#deploys)). A merge to `main` deploys to staging **without running them again** (D133): the PR already checked its code merged with `main` as it was. If `main` moved after the PR's checks ran (another PR merged meanwhile), press **Update branch** on the PR so its checks run on the new `main` before merging, or run the workflow on `main` by hand afterwards (Actions → CI → Run workflow).
- **Merge only when the PR's checks are green.** A red PR is fixed on the same PR; a failed staging deploy or a red manual run on `main` is fixed before any new work.
- **"Remove the guard and see the test fail"** is required for new guards (locks, permissions, money, idempotency, version checks); optional elsewhere.
- **Docs per step:** one `decisions.md` entry and a `progress.md` entry of at most 3 lines linking the PR, which holds the evidence (D306); reference pages only when a shared building block or a rule changes.

Local setup on a fresh database (D220): `pnpm dev:accounts`. Accounts for every role (super admin, owner, manager, staff, customer, a second cafe's owner) and password resets: `pnpm dev:accounts`, `pnpm dev:reset <email>`, `pnpm dev:mail` ([Test accounts](../reference/auth.md#test-accounts-local-dev)).

Commit messages: say what changed in the subject (`Add cross-tab logout`, `Fix open redirect after login`), not `new`. The history is how the team finds when something broke. If lint or typecheck complains about missing `.nuxt/*` files, run `pnpm nuxt prepare`.

## Adding a full stack feature

1. Start from the user journeys in [the system blueprint](../plans/system-blueprint.md) and write a plan with [docs/feature-standard.md](../feature-standard.md). Settle any unresolved business or permission rule first, or defer that behavior; never encode a guess.
2. The server side per the [server standard](../server/README.md), in this order ([worked example](../feature-standard.md#9-worked-example-categories) links every file):
   1. **Tables:** `server/features/<feature>/<feature>.schema.ts` with `tenant_id` and composite keys inside the cafe, then a migration in `server/db/migrations/` ([operations → Migrations](../server/operations.md#migrations)).
   2. **Contract:** the endpoints in `shared/contracts/<domain>.ts` (`oc.route({ method, path: '/c/{slug}/admin/…' })`, Valibot input and output), added to `apiContract` in `shared/contracts/api.ts`. A new permission goes in `server/features/identity/identity.permissions.ts`.
   3. **Repository, then service:** every query takes the `tenantId`; writes return statements; the service runs one `db.batch` with its guards and audit ([architecture → Features](../server/architecture.md#features), [repository standard](../server/repositories.md)).
   4. **Procedures:** `<feature>.procedures.ts`, each `.use(admin({ … }))` (or `branch`, `publicCafe`, …) then one service call; register it in `server/orpc/router.ts` and list each admin procedure's permission in `ADMIN_PERMISSIONS` (`server/tests/api-contract.test.ts`). Never a new file under `server/api` (lint refuses it, D291).
3. Server tests in the feature's `tests/` against SQLite built from the migrations: rules, each error code, permission cases, and a stale-version / race / replay case for every guarded or idempotent write (check that it fails with the guard removed). **A two-cafe isolation test** for every new table or query: create rows in two cafes and check that reads, updates and deletes from one never see or change the other's (model: `server/features/menu/tests/menu.tenants.test.ts`).
4. The feature folder in `app/features/<feature>/` (copy Categories for composables/forms, Menu items for paginated lists), calling `apiClient` through `useApiQuery` / `useMutation`.
5. Browser tests in `test/e2e/<feature>.test.ts` with `mockApi` and the typed fixtures in `test/e2e/support/mock-api.ts`.
6. Update the server standard where it changed, the feature's reference page ([features.md](../reference/features.md) for its public API), the [plans index](../plans/README.md) row, decisions.md and the [progress entry](../README.md#maintenance-and-agent-loading). An admin screen also updates the assistant's help page (`server/features/assistant/help/`) and its screen page in `tester-docs/content/3.screens/` (D295, D300): what the screen does, its rules and cases, quoted messages, the verified date and commit.

## Tests

The e2e server alone loads `test/e2e/support/fake-password-ranges.mjs` via Node's `--import` (D260). Requests to the external password-range host receive a padded zero-count fixture inside the process; no test password hash prefix leaves the runner. This keeps reset/sign-up journeys offline and reproducible. Negative/failed breach-check UI and server cases retain their explicit mocks. The production app and its breach checks do not load this fixture.


`vitest.config.ts` projects:
- **unit** (`test/unit`, `app/features/*/tests`): pure logic in Node: engines, form schemas and mappings.
- **server** (`server/features/*/tests`, shared utils in `server/tests`): services against an in-memory SQLite database built from the checked-in migrations, foreign keys on (D42). The project's global setup runs the migrations once per run and `createTestDb()` replays a dump of the result (schema and rows, ~14 ms instead of ~230 ms, D174); `test-db.test.ts` checks the dump equals a migrated database. Tests of one migration use `createTestClient()` + `applyMigration()`. Both close their database after the test that opened it, or after the file when it was opened in `beforeAll` (`server/tests/support/setup.ts`): libsql crashes the worker when it frees one left open (D176). A test whose own work is heavy (data at the contracts' limits, a whole sample menu, migrations replayed, several password hashes) and takes over ~1 s idle gets the `slow` tag (`{ tags: ['slow'] }` on the test or describe, or `// @module-tag slow` atop the file): 60 s instead of 5 s, skipped by `test:fast` (D175). A slow import or setup gets fixed, not tagged.
- **e2e** (`test/e2e`): builds the app once and drives Chrome. Admin tests mock the API in the browser (`mockApi`); the customer site's tests read a real database seeded before each run (`test/e2e/support/seed.ts`, the Standard sample menu, D95), because the server renders those pages.
- **nuxt**: only created once a `*.nuxt.test.ts` exists (D42).

**Tests are type-checked (D293).** Vitest strips types without checking them; `pnpm typecheck` does. Feature and server tests are in Nuxt's app and server projects. `test/unit` and `test/e2e` are in `test/tsconfig.json`, which extends Nuxt's app project and is referenced from the root `tsconfig.json`. A new folder of tests under `test/` goes in its `include`. Mocks follow the contract types from `shared/contracts/` and are fixed when the contract changes: no `any`, `as` or `@ts-expect-error` to make one pass. A helper that calls `goto(…, { waitUntil: 'hydration' })` takes a `NuxtPage` (`@nuxt/test-utils/e2e`), as `createPage()` returns; plain Playwright pages from `openTabs()` use `gotoHydrated()`.

**When an e2e test fails (D249):** every page the test opened is saved under `test-results/e2e/<file> - <test>/` (`page-N.png` full-page screenshot, `page-N.html`, `page-N.txt` with the address and title; `test/e2e/support/failure-capture.ts`, set up by `setupE2e`). Locally, open the folder. In CI, a failed e2e shard uploads it as the artifact **e2e-failures-<shard>** (Actions → the run → Artifacts, kept 14 days). Look there before calling a failure flaky: a timeout says only that something didn't appear, the screenshot says what was there instead.

**What the browser reported (D251):** after every e2e test, each page it left open is checked for what no assertion looks at: a console error, any message about hydration, an uncaught error, a request to our own server that failed (not an abort) or answered 5xx (`test/e2e/support/browser-problems.ts`). A passing test that has one fails, with the same capture plus `page-N.problems.txt`; a failing test's capture includes it too. Chrome's "Failed to load resource" lines and 4xx answers are left out (a 401 or 404 is often the expected answer); other sites' requests too. A test that causes a problem on purpose (a mocked 500, a cut network) allows it inside the test with a narrow pattern: `allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/categories → 500/)`. Fix anything else rather than allowing it. Limits: Playwright keeps the last 200 messages and 100 requests per page, and a page the test closed itself isn't checked.

**Hydration in the e2e build (D251):** a production build logs a hydration mismatch only as "Hydration completed but contains mismatches.", without the element. The e2e build (`E2E_HUB_DIR` set) adds `debug: { hydration: true }`, which keeps Vue's detailed `[Vue warn]: Hydration … mismatch` with the element; deployed builds don't have it. Only server-rendered pages hydrate (`/`, `/c/<slug>`, the account pages); `ssr: false` routes can't mismatch. `pnpm typecheck` can't find one (it checks types, not what the server and the browser rendered), and a green e2e run says nothing about pages and states no test opened. To see one in full while developing, open the page under `pnpm dev`: the console shows the warning with the component trace.

**The server's HTML (D256):** `test/e2e/html-validity.test.ts` checks every server-rendered page's HTML, as a visitor gets it before the page's JavaScript runs, with `html-validate` (`standard`, `a11y` and `document` rules; `require-sri` off: our own build files on one origin). It catches what the hydrated page hides: a label pointing at an id the server didn't render, a link with no text, a heading order, `aria-label` where it's ignored. A new server-rendered page goes in its `PAGES` list. A finding is fixed, not switched off; a rule that doesn't apply here is turned off in the test with the reason beside it. axe (`accessibility.test.ts`) still checks the page after hydration.

### Browser evidence for agents: Chrome DevTools MCP (D252)

An agent can drive a real Chrome and read what it reports: console messages with source-mapped stacks, DevTools issues, network requests with status and bodies, performance traces, Lighthouse (accessibility, SEO, best practices), screenshots and accessibility snapshots. Use it to investigate a browser problem before changing code; it is a local tool, not a check: CI and the e2e suite stay the gate (D251).

**Setup:** the `chrome-devtools` server is in the project's `.mcp.json`, running the pinned dev dependency `chrome-devtools-mcp` (`pnpm exec`, no download at start; upgrades go through the upgrade workflow). Claude Code asks each person once before starting a project server. Codex and other clients: add the same command and arguments to their own MCP config (not verified in this repo). Needs Google Chrome (or Chrome for Testing) 149+ for the address allowlist. On a machine without a display, set `CHROME_DEVTOOLS_MCP_HEADLESS=true` before starting the agent (a Claude Code cloud session: the environment's variables); the default opens a visible window, and without a display its first tool call fails with "Missing X server to start the headful browser".

**What the configuration enforces:**
- **Local addresses only:** `--allowedUrlPattern` admits `http://localhost:*/*` and `http://127.0.0.1:*/*`; staging, production and other sites are refused ("blocked by blocklist/allowlist rules"). Point it at `pnpm dev` (`http://localhost:3000`) or a local production build.
- **A throwaway profile** (`--isolated`): no saved sign-ins or cookies from your own browser. Sign in with the dev accounts (`pnpm dev:accounts`), never a real person's.
- **Cookies and authorization headers redacted** from what the agent reads (`--redactNetworkHeaders`).
- **Nothing sent to Google** from it: no usage statistics (`--no-usage-statistics`), no CrUX lookups of traced addresses (`--no-performance-crux`), no update checks (`CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS`).
- Everything the page shows still reaches the agent's model: local sample data only. These flags guard against mistakes; an agent that edits `.mcp.json` can change them, which code review must catch.

**Workflow for a problem the e2e check reported** (`page-N.problems.txt`) **or one seen by hand:**
1. `pnpm dev`, then `navigate_page` to the page; `emulate` or `resize_page` to the test's width (hydration problems are often phone-only).
2. `list_console_messages` (warnings and errors; under `pnpm dev` Vue's hydration warning includes the component trace), `get_console_message` for the stack and an issue's affected element.
3. For hydration: `evaluate_script` with `async () => (await fetch(location.href)).text()` gives the server's HTML; compare the element with the hydrated DOM (`take_snapshot` or `evaluate_script` reading `outerHTML`).
4. For a request: `list_network_requests`, then `get_network_request` for its body and status.
5. Fix in code, then prove it with the e2e test (the shared check fails without the fix).

DevTools **issues** (for example "A form field element should have an id or name attribute") appear in `list_console_messages` but not in the e2e check, which reads console messages only.

### Bundle and Worker size (D253)

A manual check, run when a change adds a dependency, a heavy component, or a page customers open on phones; not in CI. Three questions, three commands; record the numbers in the step's progress entry, compared with the last baseline ([D253](../decisions.md#d253-bundle-and-worker-size-are-measured-by-hand-with-a-recorded-baseline-2026-11-02)).

**1. What is in the client bundle:** `pnpm analyze` (`nuxt analyze --no-serve`, then `scripts/analyze-report.mjs`): the largest packages, features and chunks by gzip, as text. Its gzip is each module compressed alone, summed: it ranks what fills a chunk but overstates the download (the assistant's chunk: 103.5 kB summed, 58.8 kB as one file, D254); for what a browser downloads, gzip the built file (`gzip -9 -c .output/public/_nuxt/<chunk>.js | wc -c`) or use `page-weight.mjs`. The treemap is `node_modules/.cache/nuxt/.nuxt/analyze/default/client.html` (open it in a browser; Chrome DevTools MCP can't, it allows local addresses only). Its `nitro.html` is the **Node** server build, not the Worker: ignore it for Worker size.
- It is a full production build: it replaces `.output` (the next local e2e run rebuilds), rewrites `node_modules/@nuxthub/db/db.mjs` (the e2e setup notices, D249), and **applies migrations to the dev database** `.data/db` (it fails there if that database is inconsistent).

**2. What a page needs on a first visit:** serve that build with data (`node .output/server/index.mjs`; for the menu, a cafe with a menu, e.g. the Sample data page under `pnpm dev` first), then `node scripts/page-weight.mjs http://localhost:3000 /c/<slug>:390 /c/<slug>:1440 /sign-in:390`. It separates what the page loads to render from Nuxt's idle `prefetch` hints for other pages (a request count in DevTools mixes them), and computes gzip from the built files: Cloudflare may send brotli, slightly smaller.

**3. The Worker:** `pnpm build:staging`, then:
```bash
pnpm exec wrangler deploy --dry-run --outdir /tmp/worker-dry --config .output/server/wrangler.json
```
`Total Upload` is what Cloudflare limits: **64 MiB uncompressed** on every plan; the gzip figure is no longer a limit (Cloudflare, 2026-09-04). The tighter limit is **startup, 1 second** of CPU for the Worker's top-level code:
```bash
pnpm exec wrangler check startup --config .output/server/wrangler.json --outfile /tmp/worker-startup.cpuprofile
```
It runs the Worker locally and prints the active time; a local CPU differs from Cloudflare's, so compare it with the last baseline on a similar machine, not with the limit alone. The profile opens in Chrome DevTools' Performance panel. Neither command deploys or needs Cloudflare credentials.

### Speed on a phone (D313)

The rules, what waits and how it's loaded, are in [D313](../decisions.md#d313-page-code-is-measured-on-real-screens-and-what-a-screen-doesnt-need-waits-2026-12-22). To measure:

`pnpm build`, then `node scripts/speed.mjs`: the menu, ordering, counter and admin screens with a busy sample cafe, in Chrome at 390 px with a slowed CPU and network, 5 visits each with an empty cache. It prints when the content shows, when the first tap works, blocking time and the code behind it, downloads, requests that wait for each other, and how long each tap takes. For photos (D314): when the first and the last one on the screen are seen, how many load on the screen and below it, what the largest one waited for, and what a jump to a category asks for. It runs on its own copy of the build, database and photos (`.data/speed`); nothing real is read.

- One change: `node scripts/speed.mjs menu --out /tmp/before.json`, build the change, then the same with `--compare /tmp/before.json`. Same machine, nothing else running, one run of the script at a time: anything else that uses the CPU shows up as blocking time.
- It is a slowed computer, not a phone: compare two builds with it, don't quote it as what customers see. Chrome's slow network shares the line equally between downloads, while Cloudflare sends scripts before photos. The sample photos are drawn: at 480 px about the size of a real photo (24 kB against 26), at 600 px about half (21 against 39).

### Load test

`node scripts/load.mjs` (its first lines have the two builds it needs) makes 20 sample cafes with a year of orders and measures two things: what each request costs in D1 (queries, rows read and written, plans that grow with history), from the production Worker in local workerd, and a rush at 1, 3 and 10 times normal on the Node server, with every order checked afterwards. The numbers to change are at the top of the script. It is local only, never in CI, and takes about 20 minutes and 8 GB of disk; `--small` proves in about 90 seconds that the script still works. Run it after a change to an order, report or audit query, and compare rows read. Results and what they can't prove: [load test 2026-12-25](../reviews/load-test-2026-12-25.md).

## Conventions

- Prefer Nuxt-native tools (`useAsyncData`, `useState`, `useRuntimeConfig`, route middleware), then `@vueuse/core` (import it explicitly: it isn't auto-imported), before adding a library or hand-rolling a utility. There is no Pinia: shared state is `useState` inside a composable.
- Define new API contracts in project-owned code. Import Valibot as `import * as v from 'valibot'`.
- **Promises on the server (D292):** in `server/**` and `shared/**`, lint requires every promise to be awaited, returned or handed to `event.waitUntil` (`no-floating-promises`, `no-misused-promises`, `await-thenable`). A write that isn't awaited can be lost when the Worker ends. Use `void` only for work whose failure is handled inside it, with a comment saying where. The rules need Nuxt's generated `.nuxt/tsconfig.server.json`, which `pnpm install` creates (`pnpm nuxt prepare` otherwise).
- **Local build modules** live in `modules/` (Nuxt registers them): `docs-examples.ts` (below). Import Nuxt's kit as `nuxt/kit` (pnpm doesn't let the app import `@nuxt/kit` or `vite`).
- **Docs examples that compile (D296).** A code block in `docs/**` fenced as ` ```ts check ` or ` ```vue check ` (at the start of the line) is type-checked by `pnpm typecheck` with the app's own config and auto-imports: `modules/docs-examples.ts` writes it to `.nuxt/docs-examples/` while Nuxt prepares types, and `test/tsconfig.json` includes that folder. Mark examples that show real code an agent would copy (a real composable, contract or call), not sketches with `// ...`. A checked `ts` block is a whole module: import its types and `declare` what the page leaves out (`declare function exportReport(): Promise<void>`); a `vue` block is a whole component. Examples: [data-fetching](../reference/data-fetching.md#examples), [mutations](../reference/mutations.md#usage) and its recipes, [forms](../reference/forms.md#example), [`useNotify`](../reference/errors.md#usenotify); `vue` blocks get their templates checked too. The docs test fails on a misspelled or indented marker, which would skip the check silently. **Signatures** fenced ` ```ts signature ` are checked against the code: each top-level `function`, `class`, `interface`, `type` or `const` must be the same type as the real one (an auto-import, or an `import type`/`import` in the block), readonly and optional included; a `const` only has to fit the sketched type. A sketch must be exact to be marked: a return type written as a comment or `{ isDirty, … }` stays a plain ` ```ts ` block ([`useApiQuery`](../reference/data-fetching.md#useapiquery) states its result in a table). `typecheck` names the generated file and line (`.nuxt/docs-examples/reference.mutations.73.ts`) and the assertion's comment names the sketch.
- Icons are bundled at build time, never fetched (decisions D18). Write icon names as literal strings (`'i-lucide-tags'`), not template strings, and install `@iconify-json/<collection>` before using a new collection. A running `pnpm dev` doesn't pick up a newly used icon (it shows blank, "[Icon] failed to load icon" in the console): restart it.
- `USelect` cannot hold an empty or `undefined` value. Use `ANY` for "all" filters and let the `<Feature>Select` components handle "none".
- **Dropdowns (owner, 2026-10-02, D126):** the cafe's records (categories, branches, rules, add-on groups, staff) or a long list use `<RecordSelect>` (search and virtual scroll, `pinned` "All"/"None"); `USelect` only for a fixed set the code defines (status, role, sort). See [ui.md §14](../reference/ui.md#14-dropdowns-owner-2026-10-02-d126).
- **Tabs, pages and quantities (D128):** tab labels are never cut: a row that doesn't fit scrolls and centers the active tab (`useCenteredTab`); every paginated list ends with `<ListPagination>`; every quantity is a `<QuantityStepper>`, never `UInputNumber` ([ui.md §15–16](../reference/ui.md#16-pagination-and-quantities-owner-2026-10-02-d128)).
- **Page width (D126):** admin pages set no max-width or width breakpoints: the shell centers them at 80rem; a settings or form page adds `class="page-narrow"` (56rem) to its `UDashboardPanel` ([ui.md §13](../reference/ui.md#13-page-width-owner-2026-10-02-d126)). Drawers and sheets are `<AppDrawer>`; tabs in a toolbar are `<ToolbarTabs>` with `useUrlTab`.
- **Design system first (owner, 2026-09-28, D74).** Mockups are a reference for layout, element positions and content, not for styling; Nuxt UI defaults and global configuration decide styling. The rules are in [ui.md](../reference/ui.md). When a mockup needs something the design system lacks, ask first.
- The UI chrome is English only, and so is cafe content at launch (D45): no translation fields exist yet. A second language adds `*_translations` tables ([data model](../server/data-model.md)).
