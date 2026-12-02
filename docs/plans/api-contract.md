# API contract plan (phase API)

_Status: direction approved by the owner, 2026-11-30 (D291). A0 to A5 done on `plan/api-contract`: every endpoint is a contract procedure except the file routes listed below, and lint refuses new ones; A6 (outside access) waits for the owner's answers below. oRPC is pinned to 1.16.7 (1.17.0 was newer than pnpm's minimum release age)._

## Problem

Today the API and the app are joined only by convention:

- **Routes** are Nitro file routes (242 files). The path, method, and auth are in the file. Input
  is validated with Valibot schemas from `shared/contracts/` (137 schemas).
- **Responses** are TypeScript interfaces (169 in `shared/contracts/`). Nothing checks them at
  runtime, and they don't exist at runtime, so nothing can describe them.
- **The app** writes each call by hand: `apiFetch<CafeSettings>('/admin/cafe', { method: 'PATCH', body })`
  (234 calls). The path string, the method and the type parameter are typed separately, so a
  wrong path or wrong type still compiles. Nitro's own typed `$fetch` can't help: over this many
  routes TypeScript gives up (TS2589, D273 step 3a).
- **No description of the API exists.** There's no OpenAPI document, no Swagger or Scalar page, and
  an outside app has nothing to generate a client from. It also has no way to authenticate: every
  write needs the session cookie and passes the same-origin check (`10.origin-check.ts`).

Goal: **the server defines each endpoint once** (path, method, auth, input, output, errors). From
that definition we get runtime validation, an OpenAPI 3.x document and its docs page, and a typed
client for our app, with no hand-written paths or type parameters. Outside apps get the same
document and generate a client in any language.

## How others do it

| Approach | Examples | Source of truth | Our app's client | OpenAPI | Fit here |
|---|---|---|---|---|---|
| **Spec-first** (write YAML, generate both sides) | Stripe, GitHub, large API-first companies | `openapi.yaml` | Generated (openapi-typescript + openapi-fetch, hey-api, Orval) | It *is* the spec | Poor. We'd write every schema twice (YAML plus Valibot for forms). Our team is TypeScript-only, so the YAML buys nothing. |
| **Code-first, route annotations** | Nitro `defineRouteMeta`, NestJS `@nestjs/swagger`, FastAPI | Handler + separate doc metadata | Generated from the spec | Generated | Nitro's is **experimental**, and it's a build-time macro: static JSON only, so it can't reuse our Valibot schemas. Docs drift from validation. |
| **RPC, TypeScript-only** | tRPC | Router types | Inferred, no codegen | None built in (add-ons exist) | Poor. No REST paths, no OpenAPI, so outside apps are left out. |
| **Contract-first in TypeScript, REST + OpenAPI** | **oRPC**, ts-rest, Hono + `hono-openapi` | A contract object with Standard Schema (Valibot) | **Inferred from the contract, no codegen** | Generated from the same contract | **Best.** Keeps our URLs, methods and Valibot schemas. One definition drives validation, docs and the client. |

What most well-run teams agree on: **one machine-readable contract** that validation, docs, the
first-party client and outside SDKs all come from. They also lint and diff the published document
in CI, so a breaking change is visible before it ships.

## Recommendation: contract-first with oRPC

oRPC fits our stack without replacing it:

- **Valibot is supported directly.** Contracts take Standard Schema (Valibot, Zod, ArkType).
  `@orpc/valibot` converts to JSON Schema for the document.
- **REST, not RPC.** Each procedure has `.route({ method: 'PATCH', path: '/c/{slug}/admin/cafe' })`.
  Our URLs, methods and the action-as-`POST` rule stay as they are.
- **Output schemas and typed errors** are part of the contract (`.output()`, `.errors()`).
- **Nuxt integration** goes through its Fetch adapter in a Nitro route. Nitro middleware (request
  id, origin check, rate limit) keeps running in front of it.
- **The app client is inferred** from the contract: `apiClient.admin.cafe.update({ version, name, logoAssetId })`.
  The transport fills in the cafe from the page's URL. There is no client generation step.
- **Outside apps** read `/api/openapi.json` and generate their own client.

Why not build it ourselves (`defineApiRoute` + `@valibot/to-json-schema` + our own client types)?
It's possible, and it would avoid a dependency. But it re-implements routing types, OpenAPI
generation, error typing and the client: the exact surface oRPC already maintains. AGENTS.md
prefers platform facilities, and no Nuxt facility covers this. **Fallback:** if the spike (A0)
fails on Workers, bundle size, TypeScript speed or error format, we build that thin version with
the same contract shape, so the migration work is not lost.

### Target shape

```text
shared/contracts/<domain>.ts      schemas (input AND output) + the domain's contract (oc.route…)
shared/contracts/api.ts           the API contract: { platform, public, shop, counter, admin, … }
server/api/[...].ts               OpenAPIHandler(implement(contract)); unmatched → 404 as today
server/features/<f>/<f>.procedures.ts   thin implementations: auth → one service call
app/utils/api-client.ts            `apiClient` from the contract, using apiFetch as its transport
```

```ts
// shared/contracts/cafe.ts
export const cafeSettingsSchema = v.object({ slug: v.string(), name: v.string(), logoUrl: v.nullable(v.string()), /* … */ version: v.number() })
export type CafeSettings = v.InferOutput<typeof cafeSettingsSchema>   // replaces the interface

export const cafeContract = {
  get: oc.route({ method: 'GET', path: '/c/{slug}/admin/cafe', tags: ['Admin · Cafe'] })
    .input(v.object({ slug: slugSchema }))
    .output(cafeSettingsSchema),
  update: oc.route({ method: 'PATCH', path: '/c/{slug}/admin/cafe' })
    .input(v.object({ slug: slugSchema, ...updateCafeSchema.entries }))
    .output(cafeSettingsSchema)
    .errors({ VERSION_CONFLICT: { status: 409 } }),
}

// server/features/tenants/tenants.procedures.ts — same three steps as a route today
export const cafe = {
  update: admin({ settings: ['manage'] }).cafe.update.handler(({ input, context }) =>
    updateCafeSettings(useDb(), context.actor, input)),
}

// app — no path, no method, no type parameter
const settings = useApiQuery('cafe:settings', () => api.admin.cafe.get())
const save = useMutation((input: UpdateCafeInput) => api.admin.cafe.update(input))
```

What stays the same: services, repositories, `db.batch` writes, versions, idempotency keys, tenant
resolution from the path, `useApiQuery` / `useMutation`, form schemas reused from contracts, error
codes and the `ApiErrorBody` shape the app shows.

What changes:

- Response interfaces become Valibot output schemas. Output is validated, and unknown keys are
  stripped, which also enforces the "never return a raw row" rule in code.
- `slug` and path ids are part of the input. `apiPath` adds `slug` from the page, so features
  don't pass it.
- `routes.test.ts` checks the contract instead of the file tree: every cafe procedure resolves the
  tenant, every admin procedure declares permissions, and no procedure is left unimplemented.

## Outside apps (owner decisions needed)

A spec alone doesn't let an outside app call us. These are business and security policy, so they
stay open until the owner answers them. Steps A0–A5 don't depend on them.

1. **Who calls, and which surfaces?** Examples: a cafe's own POS or integration (admin/counter
   data, one cafe), a partner (delivery, accounting), or a native app of ours (customer `shop`).
2. **How they authenticate.** Options to confirm against the Better Auth docs for the installed
   version: the **API Key** plugin (per-cafe keys with permissions, sent as `x-api-key`; fits
   server-to-server), the **Bearer** plugin (a session token for our own native app), or an OAuth
   provider (third parties acting for a cafe owner). A key-authenticated request is exempt from
   the origin check, because it carries no cookie. Each key is bound to one tenant, with the
   same permission checks as a person, and never to platform superadmin rights.
3. **Versioning.** Today the API is unversioned because the app deploys with the server. Once
   outsiders call us, we need a stability promise. Proposed: an "external" tag on stable
   operations, a breaking-change check in CI (spec diff, e.g. `oasdiff`), and a `/v1` prefix only
   when the first breaking change to an external operation is unavoidable.
4. **Who sees the docs.** The document and Scalar page are always on in dev. In production, the
   options are: platform superadmins only, any signed-in account, or public (the external subset
   only).

## Steps

Each step is one PR; small steps can be grouped per the owner's rule (2026-11-11).

| Step | What | Done when |
|---|---|---|
| **A0 Spike** (throwaway branch) | oRPC on Nitro 2.14 / h3 1.15 on Workers. Migrate `admin/cafe` GET+PATCH and one list route with `Page<T>`. Keep our `ApiErrorBody` (custom error encoder) and our `fieldErrors` mapping. | Works in `pnpm dev` and staging, error body unchanged, `pnpm typecheck` time measured with the whole contract stubbed (TS2589 check), Worker bundle delta measured, Valibot transforms (`trim`, `optionalTextSchema`) document correctly (input mode) |
| **A1 Foundation** | Packages, `shared/contracts/index.ts`, the handler in `server/api/[...].ts` (file routes still win, so both styles run side by side), procedure helpers `publicProc`, `shop`, `counter(branch)`, `admin(perms)`, `platform(perms)` that wrap today's access helpers, `api` client next to `apiFetch`, `/api/openapi.json` + Scalar page in dev. Contract checks in `routes.test.ts`. | One domain (cafe) migrated end to end; both styles pass the same tests |
| **A2 Platform + public** ✅ | `platform/**`, `public/**`, `tables`, `cafes`, `me`, `account/providers`, `password-ranges` (50 routes) | Done 2026-11-30 (D291 A2): file routes deleted, outputs as schemas (explore layout typed only), access rules moved to `api-contract.test.ts` |
| **A3 Shop + counter** ✅ | 34 routes. The `idempotent` contract helper declares the required header and typed client option. | Done 2026-11-30 (D291 A3), typed keys added 2026-12-02 |
| **A4 Admin** | ~154 routes, one feature per PR (menu, branches, staff, orders, reports, marketing, KHQR, media, assistant…) | Same. **A4a branches** ✅ 2026-11-30 (26 routes: settings, tables, layout, looks, saved groups; D291 A4a). **A4b reports** ✅ 2026-11-30 (13 routes: reports, CSV exports, Send to Telegram, the refund; D291 A4b). **A4c menu categories and items** ✅ 2026-11-30 (16 routes; D291 A4c). **A4d Options and Add-ons** ✅ 2026-11-30 (26 routes; D291 A4d). **A4e availability rules and promotions** ✅ 2026-11-30 (17 routes; D291 A4e). **A4f staff and `/me`** ✅ 2026-11-30 (7 routes; D291 A4f). **A4g–A4j the rest** ✅ 2026-11-30 (38 routes: exchange rates, KHQR, Telegram, marketing, support, sample data, the photo editor's read, the assistant's status; D291 A4g–A4j). A4 done |
| **A5 Clean-up** | Use `apiClient` for contracted endpoints, drop redundant response interfaces, and add an ESLint rule against new file routes under `server/api` outside the documented exceptions. Update architecture, data-fetching and mutations docs. | No file route left except the exceptions. ✅ 2026-11-30 (D291 A5) |
| **A6 Outside access** | After the owner answers the questions above: auth for outside callers, the external tag, CI spec diff, production docs access, Better Auth's OpenAPI document (its own plugin) linked from ours. | Two-cafe isolation test for keys; key without permission → 403 |

Routes that stay file routes (decided in A4, D291 A4b and A4j), so A5's lint rule allows them:

| Route | Why |
|---|---|
| `/api/auth/**` | Better Auth's own handler |
| `/api/webhooks/**` | Signatures over the raw body |
| `POST /c/{slug}/admin/assistant/chat` | Answers the AI SDK's UI message stream (`toUIMessageStreamResponse`), which the chat reads; oRPC streams only its own event iterators and can't return a ready `Response` |
| `POST /c/{slug}/admin/media`, `POST /c/{slug}/admin/media/photos` | Multipart uploads checked part by part, with the service's own refusals; oRPC would parse the body a second time and answer schema field errors instead |
| `GET /c/{slug}/admin/media/photos/{id}/source` | A stored photo streamed by `blob.serve`; a procedure's `File` answer would load it into memory |
| `/api/health`, `/api/client-errors`, `/api/openapi.json`, `/api/docs`, `/api/[...]` | Platform plumbing (health check, browser error reports, the document and its page, the contract's own handler) |

Text downloads (the reports' CSV) are procedures (`textFileDownload`, D291 A4b).

## A0 results (2026-11-30)

| Check | Result |
|---|---|
| Works on Nitro 2.14 / h3 1.15 | Yes, through `server/api/[...].ts`; file routes still win |
| Error body unchanged | Yes: procedures' errors are rethrown to `server/error-handler.ts`; refused input → `VALIDATION_FAILED` + `fieldErrors`; malformed JSON → our 400 |
| Cafe from the path only | Yes: path parameters override body fields; `event.context.params` is set from the matched path |
| Body limit | `readLimitedBody` (64 KB) before oRPC; 413 in our body |
| Valibot transforms in the document | `trim` and pipes convert (input mode); `minLength`, `maxLength`, `uuid` appear |
| TypeScript | 250 synthetic procedures (client + implementer): 0.94 s check, no TS2589 |
| Bundle | ~12 KB gzipped Worker, ~2 KB gzipped browser; the generator loads only in development |
| Not yet | Error codes per operation in the document (declare `.errors()`); per-procedure body limits |

## Risks and checks

- **TypeScript speed (TS2589 again).** Mitigation: the client is typed per surface
  (`api.admin.menu`), not one giant union of paths; A0 measures it.
- **Runtime cost on Workers.** Output validation costs CPU on large lists (menus, reports). A0
  measures it; if needed, validate output in dev and tests only.
- **Error format.** The app's `ApiError` and `useMutation` toasts depend on `{ code, message, fieldErrors, requestId }`.
  The encoder must keep it byte-for-byte; covered by `server/tests/errors.test.ts`.
- **Security parity.** Each migrated route keeps its permission check. The guard-removal rule
  applies: remove the procedure's permission and see its test fail.
- **Dependency risk.** oRPC is v1 and active. If it stalls, the contract shape stays plain
  Valibot + route metadata, which is the fallback design.

## Sources

- Nitro OpenAPI (experimental, build-time `defineRouteMeta`): https://nitro.build/docs/openapi
- oRPC contract-first, OpenAPI, Nuxt adapter: https://orpc.dev/docs/contract-first/define-contract,
  https://orpc.dev/docs/openapi/getting-started, https://orpc.dev/docs/adapters/nuxt
- Valibot to JSON Schema: https://valibot.dev/guides/json-schema/
- Better Auth API Key, Bearer, OpenAPI plugins: https://better-auth.com/docs/plugins/api-key,
  https://better-auth.com/docs/plugins/bearer, https://better-auth.com/docs/plugins/open-api
- OpenAPI client generators compared: https://dev.to/nyaomaru/which-openapi-codegen-should-you-choose-openapi-typescript-vs-hey-api-vs-orval-vs-kubb-100p
