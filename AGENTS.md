# Project instructions

Shared rules for all coding agents. NUK Cafe is one Nuxt full stack app: customer ordering, cafe admin, counter and platform console. Stack: Nitro, Better Auth, NuxtHub, Drizzle, local SQLite and Cloudflare D1/R2; Nuxt UI and Tailwind; pnpm, Valibot, Vitest. No Pinia, Spring SDK, proxy or legacy envelopes.

## Essential rules

- Preserve security, permissions, payment and data integrity. Unresolved business or authorization policy is an owner decision: record the question in [open questions](docs/open-questions.md), continue independent work and defer affected behavior; never encode a guess.
- Work alone. Before any subagent, workflow or agent team, even one a skill starts: tell the owner how many, that it can use up the usage limit, and a cheaper way; wait for a yes.
- A Better Auth organization is a **cafe/tenant**, not a branch (D135). Tenant-owned rows carry `tenant_id`; every query names the tenant; relationships stay within it. New tables/queries need a two-cafe isolation test. Permissions are checked on the server; platform superadmins get no cafe data.
- Cafe pages use `/c/<slug>/…`, cafe APIs `/api/c/<slug>/…`. Use `useTenantPath()` for links and `apiClient` for our API (D291; `apiFetch` only for the file routes the contract plan lists); changing cafes is a full page load. Account pages, `/cafes`, `/table/<token>` and `/platform/**` are platform routes. `/admin` and `/counter` below mean paths inside the cafe.
- Every edit sends the version read (409 on stale). Server writes use one atomic `db.batch` with guards and audit in that batch; money/points/vouchers need idempotency keys. Never delete orders or ledgers. Read the domain's integrity rules before changing a write.
- A release still serves pages opened before it: new request fields start optional, removed ones are tolerated (D338).
- App features live in `app/features/<feature>/`; routes stay thin with a tab `title`. Cross-feature imports use public `index.ts` only; never export pages/forms, and public building blocks must not import other features. Promote code to shared roots only when a second feature or the shell needs it. Server routes are thin; SQL lives in repositories, business rules in services; server imports use `#server`/`#shared` (same-directory `./` allowed).
- App reads use `useApiQuery`, writes `useMutation`; do not recreate request state, errors or toasts. Clear identity-bound queries, mutations, drafts and UI on session transitions; discard stale in-flight responses. Never keep user data outside managed composables. Never persist secret form drafts or expose secrets in logs.
- Prefer Nuxt, Better Auth, NuxtHub and platform facilities before custom code or dependencies. Use library APIs from the installed version's official docs, never from memory. UI uses Nuxt UI defaults and semantic tokens, supports light/dark, and has English chrome. Compact layouts are intentional touch workflows. No hardcoded cafe name.

## Load context for the task

Classify the change **before editing** and read the sections below that apply, all of them for mixed tasks. Detailed rules stay mandatory in scope. Use search and bounded reads; follow links only to resolve a dependency or doubt, never the whole tree.

| Task | Read |
|---|---|
| Feature audit or fix | Read [audit tracker](docs/audit-tracker.md) on main, check open PRs, update rows and gaps per tracker. |
| UI, including copy/buttons | Relevant [UI foundation](docs/reference/ui.md) sections and [UI review checklist](docs/reference/ui-review-checklist.md); composition changes also need [page patterns](docs/reference/page-patterns.md) |
| Responsive layout/shell | [Responsive layout](docs/reference/responsive-layout.md), relevant page pattern and [app shell](docs/guides/app-shell.md) section |
| Forms/validation | [Forms](docs/reference/forms.md), UI §17, [CRUD form rules](docs/guides/crud.md) and relevant [mutations](docs/reference/mutations.md) sections |
| Queries/CRUD/API mutations | [Data fetching](docs/reference/data-fetching.md), [mutations](docs/reference/mutations.md), [errors](docs/reference/errors.md), applicable CRUD sections |
| App feature boundaries/shared APIs | [App architecture](docs/guides/app-architecture.md); find the API in the [reference index](docs/reference/README.md) or [catalog](docs/guides/project-map.md#shared-building-blocks-root-auto-imported) |
| Server service/route | [Server index](docs/server/README.md), [architecture](docs/server/architecture.md), [security route checklist](docs/server/security.md#checklist-for-every-route), affected [data-model](docs/server/data-model.md) domain; SQL also the [repository standard](docs/server/repositories.md) |
| Authentication/permissions/tenancy | [Security](docs/server/security.md), [auth](docs/reference/auth.md), shell session rules; [multi-tenant plan](docs/plans/multi-tenant.md) for boundary changes |
| Database/migrations/payments | Data-model domain, architecture write rules, [operations migrations](docs/server/operations.md#migrations), security permissions and domain plan |
| Testing/deployment | [Development checks/tests](docs/guides/development.md); deployment also needs operations and [release check](docs/plans/release-check.md) |
| Browser bug (console, network, hydration, performance) | [Browser evidence for agents](docs/guides/development.md#browser-evidence-for-agents-chrome-devtools-mcp-d252) (Chrome DevTools MCP, local only) and the e2e [browser check](docs/guides/development.md#tests) |
| New page, heavy component/library, code loaded later | [Speed](docs/guides/development.md#speed-on-a-phone-d313) and its rules |
| Production alerts/watchdog/incidents | [Operations → Alerts](docs/server/operations.md#alerts-d223-d224) |
| New feature/new screens | [Feature standard](docs/feature-standard.md), domain plan, applicable routes above. No mockup round by default ([when to offer one](docs/feature-standard.md#designing-a-ui-step-the-owners-workflow), D245) |
| Resume work | [Current-state navigation](docs/current-state.md), then the [plans index](docs/plans/README.md) row, the relevant progress entry, [open questions](docs/open-questions.md) and plan |
| Investigate/change old pattern | Search [decision index](docs/decision-index.md), read matching decision and follow-ups before changing it |
| Documentation only | [Documentation index](docs/README.md) and affected sections; check imports, preservation and scope (`test/unit/docs.test.ts`) |

## Verification and completion

Use pnpm. Before a PR run its level's checks ([docs only, small, feature, shared](docs/guides/development.md#commands)), then stop; GitHub runs full e2e. Permissions, tenancy, payments, idempotency, versions, migrations and sessions are never small. Check each new guard for these, or a lock, by removing it and seeing the test fail. Evidence labels: [verification](docs/guides/verification.md). Report blocked checks and actual evidence; browser mocks don't prove real-server behavior. Work that depends on a schedule or outside service is unfinished until it has a row in [not proven yet](docs/not-proven-yet.md); test with data copied from the real service where possible.

Add one [progress](docs/progress.md) entry per PR, newest first: at most 3 lines and a link to the PR, which holds the evidence. Update the docs the change affects, as [docs maintenance](docs/README.md#maintenance-and-agent-loading) lists. `tester-docs/` (the app's `/docs` pages) is frozen (D320): no edits, no new pages, not the truth about the app.

**Security findings:** this repo is public. Tell the owner about an unfixed finding in private; never put it in docs, commits or a PR until its fix is merged.

Use descriptive commits, fill in the [PR template](.github/pull_request_template.md), then stop for review. Owner's rule (2026-11-11): consecutive small or medium steps share one PR, one commit each; a large step gets its own. Merge only with green PR checks; update the branch if main moved. Failed staging deploys or red manual main runs are fixed before new work. Main deploys to staging; production is manual. Never merge automatically or import histories at startup.
