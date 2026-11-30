/** The cafe in a contract path: the app fills it from the page's address (`apiPath`, D140). */
const CAFE_PREFIX = '/c/{slug}'

/**
 * The `apiFetch` call a contract procedure's input becomes (docs/plans/api-contract.md): `{name}`
 * path segments filled from the input, the rest as the query (GET, DELETE) or the JSON body. A
 * cafe's path drops `/c/{slug}`: `apiFetch` adds the page's cafe, and throws on a page without one
 * (D221).
 *
 * @example
 * contractRequest({ method: 'PATCH', path: '/c/{slug}/admin/items/{itemId}' }, { itemId, version })
 * // { path: `/admin/items/${itemId}`, method: 'PATCH', body: { version } }
 */
export function contractRequest(route: { method?: string, path?: string }, input: Record<string, unknown> = {}) {
  const method = route.method ?? 'POST'
  const template = route.path ?? '/'
  const inPath = new Set<string>()
  const path = (template.startsWith(`${CAFE_PREFIX}/`) ? template.slice(CAFE_PREFIX.length) : template)
    .replace(/\{(\w+)\}/g, (_match, name: string) => {
      const value = input[name]
      inPath.add(name)
      if (value === undefined || value === null || value === '') throw new Error(`${method} ${template} needs \`${name}\`.`)
      return encodeURIComponent(String(value))
    })
  const rest = Object.fromEntries(Object.entries(input).filter(([key]) => !inPath.has(key)))
  const inQuery = method === 'GET' || method === 'DELETE'
  return { path, method, ...(inQuery ? { query: rest } : { body: rest }) }
}
