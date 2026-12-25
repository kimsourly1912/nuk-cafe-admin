import type { AnyServerRouteMethod, TypedFetchOptions } from '#app'
import type { ApiFetch, ApiFetchOptions } from './api-fetch'
import { ApiError } from './api-error'
import { fetchWithApiOptions } from './api-fetch'
import { apiPath } from './api-path'

let client: ApiFetch | undefined
let tenantOf: (() => string | null) | undefined

/**
 * Set once by plugins/api.ts: the fetch, and the cafe of the page on screen (D140; read there,
 * inside Nuxt's context, since `apiFetch` also runs from click handlers outside it). `null` on the
 * platform's pages, where a cafe's API throws (`apiPath`, D221).
 */
export function configureApi(fetch: ApiFetch, tenant: () => string | null) {
  client = fetch
  tenantOf = tenant
}

/**
 * Calls our API (`/api` + `path`; a cafe's surfaces under its address, `apiPath`). Resolves to the
 * response body; throws `ApiError`. Contracts (request and response types) are in `shared/contracts/`.
 *
 * @example
 * const staff = await apiFetch<Page<StaffMember>>('/admin/staff', { query: { page: 1 } })
 * await apiFetch<MenuCategory>(`/admin/menu/categories/${id}`, { method: 'PATCH', body: { version, name } })
 */
export function apiFetch<T>(path: string, options?: ApiFetchOptions): Promise<T> {
  // Rendering on the server runs inside the page request's context: its address names the cafe.
  if (import.meta.server) return serverFetch<T>(apiPath(path, splitTenantUrl(useRequestURL().pathname)?.slug ?? null), options)
  if (!client || !tenantOf) throw new Error('apiFetch was called before plugins/api.ts configured it.')
  return client<T>(apiPath(path, tenantOf()), options)
}

/**
 * While rendering the customer site on the server (D95): a fetch for this page request only (a
 * module-level client would be shared by every request the server handles), calling our API
 * in-process. No session handling: the customer site reads public routes. Errors are `ApiError`s,
 * like in the browser.
 */
async function serverFetch<T>(path: string, options?: ApiFetchOptions): Promise<T> {
  const fetch = useRequestFetch()
  try {
    // apiPath resolves the route at runtime, and this request always uses the app's own origin.
    return await fetchWithApiOptions(options, async (networkOptions) => {
      // An in-process call doesn't follow the forward from a cafe's former address (D319), as a browser does.
      let movedTo: string | null = null
      const fetchOptions = {
        ...networkOptions,
        onResponse: ({ response }) => {
          movedTo = response.status === 307 ? response.headers.get('location') : null
        },
      } as TypedFetchOptions<string, AnyServerRouteMethod, ''>
      const answer = await fetch<T, string, AnyServerRouteMethod, ''>(`/api${path}`, fetchOptions) as T
      return movedTo ? await fetch<T, string, AnyServerRouteMethod, ''>(movedTo, networkOptions as typeof fetchOptions) as T : answer
    })
  }
  catch (error) {
    throw ApiError.from(error)
  }
}
