# Data fetching

← [API Reference](./README.md)

- [`apiClient`](#apiclient): call an endpoint of the API contract
- [`apiFetch`](#apifetch): `apiClient`'s engine, and the call for the few file routes outside the contract
- [`useApiQuery`](#useapiquery): read data
- [`usePaginatedQuery`](#usepaginatedquery): filters and pagination for list pages
- [`ANY` / `toApiQuery`](#any--toapiquery): "All" option in filter selects
- [`invalidate`](#invalidate): refresh a feature's cached data
- [`invalidateAll`](#invalidateall): refresh every loaded list (tab focus, reconnect)

---

## `apiClient`

Calls an endpoint declared in the API contract (`apiContract`, `shared/contracts/api.ts`; D291, [plan](../plans/api-contract.md)). The client's input and output types come from the contract; at run time it has only each endpoint's method, path and idempotency flag (`virtual:api-routes`, made at build time by `modules/api-routes.ts`, D309). App code must `import type` from `shared/contracts/api.ts`: the build fails if it reaches the browser. Use [`apiFetch`](#apifetch) directly for the file-route exceptions in the plan.

Source: `app/utils/api-client.ts` (auto-imported), request mapping `app/utils/contract-request.ts`

```ts
const settings = await apiClient.admin.cafe.get() // CafeSettings
await apiClient.admin.cafe.update({ version: settings.version, name: 'NUK Coffee', logoAssetId: null })
const cafes = await apiClient.platform.tenants.list({ page: 1, status: 'active' }) // Page<TenantSummary>
await apiClient.platform.tenants.suspend({ tenantId: cafe.id, version: cafe.version, reason })
const providers = await apiClient.account.providers(undefined, { anyIdentity: true }) // apiFetch options second
```

- **the cafe is never passed** on a cafe's surfaces (`admin`, `counter`, `shop`, `public`: `CAFE_SURFACES`): their `slug` is left out of the input, and the call goes through `apiFetch`, which adds the page's cafe (and throws on a page without one, D221). Elsewhere `slug` is a real field and is passed (`apiClient.platform.tenants.slugAvailability({ slug })`);
- numbers are fine for query fields (`{ page: 2, pageSize: 100 }`): `intParam` takes the query string's text and numbers alike;
- other `{name}` path segments are filled from the input (`{ itemId, version }` → `/admin/items/<itemId>` with `{ version }` as the body), and a missing one throws before any request;
- `GET` and `DELETE` send the rest of the input as the query, other methods as the JSON body. A delete is passed flat like the rest (`apiClient.admin.tables.delete({ branchId, tableId, version })` → `DELETE …/tables/<tableId>?version=3`), although its contract input is `{ params, query }` (`deleteAtVersion`);
- **a text file** (a contract output of `textFileDownload`, the reports' CSV) arrives as its text, typed `string`: `const csv = await apiClient.admin.reports.csv.summary({ branchId, from, to })`. A refusal still throws `ApiError` with the server's reason; the browser's decoding drops a byte-order mark, so `useReportDownload` puts it back before saving;
- the second argument takes `apiFetch`'s options (`signal`, `headers`, `timeout`). Errors, session handling and "Confirm it's you" work as described under `apiFetch`;
- **idempotent actions** declared with `idempotent(...)` require `idempotencyKey` in the second argument. The client sends it as `Idempotency-Key`. Generate the UUID once per action and reuse it for every retry.

  ```ts
  await apiClient.counter.orders.pay({ branchId, orderId: order.id, version: order.version, method: 'cash_usd' }, { idempotencyKey: key })
  ```

Call it only inside `useApiQuery` (reads) and `useMutation` (writes), like `apiFetch`.

---

## `apiFetch`

Calls our API by path (`/api` + path, served by this app). Feature code calls [`apiClient`](#apiclient), which goes through it; call `apiFetch` yourself only for the file routes the [contract plan](../plans/api-contract.md) keeps (the uploads, a photo's source, the assistant's stream) and Better Auth's `/auth/…`. Everything below applies to both.

Source: `app/utils/api.ts` (auto-imported), engine `app/utils/api-fetch.ts`

```ts
import type { MediaAsset } from '#shared/contracts/media'

const form = new FormData()
form.append('file', file)
const asset = await apiFetch<MediaAsset>('/admin/media', { method: 'POST', body: form, timeout: 120_000 }) // uploads get 120 s
```

- **the cafe's address is added for you** (D140, `apiPath` in `app/utils/api-path.ts`): `/admin/…`, `/counter/…`, `/public/…` and `/shop/…` go to `/api/c/<slug>/…`, the cafe of the page on screen (its address, `/c/<slug>/…`, D141); called from the platform's pages, which have no cafe, it throws instead of guessing one (D221); `/auth/…`, `/tables/{token}` and `/health` are the platform's and go as they are. Never write `/c/<slug>` in feature code;
- same-origin cookie, 30 s timeout even with a caller's cancellation signal (pass `timeout` for uploads), **no retries**;
- every failure throws [`ApiError`](./errors.md#apierror) (our error body and Better Auth's);
- a 401 or 403 `NOT_ADMIN` clears the session (the app goes to login); a 403 `PASSWORD_CHANGE_REQUIRED` sends the app to the change-password page; a 403 `CONFIRMATION_REQUIRED` opens "Confirm it's you" and, once confirmed, sends the same request once more (cancelled: a silent `aborted` error, D246); a 403 `PLAN_REQUIRED` opens the plan window, and the error is silent (D328); at the counter, a 403 `STAFF_LOCKED` leads to the sign-in page's "Ask the cafe's owner" (still signed in) and a 403 `BRANCH_LOCKED` reads the session again (D328);
- a response to a request started under a previous identity is discarded as a silent `aborted` error (D29).

The API engine checks cancellation and the caller's `isCurrent` predicate before sending a request or acting on its response. This prevents a superseded response from clearing the session or changing its password state. The identity generation still applies independently. `useApiQuery` supplies the predicate for feature reads, and the session composable supplies its own read revision (D258).

Call it only inside `useApiQuery` (reads) and `useMutation` (writes).

---

## `useApiQuery`

Reads data from the API (through [`apiClient`](#apiclient); [`apiFetch`](#apifetch) only for the listed file routes). A thin wrapper over Nuxt's [`useAsyncData`](https://nuxt.com/docs/api/composables/use-async-data) with boolean loading states and errors already normalized to [`ApiError`](./errors.md#apierror).

Source: `app/composables/useApiQuery.ts`

**Enforced by lint:** in `app/`, a direct `useFetch`, `useLazyFetch`, `useAsyncData`, `useLazyAsyncData` or `$fetch` is an error (`FETCH_RESTRICTIONS` in `eslint.config.mjs`); only this file wraps `useAsyncData`. `ofetch` stays allowed for Better Auth and outside services.

### Usage

```ts
const { data, loading, refreshing, error, refresh } = useApiQuery(
  'products:list',
  request => apiClient.admin.items.list(toValue(query), request),
  { watch: [() => ({ ...toValue(query) })] },
)
```

### Type

```ts
import type { ApiQueryOptions } from '~/composables/useApiQuery'
import type { ApiQueryRequest } from '~/utils/api-fetch'

function useApiQuery<T, DefaultT = undefined>(
  key: MaybeRefOrGetter<string>,
  handler: (request: ApiQueryRequest) => Promise<T>,
  options?: ApiQueryOptions<T, DefaultT>,
)
```

### Parameters

| Parameter | Description |
|---|---|
| `key` | **`'<feature>:<name>'`**, e.g. `'categories:list'`. Can be a getter for parameterized queries: `` () => `categories:options:${type}` ``. [`invalidate`](#invalidate) finds queries by the feature prefix. In dev, a key without a prefix logs a warning. |
| `handler` | Fetches the data. Pass its `request` as the options to every API call, including reads inside helpers or parallel loads. Read reactive inputs with `toValue()` inside it. |
| `options` | Any [`useAsyncData` option](https://nuxt.com/docs/api/composables/use-async-data#params), plus [`staleTime`](#kept-between-visits-staletime-d173) for reference data and `anyIdentity` for public reads that must complete across a session change, such as sign-in providers. |

### Returns

| Member | Type | Description |
|---|---|---|
| `data` | `Ref<T \| DefaultT>` | The result. Kept while refreshing. |
| `pending` | `ComputedRef<boolean>` | Any request in flight (first load or refresh). |
| `loading` | `ComputedRef<boolean>` | **First load**: pending with no data yet. Use it for table skeletons and spinners. |
| `refreshing` | `ComputedRef<boolean>` | Reloading while previous data is shown. Pass it to [`<RefreshBar>`](./ui-helpers.md#refreshbar-and-userefreshindicator) (D206). |
| `error` | `ComputedRef<ApiError \| undefined>` | Already normalized. Pass it to [`<ApiErrorAlert>`](./errors.md#apierroralert). |
| `status` | `Ref<'idle' \| 'pending' \| 'success' \| 'error'>` | Raw `useAsyncData` status. |
| `refresh()` / `execute()` | `() => Promise<void>` | Refetch. Cancels a load already running for the key (pass `{ dedupe: 'defer' }` to join it instead). |
| `clear()` | `() => void` | Reset data and error. |

### Examples

**Paginated list with filters** (refetches when the query changes):

```ts check
import type { ItemListQuery } from '#shared/contracts/menu-items'

type ItemListFilters = Partial<Pick<ItemListQuery, 'search' | 'categoryId' | 'status' | 'page' | 'pageSize'>>

export function useItemList(query: MaybeRefOrGetter<ItemListFilters>) {
  return useApiQuery('products:list', request => apiClient.admin.items.list(toValue(query), request), {
    watch: [() => ({ ...toValue(query) })],
  })
}
```

> Watch `() => ({ ...toValue(query) })`, not `query` itself. The spread creates a new object on every change, so changes to nested filters trigger a refetch.

**Options for a picker** (archived records included so a current value keeps its name). Share the library page's query instead of a second key for the same endpoint: one request, and one `invalidate` refreshes both. `[]` until loaded comes from a `computed`, not a `default`, because call sites of one key must pass the same options:

```ts
export function useAvailabilityRuleOptions() {
  const query = useAvailabilityRuleList() // 'availability-rules:list', the Availability page's query
  return { ...query, data: computed<AvailabilityRule[]>(() => query.data.value ?? []) }
}
```

A key can also be a getter for a parameterized query (``() => `products:list:${toValue(filter).status}` ``). Every call site of one key must pass the same options: `categories:all` is shared by the Categories tree and `CategorySelect`, so neither sets a `default` (D69).

**Template:**

```vue
<ApiErrorAlert v-if="error" :error="error" title="Could not load categories" @retry="refresh()" />
<UTable v-else :data="rows" :loading="loading" />
<!-- In the panel's #header slot, last: -->
<RefreshBar :active="refreshing" />
```

### Caveats

- **Not awaitable.** Unlike `useAsyncData`, the result isn't a promise, so `await useApiQuery(...)` doesn't wait for the data. This is an SPA, so render loading states instead.
- **One key, one cache entry.** Two components using the same key share the data. Include every parameter that changes the result in the key, or use `watch`.
- Define queries in the feature's composable (`use<Feature>List`), not inline in components.

---

### `watch` cancels, it doesn't queue

`useApiQuery` handles `watch` itself. A change starts the new read at once via `refresh({ dedupe: 'cancel' })`. The handler forwards Nuxt's signal to the API, so a replaced request is cancelled. If the transport still completes, its response has no effect on data or the session. E2E `list-page.test.ts` checks the refresh indicator, retained rows and the cancelled search request.

---

### Kept between visits: `staleTime` (D173)

Nuxt forgets a key's data when the last component using it unmounts, so every visit reads again. `staleTime` (ms) keeps it. Set it **where the query is defined**, so every call site of the key passes it, and only for reference data: libraries and pickers' options (`REFERENCE_STALE_TIME`, 60 s). Not for a record opened for editing (forms send the version they read), a paginated list (one key across filters), or a settings form.

```ts
export function useOptionSetList() {
  return useApiQuery('option-sets:list', request => apiClient.admin.optionSets.list({ status: 'all' }, request), { staleTime: REFERENCE_STALE_TIME })
}
```

| Next time the key is shown | Behavior |
|---|---|
| Kept, younger than `staleTime` (data the server rendered with the page counts as loaded at hydration) | Shown, no request |
| Kept, older (or `invalidateAll` on tab return/reconnect marked it stale) | Shown at once, refetched behind it (`refreshing`) |
| `invalidate()` named its feature since (here or another tab) | Loaded fresh (`loading`), the kept copy never shown |
| Its last load failed (any error) | Loaded fresh |
| Signed in/out, another person (`clearNuxtData`) | Nothing kept |

Only the latest eligible read can update a key's freshness. An invalidation revokes earlier reads as soon as it is requested. Session changes clear identity-bound data and cancel pending first reads that have no cached data yet. The bookkeeping runs in the browser only. A second component mounting a key while it loads **joins** that load (`dedupe: 'defer'` for the first fetch). Tests cover both completion orders, invalidation during a read, and the request budget in `query-freshness.test.ts`, `freshness.test.ts`, `session.test.ts`, `request-budget.test.ts` and `request-budget-shop.test.ts`.

---

### A failed refresh keeps the data (D150)

Nuxt's `useAsyncData` resets `data` to its default whenever a request fails. `useApiQuery` puts the last data back, in the same tick, so watchers of `data` never see the gap. `error` is still set, so a screen can say the data may be old.

| Case | `data` | `error` |
|---|---|---|
| A refresh fails for the connection or the server (`error.retryable`: network, timeout, 5xx), or there were too many requests (`rate_limited`, 429; D327) | The last data for **this key** | Set |
| A refresh is refused (401, 403, 404, 409, 422…) | Nuxt's default (`undefined`) | Set |
| The key changed (another branch, another order) | Not the previous key's | As Nuxt |
| `clear()`, or the session boundary's `clearNuxtData` (sign-in, sign-out, another person) | Cleared, and the kept copy forgotten: never put back | Cleared |
| The next refresh works | The new data | Cleared |

Show the kept data with a note when it matters (the counter's queue, the customer's order page); a page that renders `v-if="error"` before its list still shows the error with Retry. Tests: e2e `shop-tracking.test.ts`, `counter.test.ts`, `session.test.ts` (nothing kept reaches the next person), `session-limit.test.ts` (a 429 on the session check: still signed in, the cart kept, no second guest).

## `usePaginatedQuery`

Filter and pagination state for list pages, **kept in the URL** (`/products?search=tea&status=active&page=2&pageSize=50`). Pages are 1-based both in [`<ListPagination>`](./ui-helpers.md#listpagination) and in the API (`page`, `pageSize`).

Source: `app/composables/usePaginatedQuery.ts`, URL conversion in `app/utils/query.ts` (`toUrlQuery`, `fromUrlQuery`, unit-tested in `test/unit/query.test.ts`). E2E: `test/e2e/list-page.test.ts`. Decision: [D21](../decisions.md).

### Usage

```ts
const { page, pageSize, filters, query, isFiltered, clearFilters } = usePaginatedQuery({
  search: '',
  categoryId: ANY as string,
  status: ANY as string,
})
const { data, loading } = useItemList(query)
```

```vue
<SearchInput v-model="filters.search" placeholder="Search categories…" />
<StatusTabs v-model="filters.status" :tabs="TABS" :counts="counts" />
<UTable :data="rows" :loading="loading">
  <template #loading>Loading categories…</template>
  <template #empty>
    <ListEmptyState noun="categories" :filtered="isFiltered" create-label="New category"
                    @create="openForm()" @clear="clearFilters()" />
  </template>
</UTable>
<ListPagination v-model:page="page" v-model:page-size="pageSize" :total="data?.total ?? 0" />
```

See [`<SearchInput>`](./ui-helpers.md#searchinput) and [`<ListEmptyState>`](./ui-helpers.md#listemptystate).

### Type

```ts signature
import type { Reactive } from 'vue'

function usePaginatedQuery<T extends Record<string, unknown>>(
  initialFilters: T,                                   // also the defaults
  options?: { pageSize?: number, syncUrl?: boolean },  // 20, true
): {
  page: Ref<number>                                   // 1-based
  pageSize: Ref<number>                               // one of PAGE_SIZES (10, 20, 50, 100), D128
  filters: Reactive<T>                                // bind inputs to these
  query: ComputedRef<ApiQuery<T> & { page: number, pageSize: number }> // ANY/'' removed
  isFiltered: ComputedRef<boolean>                    // any filter differs from its default
  clearFilters: () => void                            // back to the defaults (and page 1)
}
```

### Behavior

- **Changing any filter, or the page size, resets `page` to 1.**
- `query` drops `ANY` and empty strings (via [`toApiQuery`](#any--toapiquery)), so unset filters aren't sent. `query.page = page`, `query.pageSize = pageSize`.
- **URL sync** (`syncUrl: true`, the default):

| Case | Behavior |
|---|---|
| Open or reload `/categories?search=tea&page=2` | Filters and page are read from the URL |
| Change a filter or the page | URL updated with `router.replace`: **no history entry**, so Back leaves the list instead of undoing filters one by one |
| Default values (`''`, `ANY`, page 1, the default page size) | Left out of the URL, so an unfiltered list is just `/categories` |
| `pageSize=50` in the URL | Read when it's one of `PAGE_SIZES` (10, 20, 50, 100; the server allows at most 100); anything else falls back to the default (D128) |
| Sidebar link to the list while filtered | Opens the bare list and **resets** the filters (the URL is the source of truth) |
| Bad values in the URL (`page=-1`, `page=abc`, repeated keys) | Fall back to the default (page 1) |
| Number defaults (`minPoints: 0`) | Parsed as numbers from the URL; strings stay strings |
| Other query params not owned by this list | Kept untouched |
| Navigating away | The composable only touches the URL while the route is still its own page, so it never writes filters into the next page's URL |

### Caveats

- **One `usePaginatedQuery` per page** when `syncUrl` is on: two lists on one page would share `page` and clash on filter names. Pass `syncUrl: false` for secondary lists (e.g. a list inside a modal or a tab).
- Filter values must be strings or numbers to round-trip through the URL. Arrays/objects aren't supported yet.
- The URL change runs the global route middleware (auth + [unsaved changes](./forms.md)). That's cheap, and a filter can't change while a form modal is open anyway.

### Recipe: step back when the last page empties

After deletes, the current page may no longer exist:

```ts
watch(() => data.value?.totalPages, (totalPages) => {
  if (totalPages !== undefined && page.value > Math.max(totalPages, 1)) page.value = Math.max(totalPages, 1)
})
```

---

## `ANY` / `toApiQuery`

`USelect` can't hold `undefined` or `''`, so "All" options use the sentinel `ANY` (`'ALL'`). `toApiQuery` strips it before the request.

Source: `app/utils/query.ts`

```ts signature
const ANY = 'ALL'
type Any = typeof ANY
type ApiQuery<T> = { [K in keyof T]?: Exclude<T[K], Any> }
function toApiQuery<T extends Record<string, unknown>>(filters: T): ApiQuery<T>
```

```ts
toApiQuery({ search: '', status: ANY, type: 'MAIN', page: 0 })
// → { search: undefined, status: undefined, type: 'MAIN', page: 0 }
```

Type filter state as `ANY as <Union> | Any` so the value type stays precise:

```ts
usePaginatedQuery({ status: ANY as Status | Any })
const typeItems: SelectItem[] = [{ label: 'All types', value: ANY }, { label: 'Main', value: 'MAIN' }]
```

You rarely call `toApiQuery` directly, because `usePaginatedQuery` does. For "none" values in **forms** (e.g. "no parent category"), let the feature's `<Feature>Select` component handle it (see [`CategorySelect`](./features.md#categoryselect)).

---

## `invalidate`

Refetches every **loaded** query whose key belongs to the given features, **in this tab and in the app's other open tabs**.

Source: `app/utils/invalidate.ts`

```ts signature
function invalidate(...features: string[]): Promise<void>
```

```ts
await invalidate('products', 'option-sets') // refreshes 'products:list', 'option-sets:list', … here and in other tabs
```

- Matches keys by prefix: `'products'` refreshes every key starting with `products:` that a component uses now, cancelling a load already running (it started before the write). Kept keys nobody shows ([`staleTime`](#kept-between-visits-staletime-d173)) are marked, so they load fresh when next opened; others aren't loaded and load fresh anyway.
- **Batched:** calls within 30ms are merged into one refresh per key and **one** message to other tabs. The promise resolves after this tab's refresh.
- **Other tabs:** the feature names go out through the runtime hook `app:data-changed`, which `plugins/data-freshness.client.ts` forwards over a `BroadcastChannel`. Only names cross, never data. See [App-wide behavior → Data freshness](./app-behavior.md#data-freshness).
- **Usually you don't call it.** Declare `invalidate: [...]` on [`useMutation`](./mutations.md#options) instead.
- Must run in a Nuxt context. After an `await`, wrap it: `nuxtApp.runWithContext(() => invalidate('x'))` (`useMutation` does this for you).

## `invalidateInThisTab`

```ts signature
function invalidateInThisTab(features: string[]): Promise<void>
```

`invalidate` without telling other tabs. The freshness plugin uses it for messages **received** from another tab, so they're never sent back (no ping-pong). Features don't need it.

## `invalidateAll`

```ts signature
function invalidateAll(options?: { olderThanMs?: number }): Promise<void>
```

Refetches the API queries (`<feature>:<name>` keys) components use now in this tab, cancelling running loads. With `olderThanMs`, only the queries whose last successful load (recorded per key by `useApiQuery`) is at least that old. Kept keys nobody shows are marked stale: they revalidate when next shown. The freshness plugin calls `invalidateAll({ olderThanMs: 5000 })` when the user returns to the tab, and `invalidateAll()` on reconnect. Features don't need it.
